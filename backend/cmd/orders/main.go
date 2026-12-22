package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

const ordersPath = "/v1/orders"

const (
	orderLookupWindow   = 15 * time.Minute
	maxOrderLookupCount = 20
	maxOrderLookupIPs   = 4096
)

type Contact struct {
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	Email     string `json:"email"`
	Phone     string `json:"phone"`
}

type Address struct {
	Address  string `json:"address"`
	City     string `json:"city"`
	Landmark string `json:"landmark"`
	Notes    string `json:"notes"`
}

type Method struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type Gift struct {
	Wrap      bool   `json:"wrap"`
	Message   string `json:"message"`
	HidePrice bool   `json:"hidePrices"`
}

type ItemRequest struct {
	ProductID string `json:"productId"`
	Quantity  int    `json:"qty"`
	VariantID string `json:"variantId"`
	Shade     string `json:"shade"`
	Engraving string `json:"engraving"`
}

type CreateOrderRequest struct {
	CartID          string        `json:"cartId"`
	TurnstileToken  string        `json:"turnstileToken"`
	Contact         Contact       `json:"contact"`
	ShippingAddress *Address      `json:"shippingAddress"`
	ShippingMethod  *Method       `json:"shippingMethod"`
	PaymentMethod   *Method       `json:"paymentMethod"`
	Items           []ItemRequest `json:"items"`
	Samples         []string      `json:"samples"`
	Gift            Gift          `json:"gift"`
	Promo           string        `json:"promo"`
}

type OrderItem struct {
	ProductID    string `json:"productId"`
	Qty          int    `json:"qty"`
	VariantID    string `json:"variantId,omitempty"`
	VariantLabel string `json:"variantLabel,omitempty"`
	Shade        string `json:"shade,omitempty"`
	Engraving    string `json:"engraving,omitempty"`
	Name         string `json:"name"`
	Brand        string `json:"brand"`
	UnitPrice    int64  `json:"unitPrice"`
}

type Totals struct {
	Subtotal int64 `json:"subtotal"`
	Discount int64 `json:"discount"`
	GiftWrap int64 `json:"giftWrap"`
	Shipping int64 `json:"shipping"`
	Fee      int64 `json:"fee"`
	Total    int64 `json:"total"`
	Vat      int64 `json:"vat"`
	Points   int64 `json:"points"`
}

type StatusEvent struct {
	From  string    `json:"from,omitempty"`
	To    string    `json:"to"`
	Actor string    `json:"actor"`
	At    time.Time `json:"at"`
}

type Order struct {
	ID              string        `json:"id"`
	Number          string        `json:"number"`
	Status          string        `json:"status"`
	PricingStatus   string        `json:"pricingStatus"`
	PaymentStatus   string        `json:"paymentStatus"`
	Contact         Contact       `json:"contact"`
	ShippingAddress *Address      `json:"shippingAddress"`
	ShippingMethod  *Method       `json:"shippingMethod"`
	PaymentMethod   *Method       `json:"paymentMethod"`
	StatusHistory   []StatusEvent `json:"statusHistory"`
	Items           []OrderItem   `json:"items"`
	Samples         []string      `json:"samples"`
	Gift            Gift          `json:"gift"`
	Promo           *string       `json:"promo"`
	Totals          Totals        `json:"totals"`
	PlacedAt        time.Time     `json:"placedAt"`
	Currency        string        `json:"currency"`
	DeliveryWindow  *[2]string    `json:"deliveryWindow"`
	// PaiementEnLigneDisponible dit à la boutique si la passerelle est
	// branchée. Sans clé GeniusPay, elle n'affiche pas de bouton « Payer »
	// plutôt que d'en proposer un qui échoue : une cliente qui clique sur
	// un bouton mort croit que la boutique est cassée, pas qu'une variable
	// d'environnement manque.
	//
	// Le champ n'est jamais écrit dans payload_json: il est posé à la
	// lecture, comme PricingStatus, parce qu'il dépend de la configuration
	// du jour et non de la commande.
	// omitempty: à la création, la commande est rangée telle quelle en base.
	// Sans cela, un « false » du jour de la commande se figerait dans
	// payload_json et survivrait au branchement de la passerelle.
	PaiementEnLigneDisponible bool `json:"onlinePaymentAvailable,omitempty"`
}

func normalizeOrder(order *Order) {
	if order.PricingStatus == "" {
		order.PricingStatus = "awaiting_confirmation"
	}
	if order.PaymentStatus == "" {
		order.PaymentStatus = "not_configured"
	}
}

type OrderResponse struct {
	Order       Order  `json:"order"`
	AccessToken string `json:"accessToken,omitempty"`
}

type statusRequest struct {
	Status string `json:"status"`
}

type returnRequestInput struct {
	Reason         string `json:"reason"`
	Message        string `json:"message"`
	TurnstileToken string `json:"turnstileToken"`
}

type orderLookupRequest struct {
	Number         string `json:"number"`
	Contact        string `json:"contact"`
	TurnstileToken string `json:"turnstileToken"`
}

type lookupWindow struct {
	start time.Time
	count int
}

type orderLookupLimiter struct {
	mu       sync.Mutex
	requests map[string]lookupWindow
}

type invalidOrder struct {
	message string
}

func (e invalidOrder) Error() string { return e.message }

var phoneDigits = regexp.MustCompile(`\D`)
var trackingPhoneCharacters = regexp.MustCompile(`^[+0-9().\-\s]+$`)

