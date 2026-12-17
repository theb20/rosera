package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

// Registre d'encaissement.
//
// Aucune passerelle de paiement n'est branchée, et ce fichier n'en simule
// aucune : il tient le registre de ce que la boutique a réellement encaissé.
// C'est exactement ce qui se passe aujourd'hui — espèces remises au
// livreur, transfert Wave ou Orange Money constaté sur le téléphone de la
// gérante — et ce que ni l'un ni l'autre ne produit, c'est un événement
// qu'un serveur pourrait recevoir tout seul.
//
// La couture pour un prestataire est volontairement étroite :
// `enregistrerMouvement` est tout ce qu'un futur webhook aura à appeler, en
// passant `provider` et `provider_reference`. Rien d'autre ne changera : ni
// les états, ni les e-mails, ni la comptabilité.
//
// Un principe traverse le fichier : on n'invente jamais un encaissement.
// Un montant non constaté n'est pas « en attente », il est absent.

const (
	mouvementEncaissement  = "encaissement"
	mouvementRemboursement = "remboursement"

	noteMouvementMax = 300
)

// Mouvement est une ligne du registre: un encaissement ou un remboursement.
type Mouvement struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Provider   string `json:"provider"`
	Reference  string `json:"reference,omitempty"`
	Status     string `json:"status"`
	Amount     int64  `json:"amount"`
	Currency   string `json:"currency"`
	Receipt    string `json:"receipt,omitempty"`
	Note       string `json:"note,omitempty"`
	RecordedBy string `json:"recordedBy"`
	CreatedAt  string `json:"createdAt"`
}

// SoldeCommande résume ce qui a été encaissé et rendu sur une commande.
type SoldeCommande struct {
	Total      int64       `json:"total"`
	Encaisse   int64       `json:"paid"`
	Rembourse  int64       `json:"refunded"`
	Reste      int64       `json:"due"`
	Etat       string      `json:"status"`
	Currency   string      `json:"currency"`
	Mouvements []Mouvement `json:"movements"`
}

type mouvementRequest struct {
	Provider  string `json:"provider"`
	Reference string `json:"reference"`
	Amount    int64  `json:"amount"`
	// Pour un encaissement: paid, pending, authorized ou failed. Un
	// remboursement est toujours « refunded ».
	Status string `json:"status"`
	Note   string `json:"note"`
}

// etatPaiement résume l'état d'une commande au regard de son encaissement.
//
// « partiel » existe parce qu'un acompte est courant ici, et qu'une commande
// à moitié payée n'est ni payée ni impayée. Le dire évite qu'on la relance
// pour la totalité.
func etatPaiement(total, encaisse, rembourse int64) string {
	switch {
	case rembourse > 0 && rembourse >= encaisse:
		return "refunded"
	case encaisse == 0:
		return "unpaid"
	case encaisse-rembourse >= total:
		return "paid"
	default:
		return "partial"
	}
}

// lireSolde rassemble le registre d'une commande.
func lireSolde(ctx context.Context, q queryContext, orderID string, total int64, devise string) (SoldeCommande, error) {
	solde := SoldeCommande{Total: total, Currency: devise, Mouvements: []Mouvement{}}
	rows, err := q.QueryContext(ctx,
		`SELECT id,kind,provider,COALESCE(provider_reference,''),status,amount,currency,
		 COALESCE(receipt_number,''),note,recorded_by,created_at
		 FROM payments WHERE order_id=? ORDER BY created_at,id`, orderID)
	if err != nil {
		return solde, err
	}
	defer rows.Close()
	for rows.Next() {
		var m Mouvement
		if err := rows.Scan(&m.ID, &m.Kind, &m.Provider, &m.Reference, &m.Status, &m.Amount,
			&m.Currency, &m.Receipt, &m.Note, &m.RecordedBy, &m.CreatedAt); err != nil {
			return solde, err
		}
		solde.Mouvements = append(solde.Mouvements, m)
		// Seuls les encaissements aboutis comptent. Un paiement en attente
		// ou refusé n'est pas de l'argent reçu, et le compter comme tel
		// ferait partir un reçu pour rien.
		switch {
		case m.Kind == mouvementEncaissement && m.Status == "paid":
			solde.Encaisse += m.Amount
		case m.Kind == mouvementRemboursement:
			solde.Rembourse += m.Amount
		}
	}
	if err := rows.Err(); err != nil {
		return solde, err
	}
	solde.Reste = total - (solde.Encaisse - solde.Rembourse)
	if solde.Reste < 0 {
		solde.Reste = 0
	}
	solde.Etat = etatPaiement(total, solde.Encaisse, solde.Rembourse)
	return solde, nil
}

