package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

// Confirmation du prix d'une commande.
//
// Une commande arrive « en attente » avec son seul sous-total : ni la
// livraison ni une éventuelle remise ne sont connues au moment où la cliente
// valide son panier — le coût d'une livraison dépend de l'adresse, et c'est
// la boutique qui l'arrête. Tant que ce prix n'est pas confirmé, aucun
// montant n'est annoncé comme définitif et aucun encaissement n'est possible.
//
// Confirmer le prix et confirmer la commande sont un seul geste pour la
// gérante : « je prends cette commande, à ce prix ». Les séparer en deux
// clics laisserait des commandes tarifées que personne n'a confirmées.
// La route fait donc les deux, dans une transaction : prix arrêté, stock
// réservé, historique écrit, e-mail de confirmation mis en file.
//
// Les prix unitaires des articles ne sont pas modifiables ici, et c'est
// délibéré : ils viennent du catalogue, vérifiés à la création de la
// commande. Rouvrir cette porte permettrait de facturer un prix qui n'a
// jamais été affiché.

type tarificationRequest struct {
	// Montants en unité de facturation, comme le reste de la base.
	Livraison *int64 `json:"shipping"`
	Remise    *int64 `json:"discount"`
	Frais     *int64 `json:"fee"`
	// Mot joint à la confirmation, repris dans l'e-mail. Facultatif.
	Note string `json:"note"`
}

// confirmerTarification arrête le prix d'une commande et la confirme.
func confirmerTarification(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var input tarificationRequest
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid pricing JSON")
		return
	}
	livraison, remise, frais := valeurOuZero(input.Livraison), valeurOuZero(input.Remise), valeurOuZero(input.Frais)
	if livraison < 0 || remise < 0 || frais < 0 {
		httpx.Error(w, http.StatusBadRequest, "pricing amounts cannot be negative")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start order transaction")
		return
	}
	defer tx.Rollback()

	var id, statut, pricingStatus, payload string
	var sousTotal int64
	var reserved int
	err = tx.QueryRowContext(r.Context(),
		`SELECT id,status,pricing_status,payload_json,subtotal,stock_reserved FROM orders WHERE number=?`, number).
		Scan(&id, &statut, &pricingStatus, &payload, &sousTotal, &reserved)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if statut != "en-attente" {
		httpx.Error(w, http.StatusConflict, "only a pending order can be priced")
		return
	}
	if pricingStatus == "confirmed" {
		// Retarifer une commande déjà confirmée changerait le montant sous
		// les yeux d'une cliente qui a reçu le précédent par écrit.
		httpx.Error(w, http.StatusConflict, "this order has already been priced")
		return
	}
	// Une remise ne peut pas dépasser ce qu'elle réduit: un total négatif
	// n'est pas une commande, c'est un remboursement déguisé.
	if remise > sousTotal {
		httpx.Error(w, http.StatusBadRequest, "the discount exceeds the order subtotal")
		return
	}
	baseTtc := sousTotal - remise + livraison + frais
	total, vat := montantAvecTVA(baseTtc)

	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		log.Printf("decode order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
		return
	}
	order.Totals.Subtotal = sousTotal
	order.Totals.Discount = remise
	order.Totals.Shipping = livraison
	order.Totals.Fee = frais
	order.Totals.Total = total
	order.Totals.Vat = vat
	order.PricingStatus = "confirmed"
	order.Status = "confirmee"
	normalizeOrder(&order)

	if reserved == 0 {
		if err := reserveStock(r, tx, id, order.Items); err != nil {
			var unavailable productUnavailable
			if errors.As(err, &unavailable) {
				// Le prix n'est pas arrêté et le stock pas réservé: la
				// commande reste en attente, telle quelle.
				httpx.Error(w, http.StatusConflict, unavailable.Error())
				return
			}
			log.Printf("reserve stock for order %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not reserve stock")
			return
		}
		reserved = 1
	}

	confirmeA := time.Now().UTC()
	order.StatusHistory, err = readOrderStatusHistory(r, tx, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read order history")
		return
	}
	order.StatusHistory = append(order.StatusHistory,
		StatusEvent{From: "en-attente", To: "confirmee", Actor: "admin", At: confirmeA})

	historyID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order history entry")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO order_status_history
		(id,order_id,from_status,to_status,actor,created_at) VALUES(?,?,'en-attente','confirmee','admin',?)`,
		historyID, id, confirmeA.Format(time.RFC3339Nano)); err != nil {
		log.Printf("insert pricing history for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order history")
		return
	}

	nouveauPayload, err := marshalOrder(order)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode order")
		return
	}
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE orders SET discount=?,shipping=?,fee=?,total=?,vat=?,pricing_status='confirmed',
		 status='confirmee',stock_reserved=?,payload_json=? WHERE id=?`,
		remise, livraison, frais, total, vat, reserved, nouveauPayload, id); err != nil {
		log.Printf("update pricing for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save the price")
		return
	}

	// La confirmation chiffrée part dans la transaction qui l'arrête: c'est
	// le message qui fait foi auprès de la cliente.
	mettreEnFileEtape(r.Context(), tx, order, "confirmee", input.Note)

	if err := createInternalNotification(r, tx, "commande-tarifee",
		"Commande "+number+" confirmée", "Le prix a été arrêté et la commande confirmée.",
		number, confirmeA); err != nil {
		log.Printf("create pricing notification %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order notification")
		return
	}
	if err := tx.Commit(); err != nil {
		log.Printf("commit pricing %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save the price")
		return
	}
	httpx.JSON(w, http.StatusOK, order)
}

func valeurOuZero(valeur *int64) int64 {
	if valeur == nil {
		return 0
	}
	return *valeur
}
