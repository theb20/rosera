package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/mail"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

const (
	accountsPath = "/v1/customers/accounts"
	sessionsPath = "/v1/customers/sessions"

	// Un mot de passe court se devine; une règle de composition, elle, ne fait
	// que produire « Motdepasse1! ». La longueur est la seule exigence qui
	// résiste vraiment, alors c'est la seule posée ici.
	passwordMin = 10
	passwordMax = 200
	nameMax     = 60

	// 600 000 itérations: la valeur recommandée par l'OWASP pour PBKDF2-HMAC-SHA256,
	// mesurée à ~70 ms sur cette machine. Le nombre est stocké avec l'empreinte,
	// ce qui permettra de le relever sans invalider les comptes déjà créés.
	pbkdf2Iterations = 600_000
	pbkdf2KeyLength  = 32

	sessionLifetime   = 30 * 24 * time.Hour
	loginWindow       = 15 * time.Minute
	maxLoginFailures  = 5
	maxAccountRequest = 16 << 10
)

// customerAccount est ce que la boutique apprend d'une cliente connectée.
// Ni empreinte, ni sel, ni jeton: rien qui serve à se faire passer pour elle.
type customerAccount struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	Phone     string `json:"phone"`
	CreatedAt string `json:"createdAt"`
}

type accountLimiter struct {
	mu       sync.Mutex
	failures map[string]accountFailure
}

type accountFailure struct {
	count       int
	windowStart time.Time
	blockedTill time.Time
}

func newAccountLimiter() *accountLimiter {
	return &accountLimiter{failures: make(map[string]accountFailure)}
}

func (l *accountLimiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	attempt, exists := l.failures[key]
	if !exists {
		return true
	}
	if !attempt.blockedTill.IsZero() && now.Before(attempt.blockedTill) {
		return false
	}
	if now.Sub(attempt.windowStart) >= loginWindow || !attempt.blockedTill.IsZero() {
		delete(l.failures, key)
	}
	return true
}

func (l *accountLimiter) fail(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	attempt := l.failures[key]
	if attempt.windowStart.IsZero() || now.Sub(attempt.windowStart) >= loginWindow {
		attempt = accountFailure{windowStart: now}
	}
	attempt.count++
	if attempt.count >= maxLoginFailures {
		attempt.blockedTill = now.Add(loginWindow)
	}
	l.failures[key] = attempt
}

func (l *accountLimiter) clear(key string) {
	l.mu.Lock()
	delete(l.failures, key)
	l.mu.Unlock()
}