func main() {
	port := env("ORDERS_PORT", "8083")
	db, err := database.Open(filepath.Join(env("DATA_DIR", "./data"), "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	// Le garde-fou de Verifier attrape ici le cas qui, autrement, ne se
	// voit qu'après coup: GeniusPay n'ayant pas d'hôte d'essai distinct,
	// seul le préfixe des clés sépare l'argent réel de l'essai. Mieux vaut
	// refuser de démarrer que servir une boutique qui débite pour de vrai
	// en croyant simuler.
	configPaiement := geniuspay.ConfigurationDepuisEnv()
	if err := configPaiement.Verifier(); err != nil {
		log.Fatalf("configuration GeniusPay: %v", err)
	}
	if configPaiement.Active() {
		log.Printf("online payments enabled (geniuspay, sandbox=%t)", configPaiement.Sandbox())
	} else {
		log.Print("online payments disabled: no GeniusPay keys configured")
	}
	passerellePaiement := geniuspay.Nouveau(configPaiement)

	// Le filet. Sans cette boucle, un paiement dont le rappel s'est perdu
	// reste perdu jusqu'à ce qu'un humain pense à cliquer, et la cliente est
	// relancée pour une commande qu'elle a payée.
	ctxPaiements, arreterPaiements := context.WithCancel(context.Background())
	defer arreterPaiements()
	go TournerReconciliation(ctxPaiements, db, passerellePaiement, intervalleReconciliation())

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("orders"))
	mux.HandleFunc(ordersPath, orderCollection(db))
	mux.Handle(ordersPath+"/track", orderTracking(db, &orderLookupLimiter{requests: make(map[string]lookupWindow)}))
	// Ces deux routes précèdent le routeur de ressources parce qu'elles ne
	// portent pas sur une commande: « paiements » n'est pas un numéro.
	mux.HandleFunc(ordersPath+"/paiements/geniuspay", recevoirRappelGeniusPay(db, passerellePaiement))
	mux.HandleFunc(ordersPath+"/paiements/status", etatPaiementEnLigne(passerellePaiement))
	mux.HandleFunc(ordersPath+"/paiements/intentions", tentativesPaiement(db))
	mux.HandleFunc(ordersPath+"/paiements/rappels", rappelsPaiement(db))
	mux.HandleFunc(ordersPath+"/paiements/reconciliation", func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		reconcilierPaiements(db, passerellePaiement, w, r)
	})
	mux.HandleFunc(ordersPath+"/", orderResource(db, passerellePaiement))

	log.Printf("orders service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

// intervalleReconciliation lit l'intervalle de la boucle de réconciliation.
//
// Dix minutes par défaut: assez espacé pour ne pas marteler le prestataire,
// assez fréquent pour qu'un encaissement perdu ne dorme pas une nuit.
// `0` éteint la boucle, pour les déploiements qui préfèrent un cron externe.
func intervalleReconciliation() time.Duration {
	brut := strings.TrimSpace(os.Getenv("PAYMENTS_RECONCILE_MINUTES"))
	if brut == "" {
		return 10 * time.Minute
	}
	minutes, err := strconv.Atoi(brut)
	if err != nil || minutes < 0 {
		log.Printf("PAYMENTS_RECONCILE_MINUTES invalide (%q), 10 minutes retenues", brut)
		return 10 * time.Minute
	}
	return time.Duration(minutes) * time.Minute
}

func orderCollection(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPost:
			createOrder(db, w, r)
		case http.MethodGet:
			if !requireAdmin(w, r) {
				return
			}
			listOrders(db, w, r)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func orderResource(db *database.DB, pass passerelle) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		resourcePath := strings.TrimPrefix(strings.TrimSuffix(r.URL.Path, "/"), ordersPath+"/")
		parts := strings.Split(resourcePath, "/")
		if len(parts) == 2 && parts[1] == "paiements" && parts[0] != "" {
			if !requireAdmin(w, r) {
				return
			}
			switch r.Method {
			case http.MethodGet:
				paiementsCommande(db, w, r, parts[0])
			case http.MethodPost:
				enregistrerMouvement(db, w, r, parts[0], mouvementEncaissement)
			default:
				httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			}
			return
		}
		if len(parts) == 2 && parts[1] == "remboursements" && parts[0] != "" {
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			if !requireAdmin(w, r) {
				return
			}
			enregistrerMouvement(db, w, r, parts[0], mouvementRemboursement)
			return
		}
		// Le paiement en ligne est demandé par le client lui-même, muni du
		// jeton remis à la création de sa commande: c'est le seul titre
		// dont il dispose, puisqu'il commande sans compte. Le contrôle est
		// fait dans le corps de la fonction, qui a besoin de la ligne de
		// commande pour comparer le jeton.
		if len(parts) == 2 && parts[1] == "paiement-en-ligne" && parts[0] != "" {
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			demarrerPaiementEnLigne(db, pass, w, r, parts[0])
			return
		}
		if len(parts) == 2 && parts[1] == "tarification" && parts[0] != "" {
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			if !requireAdmin(w, r) {
				return
			}
			confirmerTarification(db, w, r, parts[0])
			return
		}
		if len(parts) == 2 && parts[1] == "returns" && parts[0] != "" {
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			createReturnRequest(db, w, r, parts[0])
			return
		}
		if len(parts) == 2 && parts[1] == "notes" && parts[0] != "" {
			if !requireAdmin(w, r) {
				return
			}
			orderNotes(db, w, r, parts[0])
			return
		}
		if len(parts) != 1 || parts[0] == "" {
			httpx.Error(w, http.StatusNotFound, "order not found")
			return
		}
		number := parts[0]
		switch r.Method {
		case http.MethodGet:
			getOrder(db, pass, w, r, number)
		case http.MethodPatch:
			if !requireAdmin(w, r) {
				return
			}
			updateOrderStatus(db, w, r, number)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func orderTracking(db *database.DB, limiter *orderLookupLimiter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !limiter.allow(lookupClientIP(r), time.Now()) {
			w.Header().Set("Retry-After", strconv.Itoa(int(orderLookupWindow.Seconds())))
			httpx.Error(w, http.StatusTooManyRequests, "too many order lookups")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input orderLookupRequest
		if err := decoder.Decode(&input); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid order lookup")
			return
		}
		var trailing any
		if err := decoder.Decode(&trailing); err != io.EOF {
			httpx.Error(w, http.StatusBadRequest, "invalid order lookup")
			return
		}
		if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "order_tracking") {
			return
		}
		input.Number = strings.ToUpper(strings.TrimSpace(input.Number))
		input.Contact = strings.TrimSpace(input.Contact)
		if input.Number == "" || len(input.Number) > 64 || len(input.Contact) > 254 {
			httpx.Error(w, http.StatusBadRequest, "order number and email or phone are required")
			return
		}
		contact, valid := normalizeLookupContact(input.Contact)
		if !valid {
			httpx.Error(w, http.StatusBadRequest, "enter a valid email address or phone number")
			return
		}

		var id, payload string
		if err := db.QueryRowContext(r.Context(), `SELECT id,payload_json FROM orders WHERE number=?`, input.Number).
			Scan(&id, &payload); errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "order not found or verification details do not match")
			return
		} else if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load order")
			return
		}

		var order Order
		if err := json.Unmarshal([]byte(payload), &order); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
			return
		}
		if !orderContactMatches(order.Contact, contact) {
			httpx.Error(w, http.StatusNotFound, "order not found or verification details do not match")
			return
		}
		order.ID = ""
		order.Contact = Contact{}
		order.ShippingAddress = nil
		order.PaymentMethod = nil
		history, err := readOrderStatusHistory(r, db, id)
		if err != nil {
			log.Printf("read order status history for %s: %v", input.Number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not read order history")
			return
		}
		order.StatusHistory = history
		normalizeOrder(&order)
		httpx.JSON(w, http.StatusOK, order)
	}
}