// prochainRecu tire le numéro de reçu suivant, dans la transaction.
//
// Le compteur est lu et incrémenté sous la même transaction que
// l'encaissement: deux encaissements simultanés ne peuvent pas obtenir le
// même numéro, et un encaissement annulé ne libère pas le sien.
func prochainRecu(ctx context.Context, tx *sql.Tx) (string, error) {
	var suivant int64
	if err := tx.QueryRowContext(ctx, `SELECT next_number FROM receipt_counter WHERE id=1`).Scan(&suivant); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE receipt_counter SET next_number=? WHERE id=1`, suivant+1); err != nil {
		return "", err
	}
	return fmt.Sprintf("RECU-%06d", suivant), nil
}

// paiementsCommande sert le registre d'une commande.
func paiementsCommande(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	var id string
	var total int64
	var devise string
	err := db.QueryRowContext(r.Context(), `SELECT id,total,currency FROM orders WHERE number=?`, number).
		Scan(&id, &total, &devise)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	solde, err := lireSolde(r.Context(), db, id, total, devise)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the payment ledger")
		return
	}
	httpx.JSON(w, http.StatusOK, solde)
}

// enregistrerMouvement inscrit un encaissement ou un remboursement.
//
// C'est le seul point d'entrée du registre, et donc la seule chose qu'un
// futur webhook de prestataire aura à appeler.
func enregistrerMouvement(db *database.DB, w http.ResponseWriter, r *http.Request, number, genre string) {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var input mouvementRequest
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid payment JSON")
		return
	}
	fournisseur := strings.TrimSpace(input.Provider)
	if fournisseur == "" {
		// Savoir par quel canal l'argent est passé est le minimum: sans
		// cela, le registre ne se rapproche d'aucun relevé.
		httpx.Error(w, http.StatusBadRequest, "a payment provider is required")
		return
	}
	if input.Amount <= 0 {
		httpx.Error(w, http.StatusBadRequest, "the amount must be positive")
		return
	}
	statut := strings.TrimSpace(input.Status)
	if genre == mouvementRemboursement {
		statut = "refunded"
	} else if statut == "" {
		statut = "paid"
	}
	if genre == mouvementEncaissement &&
		statut != "paid" && statut != "pending" && statut != "authorized" && statut != "failed" {
		httpx.Error(w, http.StatusBadRequest, "status must be paid, pending, authorized or failed")
		return
	}
	note := strings.TrimSpace(input.Note)
	if len(note) > noteMouvementMax {
		note = note[:noteMouvementMax]
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start payment transaction")
		return
	}
	defer tx.Rollback()

	var id, statutCommande, pricingStatus, payload, devise string
	var total int64
	err = tx.QueryRowContext(r.Context(),
		`SELECT id,status,pricing_status,payload_json,currency,total FROM orders WHERE number=?`, number).
		Scan(&id, &statutCommande, &pricingStatus, &payload, &devise, &total)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	// Encaisser une commande dont le prix n'est pas arrêté, c'est encaisser
	// un montant que personne n'a confirmé.
	if pricingStatus != "confirmed" {
		httpx.Error(w, http.StatusConflict, "confirm the order price before recording a payment")
		return
	}

	avant, err := lireSolde(r.Context(), tx, id, total, devise)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the payment ledger")
		return
	}
	if genre == mouvementEncaissement && statut == "paid" && avant.Encaisse+input.Amount > total {
		// Un trop-perçu n'est pas une bonne nouvelle silencieuse: c'est une
		// erreur de saisie dans l'immense majorité des cas.
		httpx.Error(w, http.StatusConflict, "this payment exceeds the order total")
		return
	}
	if genre == mouvementRemboursement && avant.Rembourse+input.Amount > avant.Encaisse {
		httpx.Error(w, http.StatusConflict, "this refund exceeds what was collected")
		return
	}

	mouvementID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create the payment")
		return
	}
	// Le reçu n'est attribué qu'à un encaissement constaté: une tentative en
	// attente ou refusée ne consomme pas de numéro.
	var recu any
	if genre == mouvementEncaissement && statut == "paid" {
		numero, err := prochainRecu(r.Context(), tx)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not allocate a receipt number")
			return
		}
		recu = numero
	}
	maintenant := time.Now().UTC()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO payments
		(id,order_id,provider,provider_reference,status,amount,currency,payload_json,created_at,
		 kind,recorded_by,note,receipt_number)
		VALUES(?,?,?,?,?,?,?,'{}',?,?,?,?,?)`,
		mouvementID, id, fournisseur, nullableString(strings.TrimSpace(input.Reference)), statut,
		input.Amount, devise, maintenant.Format(time.RFC3339Nano), genre, acteurPaiement(r), note, recu); err != nil {
		log.Printf("insert payment for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not record the payment")
		return
	}

	apres, err := lireSolde(r.Context(), tx, id, total, devise)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the payment ledger")
		return
	}

	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		log.Printf("decode order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
		return
	}
	order.PricingStatus = pricingStatus
	order.Status = statutCommande
	order.PaymentStatus = apres.Etat
	nouveauPayload, err := marshalOrder(order)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode order")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE orders SET payload_json=? WHERE id=?`, nouveauPayload, id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update order")
		return
	}

	mettreEnFilePaiement(r.Context(), tx, order, apres, genre, statut, input.Amount, recuTexte(recu), note)

	if err := createInternalNotification(r, tx, "commande-paiement",
		"Commande "+number+" : "+genre, libelleMouvement(genre, statut, input.Amount, devise),
		number, maintenant); err != nil {
		log.Printf("create payment notification %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save payment notification")
		return
	}
	if err := tx.Commit(); err != nil {
		log.Printf("commit payment %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not record the payment")
		return
	}
	httpx.JSON(w, http.StatusCreated, apres)
}

func recuTexte(recu any) string {
	if numero, ok := recu.(string); ok {
		return numero
	}
	return ""
}

func libelleMouvement(genre, statut string, montant int64, devise string) string {
	if genre == mouvementRemboursement {
		return "Remboursement de " + mailer.Montant(montant, devise) + " enregistré."
	}
	return "Encaissement de " + mailer.Montant(montant, devise) + " (" + statut + ") enregistré."
}

// acteurPaiement rend qui a constaté le mouvement.
func acteurPaiement(r *http.Request) string {
	email, _, err := authz.Identite(r)
	if err != nil || strings.TrimSpace(email) == "" {
		return "admin"
	}
	return email
}
