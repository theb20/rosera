package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/password"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

const (
	sessionLifetime = 8 * time.Hour
	loginWindow     = 15 * time.Minute
	maxLoginFailure = 5
)

type adminSession struct {
	Email string `json:"email"`
	Name  string `json:"name"`
	/*
	 * Le rôle et les sections autorisées accompagnent la session.
	 *
	 * Ils sont relus dans `admin_users` à chaque appel, et non figés à la
	 * connexion : retirer un accès doit prendre effet tout de suite, pas à
	 * l'expiration du jeton.
	 */
	Role        string    `json:"role"`
	Permissions []string  `json:"permissions"`
	ExpiresAt   time.Time `json:"expiresAt"`
}

type loginAttempts struct {
	mu       sync.Mutex
	failures map[string]failureWindow
}

type failureWindow struct {
	count       int
	windowStart time.Time
	blockedTill time.Time
}

func main() {
	port := env("AUTH_PORT", "8081")
	dataDir := env("DATA_DIR", "./data")
	db, err := database.Open(filepath.Join(dataDir, "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	// Un démarrage sans compte n'est pas une erreur fatale: sur un déploiement
	// neuf, le service doit tourner pour que la pile monte, et c'est seulement
	// ensuite qu'on crée le premier administrateur. Sans compte, /v1/auth/login
	// répond 401 de toute façon — l'avertissement est là pour qu'on ne cherche
	// pas longtemps pourquoi la connexion est refusée.
	var comptes int
	if err := db.QueryRow(`SELECT count(*) FROM admin_users WHERE status='active'`).Scan(&comptes); err != nil {
		// Jamais fatal: les sept services ouvrent le même fichier SQLite au
		// même instant au démarrage, et un verrou passager ici tuerait le
		// processus — donc, via le lanceur, tout le conteneur. Ce comptage
		// n'est qu'un avertissement de confort; l'authentification, elle,
		// relit la table à chaque connexion.
		log.Printf("impossible de compter les administrateurs: %v", err)
	} else if comptes == 0 {
		log.Print("ATTENTION: aucun administrateur actif en base, toute connexion sera refusée. " +
			"Créez un compte avec `adminuser -email <adresse>`.")
	}

	limiter := &loginAttempts{failures: make(map[string]failureWindow)}
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("auth"))
	mux.HandleFunc("/v1/auth/login", loginHandler(db, limiter))
	mux.HandleFunc("/v1/auth/me", sessionHandler(db))
	mux.HandleFunc("/v1/auth/logout", logoutHandler(db))

	log.Printf("auth service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func loginHandler(db *database.DB, limiter *loginAttempts) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		ip := clientIP(r)
		if !limiter.allow(ip, time.Now()) {
			w.Header().Set("Retry-After", strconv.Itoa(int(loginWindow.Seconds())))
			httpx.Error(w, http.StatusTooManyRequests, "too many failed login attempts")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input struct {
			Email          string `json:"email"`
			Password       string `json:"password"`
			TurnstileToken string `json:"turnstileToken"`
		}
		if err := decoder.Decode(&input); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		// Avant toute lecture en base: un jeton invalide ne doit rien apprendre
		// sur l'existence du compte.
		if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "admin-login") {
			return
		}
		email := strings.ToLower(strings.TrimSpace(input.Email))

		var (
			adminID    string
			adminName  string
			hash       string
			salt       string
			iterations int
		)
		err := db.QueryRowContext(r.Context(),
			`SELECT id,name,password_hash,password_salt,password_iterations FROM admin_users
				WHERE email=? COLLATE NOCASE AND status='active'`, email).
			Scan(&adminID, &adminName, &hash, &salt, &iterations)
		if errors.Is(err, sql.ErrNoRows) {
			// Même coût de calcul que pour une adresse connue: sans cela, la
			// durée de la réponse révélerait quelles adresses sont des comptes.
			password.VerifyDummy(input.Password)
			limiter.fail(ip, time.Now())
			httpx.Error(w, http.StatusUnauthorized, "invalid credentials")
			return
		}
		if err != nil {
			log.Printf("read admin user: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not verify credentials")
			return
		}

		matches, _, err := password.Verify(input.Password, salt, iterations, hash)
		if err != nil {
			log.Printf("verify admin password: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not verify credentials")
			return
		}
		if !matches {
			limiter.fail(ip, time.Now())
			httpx.Error(w, http.StatusUnauthorized, "invalid credentials")
			return
		}
		limiter.clear(ip)
		if adminName == "" {
			adminName = email
		}

		token, err := randomToken()
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not create session")
			return
		}
		now := time.Now().UTC()
		expires := now.Add(sessionLifetime)
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not start session transaction")
			return
		}
		defer tx.Rollback()
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM admin_sessions WHERE expires_at<=?`,
			now.Format(time.RFC3339)); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not clean expired sessions")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `INSERT INTO admin_sessions
			(token_hash,email,name,created_at,expires_at) VALUES(?,?,?,?,?)`,
			hashToken(token), email, adminName,
			now.Format(time.RFC3339), expires.Format(time.RFC3339)); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not persist session")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE admin_users SET last_login_at=? WHERE id=?`,
			now.Format(time.RFC3339), adminID); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not record login")
			return
		}
		if err := auditAdminSession(r.Context(), tx, email, "admin-login", hashToken(token), now); err != nil {
			log.Printf("audit admin login: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not record login activity")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not persist session")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"accessToken": token, "expiresIn": int(sessionLifetime.Seconds())})
	}
}

func sessionHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		token := bearerToken(r)
		if token == "" {
			httpx.Error(w, http.StatusUnauthorized, "invalid or expired session")
			return
		}
		var session adminSession
		var expiresAt, permissionsJSON string
		// Une session dont le compte a été supprimé ou suspendu ne vaut plus
		// rien : la jointure la fait disparaître plutôt que de la laisser
		// survivre jusqu'à son expiration.
		err := db.QueryRowContext(r.Context(), `SELECT s.email,s.name,u.role,u.permissions_json,s.expires_at
			FROM admin_sessions s JOIN admin_users u ON u.email=s.email COLLATE NOCASE
			WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'`,
			hashToken(token), time.Now().UTC().Format(time.RFC3339)).
			Scan(&session.Email, &session.Name, &session.Role, &permissionsJSON, &expiresAt)
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusUnauthorized, "invalid or expired session")
			return
		}
		if err != nil {
			log.Printf("read admin session: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not validate session")
			return
		}
		if err := json.Unmarshal([]byte(permissionsJSON), &session.Permissions); err != nil {
			log.Printf("decode admin section permissions: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not validate session")
			return
		}
		session.ExpiresAt, err = time.Parse(time.RFC3339, expiresAt)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored session is invalid")
			return
		}
		httpx.JSON(w, http.StatusOK, session)
	}
}

func logoutHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if token := bearerToken(r); token != "" {
			tx, err := db.BeginTx(r.Context(), nil)
			if err != nil {
				httpx.Error(w, http.StatusServiceUnavailable, "could not end session")
				return
			}
			defer tx.Rollback()
			tokenDigest := hashToken(token)
			var email string
			err = tx.QueryRowContext(r.Context(), `SELECT email FROM admin_sessions WHERE token_hash=?`, tokenDigest).Scan(&email)
			if errors.Is(err, sql.ErrNoRows) {
				httpx.JSON(w, http.StatusOK, map[string]any{"loggedOut": true})
				return
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read session")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `DELETE FROM admin_sessions WHERE token_hash=?`, tokenDigest); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not end session")
				return
			}
			if err := auditAdminSession(r.Context(), tx, email, "admin-logout", tokenDigest, time.Now().UTC()); err != nil {
				log.Printf("audit admin logout: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not record logout activity")
				return
			}
			if err := tx.Commit(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not end session")
				return
			}
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"loggedOut": true})
	}
}

func auditAdminSession(ctx context.Context, tx *sql.Tx, email, action, sessionHash string, occurredAt time.Time) error {
	id, err := randomToken()
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO audit_events
		(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES(?,?,?,'admin-session',?,'{}',?)`,
		id, email, action, sessionHash, occurredAt.UTC().Format(time.RFC3339Nano))
	return err
}

func (l *loginAttempts) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	attempt, exists := l.failures[ip]
	if !exists {
		return true
	}
	if !attempt.blockedTill.IsZero() && now.Before(attempt.blockedTill) {
		return false
	}
	if now.Sub(attempt.windowStart) >= loginWindow || (!attempt.blockedTill.IsZero() && !now.Before(attempt.blockedTill)) {
		delete(l.failures, ip)
	}
	return true
}

func (l *loginAttempts) fail(ip string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	attempt := l.failures[ip]
	if attempt.windowStart.IsZero() || now.Sub(attempt.windowStart) >= loginWindow {
		attempt = failureWindow{windowStart: now}
	}
	attempt.count++
	if attempt.count >= maxLoginFailure {
		attempt.blockedTill = now.Add(loginWindow)
	}
	l.failures[ip] = attempt
}

func (l *loginAttempts) clear(ip string) {
	l.mu.Lock()
	delete(l.failures, ip)
	l.mu.Unlock()
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func bearerToken(r *http.Request) string {
	header := r.Header.Get("Authorization")
	if !strings.HasPrefix(header, "Bearer ") {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
}

func randomToken() (string, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw[:]), nil
}

func hashToken(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