type lookupContact struct {
	email string
	phone string
}

func normalizeLookupContact(value string) (lookupContact, bool) {
	if strings.Contains(value, "@") {
		address, err := mail.ParseAddress(value)
		if err != nil || address.Address != value {
			return lookupContact{}, false
		}
		return lookupContact{email: strings.ToLower(address.Address)}, true
	}
	if !trackingPhoneCharacters.MatchString(value) {
		return lookupContact{}, false
	}
	digits := phoneDigits.ReplaceAllString(value, "")
	if len(digits) < 8 || len(digits) > 15 {
		return lookupContact{}, false
	}
	return lookupContact{phone: digits}, true
}

func orderContactMatches(actual Contact, expected lookupContact) bool {
	if expected.email != "" {
		return subtle.ConstantTimeCompare([]byte(strings.ToLower(strings.TrimSpace(actual.Email))), []byte(expected.email)) == 1
	}
	actualPhone := phoneDigits.ReplaceAllString(actual.Phone, "")
	return subtle.ConstantTimeCompare([]byte(actualPhone), []byte(expected.phone)) == 1
}

func lookupClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	if remoteIP := net.ParseIP(host); remoteIP != nil && (remoteIP.IsLoopback() || remoteIP.IsPrivate()) {
		forwarded := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0])
		if forwardedIP := net.ParseIP(forwarded); forwardedIP != nil {
			return forwardedIP.String()
		}
	}
	return host
}

func (l *orderLookupLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.requests == nil {
		l.requests = make(map[string]lookupWindow)
	}
	window, exists := l.requests[ip]
	if !exists {
		if len(l.requests) >= maxOrderLookupIPs {
			for key, stored := range l.requests {
				if now.Sub(stored.start) >= orderLookupWindow {
					delete(l.requests, key)
				}
			}
			if len(l.requests) >= maxOrderLookupIPs {
				return false
			}
		}
		window = lookupWindow{start: now}
	}
	if now.Sub(window.start) >= orderLookupWindow {
		window = lookupWindow{start: now}
	}
	if window.count >= maxOrderLookupCount {
		return false
	}
	window.count++
	l.requests[ip] = window
	return true
}

func createReturnRequest(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	r.Body = http.MaxBytesReader(w, r.Body, 12<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input returnRequestInput
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid return request")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid return request")
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "order_return") {
		return
	}
	input.Reason = strings.TrimSpace(input.Reason)
	input.Message = strings.TrimSpace(input.Message)
	if !validReturnReason(input.Reason) || len(input.Message) > 2000 {
		httpx.Error(w, http.StatusBadRequest, "a valid reason is required and the message must be 2000 characters or fewer")
		return
	}

	token := r.Header.Get("X-Order-Access-Token")
	if token == "" {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start return request")
		return
	}
	defer tx.Rollback()

	var status, storedHash string
	if err := tx.QueryRowContext(r.Context(), `SELECT status,lookup_token_hash FROM orders WHERE number=?`, number).
		Scan(&status, &storedHash); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if storedHash == "" || subtle.ConstantTimeCompare([]byte(tokenHash(token)), []byte(storedHash)) != 1 {
		httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
		return
	}
	if status != "livree" {
		httpx.Error(w, http.StatusConflict, "return requests are available after delivery")
		return
	}
	var openRequests int
	if err := tx.QueryRowContext(r.Context(), `SELECT count(*) FROM operations_records
		WHERE resource='returns' AND json_extract(data_json,'$.orderNumber')=? AND status<>'refuse'`, number).
		Scan(&openRequests); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not check existing return requests")
		return
	}
	if openRequests > 0 {
		httpx.Error(w, http.StatusConflict, "an open return request already exists for this order")
		return
	}

	returnID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create return request")
		return
	}
	now := time.Now().UTC()
	subject := "Demande de retour · " + number
	data, err := json.Marshal(map[string]string{
		"orderNumber": number,
		"reason":      input.Reason,
		"message":     input.Message,
	})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode return request")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO operations_records
		(resource,id,status,subject,data_json,created_at,updated_at)
		VALUES('returns',?,'nouveau',?,?,?,?)`,
		returnID, subject, string(data), now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("create return request for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save return request")
		return
	}
	auditID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create return activity")
		return
	}
	auditData, err := json.Marshal(map[string]string{"reason": input.Reason})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode return activity")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO audit_events
		(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES(?,'client','return-requested','return',?,?,?)`,
		auditID, returnID, string(auditData), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("audit return request for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save return activity")
		return
	}
	if err := createInternalNotification(r, tx, "retour-nouvelle-demande", subject,
		"Une demande de retour a été enregistrée; aucun remboursement n’a été exécuté.", number, now); err != nil {
		log.Printf("notify return request for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not notify the administration")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save return request")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]string{"id": returnID, "status": "nouveau"})
}

func validReturnReason(reason string) bool {
	switch reason {
	case "produit-endommage", "article-manquant", "erreur-de-commande", "ne-convient-pas", "autre":
		return true
	default:
		return false
	}
}