// accounts sert l'inscription.
func accounts(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		var input struct {
			Email          string `json:"email"`
			Password       string `json:"password"`
			FirstName      string `json:"firstName"`
			LastName       string `json:"lastName"`
			Phone          string `json:"phone"`
			TurnstileToken string `json:"turnstileToken"`
		}
		if !decodeAccountBody(w, r, &input) {
			return
		}
		if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "account") {
			return
		}

		email, ok := normalizeEmail(input.Email)
		if !ok {
			httpx.Error(w, http.StatusBadRequest, "a valid email address is required")
			return
		}
		if !validPassword(input.Password) {
			httpx.Error(w, http.StatusBadRequest, "password too short")
			return
		}
		firstName := trimTo(input.FirstName, nameMax)
		if firstName == "" {
			httpx.Error(w, http.StatusBadRequest, "a first name is required")
			return
		}
		lastName := trimTo(input.LastName, nameMax)
		phone := trimTo(input.Phone, nameMax)

		hash, salt, err := hashPassword(input.Password)
		if err != nil {
			log.Printf("hash customer password: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not create the account")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not create the account")
			return
		}
		defer tx.Rollback()

		now := time.Now().UTC().Format(time.RFC3339Nano)
		var id, existingHash string
		err = tx.QueryRowContext(r.Context(),
			`SELECT id, password_hash FROM customers WHERE email=? COLLATE NOCASE`, email).Scan(&id, &existingHash)
		switch {
		case err == nil && existingHash != "":
			// Une adresse déjà inscrite. Le dire révèle qu'un compte existe, mais
			// le taire enverrait la cliente dans un mur: elle ne pourrait ni
			// s'inscrire ni comprendre pourquoi. Tant qu'aucun envoi d'e-mail
			// n'existe pour lever l'ambiguïté, mieux vaut la phrase utile.
			httpx.Error(w, http.StatusConflict, "an account already exists for this email address")
			return
		case err == nil:
			// La cliente avait commandé en invitée: son compte se greffe sur la
			// fiche existante, et son historique de commandes la suit.
			if _, err := tx.ExecContext(r.Context(),
				`UPDATE customers SET password_hash=?,password_salt=?,password_iterations=?,account_created_at=?,
					first_name=?,last_name=?,phone=CASE WHEN ?='' THEN phone ELSE ? END WHERE id=?`,
				hash, salt, pbkdf2Iterations, now, firstName, lastName, phone, phone, id); err != nil {
				log.Printf("attach customer account: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not create the account")
				return
			}
		case errors.Is(err, sql.ErrNoRows):
			id, err = randomID()
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not create the account")
				return
			}
			if _, err := tx.ExecContext(r.Context(),
				`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json,created_at,
					password_hash,password_salt,password_iterations,account_created_at)
				VALUES(?,?,?,?,?,'{}',?,?,?,?,?)`,
				id, email, firstName, lastName, phone, now, hash, salt, pbkdf2Iterations, now); err != nil {
				log.Printf("insert customer account: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not create the account")
				return
			}
		default:
			log.Printf("read customer for signup: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not create the account")
			return
		}

		// L'appareil de l'inscription est le premier du compte: il n'est
		// par construction jamais « nouveau », et l'e-mail de bienvenue
		// dit déjà que le compte vient d'être ouvert.
		token, _, _, err := openSession(r.Context(), tx, r, id, time.Now().UTC())
		if err != nil {
			log.Printf("open customer session: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not create the account")
			return
		}
		mettreEnFileBienvenue(r.Context(), tx, id, email, firstName)
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not create the account")
			return
		}
		account, err := readAccount(r.Context(), db, id)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read the account")
			return
		}
		httpx.JSON(w, http.StatusCreated, map[string]any{
			"token":     token,
			"expiresAt": time.Now().UTC().Add(sessionLifetime).Format(time.RFC3339),
			"customer":  account,
		})
	}
}

