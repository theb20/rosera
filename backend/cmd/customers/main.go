package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

type Customer struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	Phone     string `json:"phone"`
	CreatedAt string `json:"createdAt"`
}

type customerInput struct {
	Email     string `json:"email"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	Phone     string `json:"phone"`
}

func main() {
	port := env("CUSTOMERS_PORT", "8084")
	db, err := database.Open(filepath.Join(env("DATA_DIR", "./data"), "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("customers"))
	mux.HandleFunc(customersPath, customerCollection(db))
	// Comptes clientes: inscription, connexion, session courante, déconnexion.
	// Enregistrés avant la collection d'administration pour que leurs chemins,
	// plus précis, l'emportent sur le préfixe.
	limiter := newAccountLimiter()
	mux.HandleFunc(accountsPath, accounts(db))
	// Avant le préfixe « /v1/customers/ », qui ramasserait ces chemins et
	// prendrait « mot-de-passe » pour un identifiant de cliente.
	mux.HandleFunc(resetPath, motDePasse(db))
	mux.HandleFunc(resetPath+"/", motDePasse(db))
	mux.HandleFunc(sessionsPath, sessions(db, limiter))
	mux.HandleFunc(sessionsPath+"/", sessions(db, limiter))
	// Enregistrée après les chemins de comptes: un motif littéral l'emporte
	// sur ce préfixe, les routes clientes restent donc prioritaires.
	mux.HandleFunc(customersPath+"/", customerByID(db))

	log.Printf("customers service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func customerCollection(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		switch r.Method {
		case http.MethodGet:
			listeClientes(db, w, r)
		case http.MethodPost:
			createCustomer(db, w, r)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func customerPageParameters(r *http.Request) (int, int, bool) {
	limit := 25
	offset := 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 100 {
			return 0, 0, false
		}
		limit = value
	}
	if raw := r.URL.Query().Get("offset"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 {
			return 0, 0, false
		}
		offset = value
	}
	if len(r.URL.Query().Get("q")) > 200 {
		return 0, 0, false
	}
	return limit, offset, true
}

func createCustomer(db *database.DB, w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input customerInput
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid customer JSON")
		return
	}
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	input.FirstName = strings.TrimSpace(input.FirstName)
	input.LastName = strings.TrimSpace(input.LastName)
	input.Phone = strings.TrimSpace(input.Phone)
	address, err := mail.ParseAddress(input.Email)
	if err != nil || address.Address != input.Email || input.FirstName == "" || input.LastName == "" ||
		len(input.Email) > 254 || len(input.FirstName) > 100 || len(input.LastName) > 100 || len(input.Phone) > 50 {
		httpx.Error(w, http.StatusBadRequest, "valid email, first name and last name are required")
		return
	}

	id, err := randomID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create customer identifier")
		return
	}
	payload, err := json.Marshal(input)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode customer")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	var existing int
	if err := tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM customers WHERE email=?)`,
		input.Email).Scan(&existing); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not check existing customer")
		return
	}

	_, err = tx.ExecContext(r.Context(), `INSERT INTO customers
		(id,email,first_name,last_name,phone,payload_json) VALUES(?,?,?,?,?,?)
		ON CONFLICT(email) DO UPDATE SET first_name=excluded.first_name,last_name=excluded.last_name,
		phone=excluded.phone,payload_json=excluded.payload_json`,
		id, input.Email, input.FirstName, input.LastName, input.Phone, string(payload))
	if err != nil {
		log.Printf("save customer: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save customer")
		return
	}
	customer, err := readCustomer(r, tx, input.Email)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read saved customer")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save customer")
		return
	}
	status := http.StatusCreated
	if existing != 0 {
		status = http.StatusOK
	}
	httpx.JSON(w, status, customer)
}

func readCustomer(r *http.Request, tx *sql.Tx, email string) (Customer, error) {
	var customer Customer
	err := tx.QueryRowContext(r.Context(), `SELECT id,email,first_name,last_name,phone,created_at
		FROM customers WHERE email=?`, email).Scan(&customer.ID, &customer.Email, &customer.FirstName,
		&customer.LastName, &customer.Phone, &customer.CreatedAt)
	return customer, err
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	ok, err := authz.Admin(r)
	if err != nil {
		log.Printf("admin authentication check: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return false
	}
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "admin authentication required")
		return false
	}
	return true
}

func randomID() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	return "cus-" + hex.EncodeToString(id[:]), nil
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