func createOrder(db *database.DB, w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid request body")
		return
	}
	var input CreateOrderRequest
	if err := json.Unmarshal(raw, &input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid order JSON")
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "checkout") {
		return
	}
	if err := validateOrder(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(input.Promo) != "" {
		httpx.Error(w, http.StatusUnprocessableEntity, "promotions are not configured on the server")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start order transaction")
		return
	}
	defer tx.Rollback()

	items, subtotal, err := priceItems(r, tx, input.Items)
	if err != nil {
		var unavailable productUnavailable
		var invalid variantInvalid
		var badInput invalidOrder
		switch {
		case errors.As(err, &unavailable):
			httpx.Error(w, http.StatusConflict, unavailable.Error())
		case errors.As(err, &invalid):
			httpx.Error(w, http.StatusBadRequest, invalid.Error())
		case errors.As(err, &badInput):
			httpx.Error(w, http.StatusBadRequest, err.Error())
		default:
			log.Printf("price order items: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not price order items")
		}
		return
	}

	customerID, err := upsertCustomer(r, tx, input.Contact)
	if err != nil {
		log.Printf("save order customer: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save customer details")
		return
	}
	id, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order identifier")
		return
	}
	accessToken, err := randomHex(32)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order access token")
		return
	}
	now := time.Now().UTC()
	number, err := orderNumber(now)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order number")
		return
	}
	currency := env("CURRENCY", "XOF")
	if currency != "XOF" && currency != "EUR" {
		httpx.Error(w, http.StatusInternalServerError, "server currency must be XOF or EUR")
		return
	}
	order := Order{
		ID:              id,
		Number:          number,
		Status:          "en-attente",
		PricingStatus:   "awaiting_confirmation",
		PaymentStatus:   "not_configured",
		Contact:         input.Contact,
		ShippingAddress: input.ShippingAddress,
		ShippingMethod:  input.ShippingMethod,
		PaymentMethod:   input.PaymentMethod,
		Items:           items,
		Samples:         append([]string{}, input.Samples...),
		Gift:            input.Gift,
		Totals: Totals{
			Subtotal: subtotal,
		},
		PlacedAt:      now,
		Currency:      currency,
		StatusHistory: []StatusEvent{{To: "en-attente", Actor: "client", At: now}},
	}
	initialTotal, initialVat := montantAvecTVA(subtotal)
	order.Totals.Total = initialTotal
	order.Totals.Vat = initialVat
	customerSnapshot, err := json.Marshal(input.Contact)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode customer details")
		return
	}
	shippingSnapshot, err := json.Marshal(struct {
		Address *Address `json:"address"`
		Method  *Method  `json:"method"`
	}{input.ShippingAddress, input.ShippingMethod})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode shipping details")
		return
	}
	payload, err := json.Marshal(order)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode order")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO orders
		(id,number,customer_id,status,currency,subtotal,discount,shipping,fee,total,vat,customer_snapshot,shipping_snapshot,payload_json,placed_at,pricing_status,stock_reserved,lookup_token_hash)
		VALUES(?,?,?,'en-attente',?,?,0,0,0,?,?,?, ?,?,?,'awaiting_confirmation',0,?)`,
		id, number, customerID, currency, subtotal, initialTotal, initialVat, string(customerSnapshot), string(shippingSnapshot), string(payload), now.Format(time.RFC3339Nano), tokenHash(accessToken)); err != nil {
		log.Printf("insert order: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order")
		return
	}
	if input.CartID != "" {
		if _, err := tx.ExecContext(r.Context(), `INSERT INTO carts
			(cart_id,items_json,status,converted_order_id,created_at,updated_at)
			VALUES(?,'[]','converted',?,?,?)
			ON CONFLICT(cart_id) DO UPDATE SET status='converted',converted_order_id=excluded.converted_order_id,
			updated_at=excluded.updated_at`, input.CartID, id, now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
			log.Printf("mark cart converted for order %s: %v", order.Number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not mark cart as converted")
			return
		}
	}
	historyID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order history entry")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO order_status_history
		(id,order_id,to_status,actor,created_at) VALUES(?,?,'en-attente','client',?)`,
		historyID, id, now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("insert initial order history: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order history")
		return
	}
	for _, item := range items {
		itemPayload, err := json.Marshal(item)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not encode order item")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `INSERT INTO order_items
			(order_id,product_id,product_name,quantity,unit_price,variant_id,payload_json)
			VALUES(?,?,?,?,?,?,?)`,
			id, item.ProductID, item.Name, item.Qty, item.UnitPrice, nullableString(item.VariantID), string(itemPayload)); err != nil {
			log.Printf("insert order item: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not save order items")
			return
		}
	}
	// L'accusé de réception part dans la même transaction que la commande:
	// aucune confirmation ne doit partir pour une commande qui n'existe pas.
	mettreEnFileEtape(r.Context(), tx, order, "en-attente", "")
	if err := createInternalNotification(r, tx, "commande-nouvelle", "Nouvelle commande "+order.Number,
		"Une demande de commande a été enregistrée; son prix reste à confirmer.", order.Number, now); err != nil {
		log.Printf("create order notification %s: %v", order.Number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order notification")
		return
	}
	if err := tx.Commit(); err != nil {
		log.Printf("commit order: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order")
		return
	}
	httpx.JSON(w, http.StatusCreated, OrderResponse{Order: order, AccessToken: accessToken})
}

type queryContext interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func readOrderStatusHistory(r *http.Request, queryer queryContext, orderID string) ([]StatusEvent, error) {
	rows, err := queryer.QueryContext(r.Context(), `SELECT from_status,to_status,actor,created_at
		FROM order_status_history WHERE order_id=? ORDER BY created_at,id`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	history := make([]StatusEvent, 0)
	for rows.Next() {
		var from sql.NullString
		var event StatusEvent
		var at string
		if err := rows.Scan(&from, &event.To, &event.Actor, &at); err != nil {
			return nil, err
		}
		if from.Valid {
			event.From = from.String
		}
		event.At, err = time.Parse(time.RFC3339Nano, at)
		if err != nil {
			return nil, err
		}
		history = append(history, event)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return history, nil
}

func readAllStatusHistory(r *http.Request, queryer queryContext) (map[string][]StatusEvent, error) {
	rows, err := queryer.QueryContext(r.Context(), `SELECT order_id,from_status,to_status,actor,created_at
		FROM order_status_history ORDER BY created_at,id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	histories := make(map[string][]StatusEvent)
	for rows.Next() {
		var orderID string
		var from sql.NullString
		var event StatusEvent
		var at string
		if err := rows.Scan(&orderID, &from, &event.To, &event.Actor, &at); err != nil {
			return nil, err
		}
		if from.Valid {
			event.From = from.String
		}
		event.At, err = time.Parse(time.RFC3339Nano, at)
		if err != nil {
			return nil, err
		}
		histories[orderID] = append(histories[orderID], event)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return histories, nil
}

func validateOrder(input *CreateOrderRequest) error {
	if input.CartID != "" && !validCartTrackingID(input.CartID) {
		return errors.New("cart id is invalid")
	}
	input.Contact.FirstName = strings.TrimSpace(input.Contact.FirstName)
	input.Contact.LastName = strings.TrimSpace(input.Contact.LastName)
	input.Contact.Email = strings.TrimSpace(input.Contact.Email)
	input.Contact.Phone = strings.TrimSpace(input.Contact.Phone)
	if input.ShippingMethod != nil {
		input.ShippingMethod.ID = strings.TrimSpace(input.ShippingMethod.ID)
		input.ShippingMethod.Label = strings.TrimSpace(input.ShippingMethod.Label)
	}
	if input.PaymentMethod != nil {
		input.PaymentMethod.ID = strings.TrimSpace(input.PaymentMethod.ID)
		input.PaymentMethod.Label = strings.TrimSpace(input.PaymentMethod.Label)
	}
	if input.ShippingAddress != nil {
		input.ShippingAddress.Address = strings.TrimSpace(input.ShippingAddress.Address)
		input.ShippingAddress.City = strings.TrimSpace(input.ShippingAddress.City)
		input.ShippingAddress.Landmark = strings.TrimSpace(input.ShippingAddress.Landmark)
		input.ShippingAddress.Notes = strings.TrimSpace(input.ShippingAddress.Notes)
	}
	input.Gift.Message = strings.TrimSpace(input.Gift.Message)
	if input.Contact.FirstName == "" || strings.TrimSpace(input.Contact.LastName) == "" {
		return errors.New("first and last name are required")
	}
	address, err := mail.ParseAddress(input.Contact.Email)
	if err != nil || address.Address != input.Contact.Email {
		return errors.New("a valid email address is required")
	}
	digits := phoneDigits.ReplaceAllString(input.Contact.Phone, "")
	if len(digits) < 8 || len(digits) > 15 {
		return errors.New("a valid phone number is required")
	}
	if input.ShippingMethod == nil || strings.TrimSpace(input.ShippingMethod.ID) == "" || strings.TrimSpace(input.ShippingMethod.Label) == "" {
		return errors.New("a shipping method is required")
	}
	if input.PaymentMethod == nil || strings.TrimSpace(input.PaymentMethod.ID) == "" || strings.TrimSpace(input.PaymentMethod.Label) == "" {
		return errors.New("a requested payment method is required")
	}
	if input.ShippingMethod.ID != "retrait" && (input.ShippingAddress == nil ||
		strings.TrimSpace(input.ShippingAddress.Address) == "" || strings.TrimSpace(input.ShippingAddress.City) == "") {
		return errors.New("a shipping address and city are required")
	}
	if len(input.Items) == 0 || len(input.Items) > 50 {
		return errors.New("an order must contain between 1 and 50 items")
	}
	if len(input.Samples) > 2 {
		return errors.New("no more than two samples may be requested")
	}
	if len(strings.TrimSpace(input.Gift.Message)) > 200 {
		return errors.New("gift message must be 200 characters or fewer")
	}
	for _, item := range input.Items {
		if strings.TrimSpace(item.ProductID) == "" || item.Quantity < 1 || item.Quantity > 10 {
			return errors.New("each item requires a product id and quantity from 1 to 10")
		}
		if len(item.VariantID) > 128 || len(item.Shade) > 128 || len(item.Engraving) > 20 {
			return errors.New("item options exceed their allowed lengths")
		}
	}
	if len(input.Contact.FirstName) > 100 || len(input.Contact.LastName) > 100 || len(input.Contact.Email) > 254 || len(input.Contact.Phone) > 50 {
		return errors.New("customer details exceed their allowed lengths")
	}
	for _, sample := range input.Samples {
		if len(sample) > 100 {
			return errors.New("sample identifiers exceed their allowed lengths")
		}
	}
	return nil
}

func validCartTrackingID(id string) bool {
	if len(id) != 36 || id[8] != '-' || id[13] != '-' || id[18] != '-' || id[23] != '-' {
		return false
	}
	for i, char := range id {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			continue
		}
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f') || (char >= 'A' && char <= 'F')) {
			return false
		}
	}
	return true
}