// sessions sert la connexion, la lecture de la session courante et la déconnexion.
func sessions(db *database.DB, limiter *accountLimiter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rest := strings.Trim(strings.TrimPrefix(strings.TrimSuffix(r.URL.Path, "/"), sessionsPath), "/")
		switch {
		case rest == "" && r.Method == http.MethodPost:
			login(db, limiter, w, r)
		case rest == "current" && r.Method == http.MethodGet:
			currentSession(db, w, r)
		case rest == "current" && r.Method == http.MethodDelete:
			logout(db, w, r)
		case rest == "google" && r.Method == http.MethodPost:
			loginWithFirebaseProvider(db, w, r, "Google")
		case rest == "facebook" && r.Method == http.MethodPost:
			loginWithFirebaseProvider(db, w, r, "Facebook")
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func login(db *database.DB, limiter *accountLimiter, w http.ResponseWriter, r *http.Request) {
	ip := clientAddress(r)
	now := time.Now().UTC()
	if !limiter.allow(ip, now) {
		w.Header().Set("Retry-After", strconv.Itoa(int(loginWindow.Seconds())))
		httpx.Error(w, http.StatusTooManyRequests, "too many failed sign-in attempts")
		return
	}

	var input struct {
		Email          string `json:"email"`
		Password       string `json:"password"`
		TurnstileToken string `json:"turnstileToken"`
	}
	if !decodeAccountBody(w, r, &input) {
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "account") {
		return
	}
	email, _ := normalizeEmail(input.Email)

	var id, hash, salt, statut string
	var iterations int
	err := db.QueryRowContext(r.Context(),
		`SELECT id,password_hash,password_salt,password_iterations,status FROM customers
			WHERE email=? COLLATE NOCASE AND password_hash<>''`, email).Scan(&id, &hash, &salt, &iterations, &statut)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		log.Printf("read customer for sign-in: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	// Adresse inconnue: on calcule quand même une empreinte, sur un sel bidon.
	// Sans cela, une réponse immédiate trahirait qu'aucun compte ne porte cette
	// adresse, et l'on pourrait moissonner le fichier client à la montre.
	if errors.Is(err, sql.ErrNoRows) {
		_, _, _ = verifyPassword(input.Password, strings.Repeat("00", 16), pbkdf2Iterations, strings.Repeat("00", pbkdf2KeyLength))
		limiter.fail(ip, now)
		httpx.Error(w, http.StatusUnauthorized, "incorrect email address or password")
		return
	}
	matches, _, err := verifyPassword(input.Password, salt, iterations, hash)
	if err != nil {
		log.Printf("verify customer password: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	if !matches {
		limiter.fail(ip, now)
		httpx.Error(w, http.StatusUnauthorized, "incorrect email address or password")
		return
	}
	// Le statut n'est opposé qu'une fois le mot de passe reconnu. Refuser
	// plus tôt répondrait « ce compte est suspendu » à qui tape une adresse
	// au hasard, et dirait donc qui est cliente ici.
	if statut != statutActif {
		httpx.Error(w, http.StatusForbidden, "this account is suspended")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	defer tx.Rollback()
	token, appareil, nouvelAppareil, err := openSession(r.Context(), tx, r, id, now)
	if err != nil {
		log.Printf("open customer session: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	if nouvelAppareil {
		var email, prenom string
		if err := tx.QueryRowContext(r.Context(), `SELECT email,first_name FROM customers WHERE id=?`, id).
			Scan(&email, &prenom); err == nil {
			mettreEnFileConnexionNouvelAppareil(r.Context(), tx, id, email, prenom, appareil, now)
		}
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	limiter.clear(ip)

	account, err := readAccount(r.Context(), db, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the account")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"token":     token,
		"expiresAt": now.Add(sessionLifetime).Format(time.RFC3339),
		"customer":  account,
	})
}

func currentSession(db *database.DB, w http.ResponseWriter, r *http.Request) {
	id, ok := customerFromRequest(db, r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "sign-in required")
		return
	}
	account, err := readAccount(r.Context(), db, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the account")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"customer": account})
}

func logout(db *database.DB, w http.ResponseWriter, r *http.Request) {
	token := sessionToken(r)
	if token != "" {
		if _, err := db.ExecContext(r.Context(),
			`DELETE FROM customer_sessions WHERE token_hash=?`, hashSessionToken(token)); err != nil {
			log.Printf("delete customer session: %v", err)
		}
	}
	// Se déconnecter réussit toujours: une session déjà close ou inconnue laisse
	// la cliente déconnectée, qui est le résultat demandé.
	w.WriteHeader(http.StatusNoContent)
}

// customerFromRequest rend l'identifiant de la cliente connectée, s'il y en a une.
// Les autres services l'utiliseront pour réserver une ressource à sa propriétaire.
func customerFromRequest(db *database.DB, r *http.Request) (string, bool) {
	token := sessionToken(r)
	if token == "" {
		return "", false
	}
	// La jointure sur le statut est ce qui rend le blocage immédiat: sans
	// elle, une cliente bloquée resterait connectée jusqu'à l'expiration de
	// son jeton, soit un mois.
	var id string
	err := db.QueryRowContext(r.Context(),
		`SELECT s.customer_id FROM customer_sessions s
			JOIN customers c ON c.id=s.customer_id
			WHERE s.token_hash=? AND s.expires_at>? AND c.status=?`,
		hashSessionToken(token), time.Now().UTC().Format(time.RFC3339Nano), statutActif).Scan(&id)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			log.Printf("read customer session: %v", err)
		}
		return "", false
	}
	return id, true
}

// openSession ouvre une session et note l'appareil qui s'en sert.
//
// `nouveau` dit si cet appareil est inconnu du compte, pour que l'appelant
// décide d'en avertir la cliente. La note est faite ici, dans la même
// transaction que la session: un appareil mémorisé sans session ouverte
// ferait rater la première alerte, et l'inverse en déclencherait une à
// chaque connexion.
func openSession(ctx context.Context, tx *sql.Tx, r *http.Request, customerID string, now time.Time) (token string, appareil string, nouveau bool, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", false, err
	}
	token = hex.EncodeToString(raw)
	empreinte, etiquette := empreinteAppareil(r, customerID)
	// Les sessions mortes ne servent plus qu'à grossir la table.
	if _, err := tx.ExecContext(ctx, `DELETE FROM customer_sessions WHERE expires_at<=?`, now.Format(time.RFC3339Nano)); err != nil {
		return "", "", false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO customer_sessions
		(token_hash,customer_id,created_at,expires_at,device_hash,device_label) VALUES(?,?,?,?,?,?)`,
		hashSessionToken(token), customerID, now.Format(time.RFC3339Nano),
		now.Add(sessionLifetime).Format(time.RFC3339Nano), empreinte, etiquette); err != nil {
		return "", "", false, err
	}
	nouveau, err = noterAppareil(ctx, tx, customerID, empreinte, etiquette, now)
	if err != nil {
		return "", "", false, err
	}
	return token, etiquette, nouveau, nil
}

func readAccount(ctx context.Context, db *database.DB, id string) (customerAccount, error) {
	var account customerAccount
	err := db.QueryRowContext(ctx, `SELECT id,email,first_name,last_name,phone,COALESCE(account_created_at,created_at)
		FROM customers WHERE id=?`, id).
		Scan(&account.ID, &account.Email, &account.FirstName, &account.LastName, &account.Phone, &account.CreatedAt)
	return account, err
}

func hashPassword(password string) (hash, salt string, err error) {
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", "", err
	}
	salt = hex.EncodeToString(raw)
	key, err := pbkdf2.Key(sha256.New, password, raw, pbkdf2Iterations, pbkdf2KeyLength)
	if err != nil {
		return "", "", err
	}
	return hex.EncodeToString(key), salt, nil
}

func verifyPassword(password, salt string, iterations int, expected string) (bool, string, error) {
	rawSalt, err := hex.DecodeString(salt)
	if err != nil {
		return false, "", err
	}
	if iterations <= 0 {
		iterations = pbkdf2Iterations
	}
	key, err := pbkdf2.Key(sha256.New, password, rawSalt, iterations, pbkdf2KeyLength)
	if err != nil {
		return false, "", err
	}
	computed := hex.EncodeToString(key)
	return subtle.ConstantTimeCompare([]byte(computed), []byte(expected)) == 1, computed, nil
}

func hashSessionToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func sessionToken(r *http.Request) string {
	header := r.Header.Get("Authorization")
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	if token == header {
		return ""
	}
	return token
}

func decodeAccountBody(w http.ResponseWriter, r *http.Request, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxAccountRequest)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid request")
		return false
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "invalid request")
		return false
	}
	return true
}

func normalizeEmail(raw string) (string, bool) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" || utf8.RuneCountInString(trimmed) > 254 {
		return "", false
	}
	address, err := mail.ParseAddress(trimmed)
	if err != nil {
		return "", false
	}
	return strings.ToLower(address.Address), true
}

func validPassword(password string) bool {
	length := utf8.RuneCountInString(password)
	return length >= passwordMin && length <= passwordMax
}

func trimTo(raw string, max int) string {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) <= max {
		return trimmed
	}
	return string([]rune(trimmed)[:max])
}

func clientAddress(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// loginWithFirebaseProvider ouvre une session ROSERA via un fournisseur Firebase.
//
// Firebase identifie la personne; c'est tout ce qu'il fait ici. La session qui
// suit est celle de la boutique, rangée dans `customer_sessions` comme les
// autres: une seule notion de session, un seul endroit pour la fermer, et les
// commandes restent rattachées à la fiche client.
//
// Les fournisseurs sont liés par leur sujet Firebase. Une adresse vérifiée
// peut retrouver une fiche existante; une adresse Facebook non vérifiée ne
// sert jamais à prendre possession d'un compte existant.
func loginWithFirebaseProvider(db *database.DB, w http.ResponseWriter, r *http.Request, provider string) {
	var input struct {
		IDToken        string `json:"idToken"`
		TurnstileToken string `json:"turnstileToken"`
	}
	if !decodeAccountBody(w, r, &input) {
		return
	}
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "account") {
		return
	}
	if strings.TrimSpace(input.IDToken) == "" {
		httpx.Error(w, http.StatusBadRequest, "a "+provider+" identity token is required")
		return
	}

	personne, err := verifierJeton(r.Context(), googleCerts, firebaseProjectID(), input.IDToken)
	if err != nil {
		log.Printf("verify %s token: %v", strings.ToLower(provider), err)
		httpx.Error(w, http.StatusUnauthorized, "this "+provider+" sign-in could not be verified")
		return
	}
	expectedProvider := map[string]string{"Google": "google.com", "Facebook": "facebook.com"}[provider]
	if expectedProvider == "" || personne.Provider != expectedProvider {
		httpx.Error(w, http.StatusUnauthorized, "this "+provider+" sign-in could not be verified")
		return
	}
	if personne.Email == "" {
		httpx.Error(w, http.StatusForbidden, "this "+provider+" account did not share an email address")
		return
	}
	emailVerified := personne.EmailVerified
	if provider == "Google" && !emailVerified {
		httpx.Error(w, http.StatusForbidden, "this Google account has no verified email address")
		return
	}

	firstName, lastName := couperNom(personne.Name)
	now := time.Now().UTC()
	horodatage := now.Format(time.RFC3339Nano)

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	defer tx.Rollback()

	var id, statut string
	err = tx.QueryRowContext(r.Context(),
		`SELECT c.id,c.status FROM customer_auth_identities i
		 JOIN customers c ON c.id=i.customer_id WHERE i.provider=? AND i.subject=?`,
		strings.ToLower(provider), personne.Subject).Scan(&id, &statut)
	identityFound := err == nil
	switch {
	case err == nil:
		if statut != statutActif {
			httpx.Error(w, http.StatusForbidden, "this account is suspended")
			return
		}
	case !emailVerified:
		err = tx.QueryRowContext(r.Context(),
			`SELECT id FROM customers WHERE email=? COLLATE NOCASE`, personne.Email).Scan(&id)
		if err == nil {
			httpx.Error(w, http.StatusConflict, "this email is already in Rosera records but Facebook has not verified it")
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			log.Printf("read customer for %s sign-in: %v", strings.ToLower(provider), err)
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
		fallthrough
	case errors.Is(err, sql.ErrNoRows):
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			log.Printf("read %s identity: %v", strings.ToLower(provider), err)
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
		// Une adresse non vérifiée ne sert qu'à créer une nouvelle fiche si
		// elle est libre; les connexions suivantes reposent sur le sujet Firebase.
		var existingID string
		emailErr := tx.QueryRowContext(r.Context(),
			`SELECT id FROM customers WHERE email=? COLLATE NOCASE`, personne.Email).Scan(&existingID)
		if emailErr == nil {
			if !emailVerified {
				httpx.Error(w, http.StatusConflict, "this email is already in Rosera records but Facebook has not verified it")
				return
			}
			id = existingID
			if err := tx.QueryRowContext(r.Context(), `SELECT status FROM customers WHERE id=?`, id).Scan(&statut); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not sign in")
				return
			}
			if statut != statutActif {
				httpx.Error(w, http.StatusForbidden, "this account is suspended")
				return
			}
			if _, err := tx.ExecContext(r.Context(),
				`UPDATE customers SET
					first_name=CASE WHEN first_name='' THEN ? ELSE first_name END,
					last_name=CASE WHEN last_name='' THEN ? ELSE last_name END,
					account_created_at=COALESCE(account_created_at,?)
				WHERE id=?`, firstName, lastName, horodatage, id); err != nil {
				log.Printf("update customer from %s: %v", strings.ToLower(provider), err)
				httpx.Error(w, http.StatusInternalServerError, "could not sign in")
				return
			}
		} else if errors.Is(emailErr, sql.ErrNoRows) {
			id, err = randomID()
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not sign in")
				return
			}
			if _, err := tx.ExecContext(r.Context(),
				`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json,created_at,account_created_at)
				VALUES(?,?,?,?,'','{}',?,?)`,
				id, personne.Email, firstName, lastName, horodatage, horodatage); err != nil {
				log.Printf("insert customer from %s: %v", strings.ToLower(provider), err)
				httpx.Error(w, http.StatusInternalServerError, "could not sign in")
				return
			}
			if emailVerified {
				mettreEnFileBienvenue(r.Context(), tx, id, personne.Email, firstName)
			}
		} else {
			log.Printf("read customer for %s sign-in: %v", strings.ToLower(provider), emailErr)
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
	default:
		log.Printf("read %s identity: %v", strings.ToLower(provider), err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}

	if !identityFound {
		if _, err := tx.ExecContext(r.Context(),
			`INSERT INTO customer_auth_identities(provider,subject,customer_id) VALUES(?,?,?)`,
			strings.ToLower(provider), personne.Subject, id); err != nil {
			log.Printf("save %s identity: %v", strings.ToLower(provider), err)
			httpx.Error(w, http.StatusConflict, "this identity is already linked to another account")
			return
		}
	}

	/*case err == nil:
		// Un compte suspendu l'est quel que soit le chemin de connexion.
		// Google vérifie une identité, il ne lève pas une sanction.
		if statut != statutActif {
			httpx.Error(w, http.StatusForbidden, "this account is suspended")
			return
		}
		// Fiche connue: on complète ce qui manque, sans écraser ce que la
		// cliente a saisi elle-même.
		if _, err := tx.ExecContext(r.Context(),
			`UPDATE customers SET
				first_name=CASE WHEN first_name='' THEN ? ELSE first_name END,
				last_name=CASE WHEN last_name='' THEN ? ELSE last_name END,
				account_created_at=COALESCE(account_created_at,?)
			WHERE id=?`, firstName, lastName, horodatage, id); err != nil {
			log.Printf("update customer from google: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
	case errors.Is(err, sql.ErrNoRows):
		id, err = randomID()
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
		// Aucun mot de passe n'est posé: ce compte s'ouvre par Google. La
		// colonne reste vide, et la connexion par mot de passe l'ignore.
		if _, err := tx.ExecContext(r.Context(),
			`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json,created_at,account_created_at)
			VALUES(?,?,?,?,'','{}',?,?)`,
			id, personne.Email, firstName, lastName, horodatage, horodatage); err != nil {
			log.Printf("insert customer from google: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not sign in")
			return
		}
		// Seulement ici: une fiche déjà connue qui se connecte par Google
		// n'est pas une inscription, et n'a pas à recevoir un message de
		// bienvenue à chaque fois.
		mettreEnFileBienvenue(r.Context(), tx, id, personne.Email, firstName)
	default:
		log.Printf("read customer for google sign-in: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}*/

	token, appareil, nouvelAppareil, err := openSession(r.Context(), tx, r, id, now)
	if err != nil {
		log.Printf("open customer session: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}
	if nouvelAppareil {
		var emailCompte, prenomCompte string
		if err := tx.QueryRowContext(r.Context(), `SELECT email,first_name FROM customers WHERE id=?`, id).
			Scan(&emailCompte, &prenomCompte); err == nil {
			mettreEnFileConnexionNouvelAppareil(r.Context(), tx, id, emailCompte, prenomCompte, appareil, now)
		}
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not sign in")
		return
	}

	account, err := readAccount(r.Context(), db, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the account")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"token":     token,
		"expiresAt": now.Add(sessionLifetime).Format(time.RFC3339),
		"customer":  account,
	})
}

// couperNom sépare « Awa Koné » en prénom et nom. Approximatif par nature —
// les noms ne suivent pas de règle universelle — mais préférable à un champ
// vide, et la cliente peut corriger depuis son espace.
func couperNom(complet string) (string, string) {
	champs := strings.Fields(complet)
	switch len(champs) {
	case 0:
		return "", ""
	case 1:
		return trimTo(champs[0], nameMax), ""
	default:
		return trimTo(champs[0], nameMax), trimTo(strings.Join(champs[1:], " "), nameMax)
	}
}

// firebaseProjectID est l'identifiant attendu dans le jeton. Vide, la
// connexion Google est refusée plutôt que vérifiée à moitié.
func firebaseProjectID() string {
	return strings.TrimSpace(os.Getenv("FIREBASE_PROJECT_ID"))
}

var googleCerts = newCertCache(googleCertsURL)