type productUnavailable struct {
	productID string
}

func (e productUnavailable) Error() string {
	return fmt.Sprintf("product %q is unavailable or has insufficient stock", e.productID)
}

type variantInvalid struct {
	productID string
	variantID string
}

func (e variantInvalid) Error() string {
	return fmt.Sprintf("variant %q is not available for product %q", e.variantID, e.productID)
}

func priceItems(r *http.Request, tx *sql.Tx, requested []ItemRequest) ([]OrderItem, int64, error) {
	items := make([]OrderItem, 0, len(requested))
	productQty := make(map[string]int)
	variantQty := make(map[string]int)
	var subtotal int64
	for _, item := range requested {
		var productName, brand string
		var productPrice int64
		var productStock sql.NullInt64
		var active int
		err := tx.QueryRowContext(r.Context(), `SELECT p.name,COALESCE(b.name,''),p.price,p.stock,p.active
			FROM products p LEFT JOIN brands b ON b.id=p.brand_id WHERE p.id=?`, item.ProductID).
			Scan(&productName, &brand, &productPrice, &productStock, &active)
		if err == sql.ErrNoRows {
			return nil, 0, productUnavailable{productID: item.ProductID}
		}
		if err != nil {
			return nil, 0, err
		}
		if active != 1 {
			return nil, 0, productUnavailable{productID: item.ProductID}
		}
		unitPrice := productPrice
		variantLabel := ""
		if item.VariantID != "" {
			var variantStock sql.NullInt64
			err := tx.QueryRowContext(r.Context(), `SELECT label,price,stock FROM product_variants WHERE product_id=? AND id=?`,
				item.ProductID, item.VariantID).Scan(&variantLabel, &unitPrice, &variantStock)
			if err == sql.ErrNoRows {
				return nil, 0, variantInvalid{productID: item.ProductID, variantID: item.VariantID}
			}
			if err != nil {
				return nil, 0, err
			}
			if variantStock.Valid && variantStock.Int64 == 0 {
				return nil, 0, productUnavailable{productID: item.ProductID}
			}
			variantQty[item.ProductID+"\x00"+item.VariantID] += item.Quantity
			if variantStock.Valid && int64(variantQty[item.ProductID+"\x00"+item.VariantID]) > variantStock.Int64 {
				return nil, 0, productUnavailable{productID: item.ProductID}
			}
		}
		productQty[item.ProductID] += item.Quantity
		if productStock.Valid && int64(productQty[item.ProductID]) > productStock.Int64 {
			return nil, 0, productUnavailable{productID: item.ProductID}
		}
		if unitPrice > math.MaxInt64/int64(item.Quantity) {
			return nil, 0, errors.New("order item total exceeds supported amount")
		}
		lineTotal := unitPrice * int64(item.Quantity)
		if subtotal > math.MaxInt64-lineTotal {
			return nil, 0, errors.New("order total exceeds supported amount")
		}
		subtotal += lineTotal

		var engravable bool
		var raw string
		if err := tx.QueryRowContext(r.Context(), `SELECT payload_json FROM products WHERE id=?`, item.ProductID).Scan(&raw); err != nil {
			return nil, 0, err
		}
		var productData struct {
			Engravable bool `json:"engravable"`
		}
		if err := json.Unmarshal([]byte(raw), &productData); err != nil {
			return nil, 0, err
		}
		engravable = productData.Engravable
		if item.Engraving != "" && !engravable {
			return nil, 0, invalidOrder{message: fmt.Sprintf("product %q does not support engraving", item.ProductID)}
		}
		items = append(items, OrderItem{
			ProductID: item.ProductID, Qty: item.Quantity, VariantID: item.VariantID,
			VariantLabel: variantLabel, Shade: item.Shade, Engraving: strings.TrimSpace(item.Engraving),
			Name: productName, Brand: brand, UnitPrice: unitPrice,
		})
	}
	return items, subtotal, nil
}

func upsertCustomer(r *http.Request, tx *sql.Tx, contact Contact) (string, error) {
	id, err := randomHex(16)
	if err != nil {
		return "", err
	}
	payload, err := json.Marshal(contact)
	if err != nil {
		return "", err
	}
	_, err = tx.ExecContext(r.Context(), `INSERT INTO customers(id,email,first_name,last_name,phone,payload_json)
		VALUES(?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET
		first_name=excluded.first_name,last_name=excluded.last_name,phone=excluded.phone,payload_json=excluded.payload_json`,
		id, strings.ToLower(strings.TrimSpace(contact.Email)), strings.TrimSpace(contact.FirstName),
		strings.TrimSpace(contact.LastName), strings.TrimSpace(contact.Phone), string(payload))
	if err != nil {
		return "", err
	}
	var customerID string
	if err := tx.QueryRowContext(r.Context(), `SELECT id FROM customers WHERE email=?`,
		strings.ToLower(strings.TrimSpace(contact.Email))).Scan(&customerID); err != nil {
		return "", err
	}
	return customerID, nil
}

func listOrders(db *database.DB, w http.ResponseWriter, r *http.Request) {
	rows, err := db.QueryContext(r.Context(), `SELECT id,payload_json,pricing_status FROM orders ORDER BY placed_at DESC`)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load orders")
		return
	}
	defer rows.Close()
	type storedOrder struct {
		id            string
		payload       string
		pricingStatus string
	}
	stored := make([]storedOrder, 0)
	for rows.Next() {
		var order storedOrder
		if err := rows.Scan(&order.id, &order.payload, &order.pricingStatus); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read orders")
			return
		}
		stored = append(stored, order)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read orders")
		return
	}
	if err := rows.Close(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read orders")
		return
	}
	histories, err := readAllStatusHistory(r, db)
	if err != nil {
		log.Printf("read order status history: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not read order history")
		return
	}
	items := make([]Order, 0, len(stored))
	for _, row := range stored {
		var order Order
		if err := json.Unmarshal([]byte(row.payload), &order); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
			return
		}
		order.PricingStatus = row.pricingStatus
		normalizeOrder(&order)
		order.StatusHistory = histories[row.id]
		if order.StatusHistory == nil {
			order.StatusHistory = []StatusEvent{}
		}
		items = append(items, order)
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

func getOrder(db *database.DB, pass passerelle, w http.ResponseWriter, r *http.Request, number string) {
	var id, payload, storedHash, pricingStatus string
	err := db.QueryRowContext(r.Context(), `SELECT id,payload_json,lookup_token_hash,pricing_status FROM orders WHERE number=?`, number).
		Scan(&id, &payload, &storedHash, &pricingStatus)
	if err == sql.ErrNoRows {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if ok, authErr := authz.Admin(r); authErr != nil {
		log.Printf("admin authentication check: %v", authErr)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return
	} else if !ok {
		token := r.Header.Get("X-Order-Access-Token")
		if token == "" || storedHash == "" || subtle.ConstantTimeCompare([]byte(tokenHash(token)), []byte(storedHash)) != 1 {
			httpx.Error(w, http.StatusUnauthorized, "valid order access token required")
			return
		}
	}
	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
		return
	}
	order.PricingStatus = pricingStatus
	order.PaiementEnLigneDisponible = paiementEnLigneDisponible(pass)
	normalizeOrder(&order)
	order.StatusHistory, err = readOrderStatusHistory(r, db, id)
	if err != nil {
		log.Printf("read order status history for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not read order history")
		return
	}
	httpx.JSON(w, http.StatusOK, order)
}

func updateOrderStatus(db *database.DB, w http.ResponseWriter, r *http.Request, number string) {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	var input statusRequest
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid status JSON")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start order transaction")
		return
	}
	defer tx.Rollback()

	var id, payload string
	var current, pricingStatus string
	var reserved int
	if err := tx.QueryRowContext(r.Context(), `SELECT id,status,payload_json,stock_reserved,pricing_status FROM orders WHERE number=?`, number).
		Scan(&id, &current, &payload, &reserved, &pricingStatus); err == sql.ErrNoRows {
		httpx.Error(w, http.StatusNotFound, "order not found")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load order")
		return
	}
	if !validTransition(current, input.Status) {
		httpx.Error(w, http.StatusConflict, "invalid order status transition")
		return
	}
	// Confirmer une commande dont le prix n'est pas arrêté enverrait une
	// confirmation sans montant. La confirmation passe par la tarification.
	if input.Status == "confirmee" && pricingStatus != "confirmed" {
		httpx.Error(w, http.StatusConflict, "confirm the price before confirming the order")
		return
	}
	var order Order
	if err := json.Unmarshal([]byte(payload), &order); err != nil {
		log.Printf("decode order %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "stored order is invalid")
		return
	}
	order.PricingStatus = pricingStatus
	normalizeOrder(&order)
	order.StatusHistory, err = readOrderStatusHistory(r, tx, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read order history")
		return
	}
	if input.Status == "confirmee" && reserved == 0 {
		if err := reserveStock(r, tx, id, order.Items); err != nil {
			var unavailable productUnavailable
			if errors.As(err, &unavailable) {
				httpx.Error(w, http.StatusConflict, unavailable.Error())
				return
			}
			log.Printf("reserve stock for order %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not reserve stock")
			return
		}
		reserved = 1
	}
	if input.Status == "annulee" && reserved == 1 {
		if err := releaseStock(r, tx, id); err != nil {
			log.Printf("release stock for order %s: %v", number, err)
			httpx.Error(w, http.StatusInternalServerError, "could not release reserved stock")
			return
		}
		reserved = 0
	}
	transitionAt := time.Now().UTC()
	order.StatusHistory = append(order.StatusHistory, StatusEvent{
		From: current, To: input.Status, Actor: "admin", At: transitionAt,
	})
	historyID, err := randomHex(16)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create order history entry")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO order_status_history
		(id,order_id,from_status,to_status,actor,created_at) VALUES(?,?,?,?,?,?)`,
		historyID, id, current, input.Status, "admin", transitionAt.Format(time.RFC3339Nano)); err != nil {
		log.Printf("insert order history for %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order history")
		return
	}
	order.Status = input.Status
	payload, err = marshalOrder(order)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode order")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE orders SET status=?,stock_reserved=?,payload_json=? WHERE id=?`,
		input.Status, reserved, payload, id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update order")
		return
	}
	mettreEnFileEtape(r.Context(), tx, order, input.Status, "")
	mettreEnFileDemandeAvis(r.Context(), tx, order, input.Status)
	if err := createInternalNotification(r, tx, "commande-statut", "Commande "+number+" : "+input.Status,
		"Le statut de la commande est passé de "+current+" à "+input.Status+".", number, transitionAt); err != nil {
		log.Printf("create status notification %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not save order notification")
		return
	}
	if err := tx.Commit(); err != nil {
		log.Printf("commit order status %s: %v", number, err)
		httpx.Error(w, http.StatusInternalServerError, "could not update order")
		return
	}
	httpx.JSON(w, http.StatusOK, order)
}

func createInternalNotification(r *http.Request, tx *sql.Tx, event, subject, body, orderNumber string, createdAt time.Time) error {
	return createInternalNotificationCtx(r.Context(), tx, event, subject, body, orderNumber, createdAt)
}

// createInternalNotificationCtx est la même chose sans requête HTTP.
//
// La réconciliation des paiements tourne sur une horloge, pas sur un appel :
// elle doit pouvoir prévenir l'administration sans qu'on lui fabrique une
// fausse requête pour la seule valeur qu'on en tirait, son contexte.
func createInternalNotificationCtx(ctx context.Context, tx *sql.Tx, event, subject, body, orderNumber string, createdAt time.Time) error {
	id, err := randomHex(16)
	if err != nil {
		return err
	}
	data, err := json.Marshal(map[string]string{
		"event": event, "resource": "order", "resourceId": orderNumber,
	})
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO notifications
		(id,channel,recipient,subject,body,data_json,created_at)
		VALUES(?,'interne','administration',?,?,?,?)`,
		id, subject, body, string(data), createdAt.UTC().Format(time.RFC3339))
	return err
}

func reserveStock(r *http.Request, tx *sql.Tx, orderID string, items []OrderItem) error {
	productTotals := make(map[string]int)
	variantTotals := make(map[string]int)
	for _, item := range items {
		productTotals[item.ProductID] += item.Qty
		if item.VariantID != "" {
			key := item.ProductID + "\x00" + item.VariantID
			variantTotals[key] += item.Qty
		}
	}
	for productID, quantity := range productTotals {
		var stock sql.NullInt64
		if err := tx.QueryRowContext(r.Context(), `SELECT stock FROM products WHERE id=? AND active=1`, productID).Scan(&stock); err != nil {
			if err == sql.ErrNoRows {
				return productUnavailable{productID: productID}
			}
			return err
		}
		if stock.Valid {
			if stock.Int64 < int64(quantity) {
				return productUnavailable{productID: productID}
			}
			if err := adjustProductStock(r, tx, productID, "", -quantity, orderID, "order-reservation"); err != nil {
				return err
			}
		}
	}
	for key, quantity := range variantTotals {
		parts := strings.SplitN(key, "\x00", 2)
		productID, variantID := parts[0], parts[1]
		var stock sql.NullInt64
		if err := tx.QueryRowContext(r.Context(), `SELECT stock FROM product_variants WHERE product_id=? AND id=?`,
			productID, variantID).Scan(&stock); err != nil {
			if err == sql.ErrNoRows {
				return variantInvalid{productID: productID, variantID: variantID}
			}
			return err
		}
		if stock.Valid {
			if stock.Int64 < int64(quantity) {
				return productUnavailable{productID: productID}
			}
			if err := adjustProductStock(r, tx, productID, variantID, -quantity, orderID, "order-reservation"); err != nil {
				return err
			}
		}
	}
	_, err := tx.ExecContext(r.Context(), `UPDATE orders SET stock_reserved=1 WHERE id=?`, orderID)
	return err
}

func releaseStock(r *http.Request, tx *sql.Tx, orderID string) error {
	rows, err := tx.QueryContext(r.Context(), `SELECT product_id,COALESCE(variant_id,''),-quantity
		FROM stock_movements WHERE order_id=? AND reason='order-reservation' AND quantity<0`, orderID)
	if err != nil {
		return err
	}
	type movement struct {
		productID string
		variantID string
		quantity  int
	}
	movements := make([]movement, 0)
	for rows.Next() {
		var m movement
		if err := rows.Scan(&m.productID, &m.variantID, &m.quantity); err != nil {
			rows.Close()
			return err
		}
		movements = append(movements, m)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}
	for _, m := range movements {
		if err := adjustProductStock(r, tx, m.productID, m.variantID, m.quantity, orderID, "order-cancelled"); err != nil {
			return err
		}
	}
	return nil
}

func adjustProductStock(r *http.Request, tx *sql.Tx, productID, variantID string, delta int, orderID, reason string) error {
	var table string
	var stock sql.NullInt64
	var raw string
	if variantID == "" {
		table = "products"
		if err := tx.QueryRowContext(r.Context(), `SELECT stock,payload_json FROM products WHERE id=?`, productID).Scan(&stock, &raw); err != nil {
			return err
		}
	} else {
		table = "product_variants"
		if err := tx.QueryRowContext(r.Context(), `SELECT stock,payload_json FROM product_variants WHERE product_id=? AND id=?`,
			productID, variantID).Scan(&stock, &raw); err != nil {
			return err
		}
	}
	if !stock.Valid {
		return nil
	}
	next := stock.Int64 + int64(delta)
	if next < 0 {
		return productUnavailable{productID: productID}
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &payload); err != nil {
		return err
	}
	payload["stock"], _ = json.Marshal(next)
	rawNext, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if table == "products" {
		_, err = tx.ExecContext(r.Context(), `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
			next, string(rawNext), productID)
	} else {
		_, err = tx.ExecContext(r.Context(), `UPDATE product_variants SET stock=?,payload_json=? WHERE product_id=? AND id=?`,
			next, string(rawNext), productID, variantID)
		if err == nil {
			if err := syncVariantStock(r, tx, productID, variantID, next); err != nil {
				return err
			}
		}
	}
	if err != nil {
		return err
	}
	movementID, err := randomHex(16)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(r.Context(), `INSERT INTO stock_movements(id,product_id,variant_id,quantity,reason,order_id)
		VALUES(?,?,?,?,?,?)`, movementID, productID, nullableString(variantID), delta, reason, orderID)
	return err
}

func syncVariantStock(r *http.Request, tx *sql.Tx, productID, variantID string, stock int64) error {
	var raw string
	if err := tx.QueryRowContext(r.Context(), `SELECT payload_json FROM products WHERE id=?`, productID).Scan(&raw); err != nil {
		return err
	}
	var product map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &product); err != nil {
		return err
	}
	var variants []map[string]json.RawMessage
	if err := json.Unmarshal(product["variants"], &variants); err != nil {
		return fmt.Errorf("product %s has invalid variant payload: %w", productID, err)
	}
	found := false
	for _, variant := range variants {
		var id string
		if err := json.Unmarshal(variant["id"], &id); err != nil {
			return fmt.Errorf("product %s has invalid variant id: %w", productID, err)
		}
		if id == variantID {
			stockValue, err := json.Marshal(stock)
			if err != nil {
				return err
			}
			variant["stock"] = stockValue
			found = true
			break
		}
	}
	if !found {
		return fmt.Errorf("variant %s is missing from product %s payload", variantID, productID)
	}
	variantsValue, err := json.Marshal(variants)
	if err != nil {
		return err
	}
	product["variants"] = variantsValue
	productValue, err := json.Marshal(product)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(r.Context(), `UPDATE products SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		string(productValue), productID)
	return err
}

func validTransition(current, next string) bool {
	switch {
	case current == "en-attente" && next == "confirmee":
		return true
	case current == "confirmee" && next == "expediee":
		return true
	case current == "expediee" && next == "livree":
		return true
	case current != "annulee" && current != "livree" && next == "annulee":
		return true
	default:
		return false
	}
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	_, ok := authz.Exiger(w, r)
	return ok
}

func marshalOrder(order Order) (string, error) {
	raw, err := json.Marshal(order)
	return string(raw), err
}

func orderNumber(now time.Time) (string, error) {
	id, err := randomHex(8)
	if err != nil {
		return "", err
	}
	return "RO-" + now.Format("20060102") + "-" + strings.ToUpper(id), nil
}

func randomHex(bytes int) (string, error) {
	raw := make([]byte, bytes)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func montantAvecTVA(base int64) (total, vat int64) {
	rate, err := strconv.Atoi(env("VAT_RATE", "18"))
	if err != nil || rate < 0 || rate > 100 {
		rate = 18
	}
	included, err := strconv.ParseBool(env("VAT_INCLUDED", "true"))
	if err != nil {
		included = true
	}
	if rate == 0 {
		return base, 0
	}
	if included {
		denominator := 100 + int64(rate)
		net := arrondiDivision(base*100, denominator)
		vat = base - net
		return base, vat
	}
	vat = arrondiDivision(base*int64(rate), 100)
	return base + vat, vat
}

func arrondiDivision(numerator, denominator int64) int64 {
	if denominator <= 0 {
		return 0
	}
	quotient := numerator / denominator
	remainder := numerator % denominator
	if remainder*2 >= denominator {
		quotient++
	}
	return quotient
}
