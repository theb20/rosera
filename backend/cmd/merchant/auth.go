package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/password"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

const merchantSessionLifetime = 12 * time.Hour

type merchantIdentity struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	ExpiresAt time.Time `json:"expiresAt,omitempty"`
}

type loginLimiter struct {
	mu       sync.Mutex
	failures map[string]loginWindow
}

type loginWindow struct {
	count int
	start time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{failures: make(map[string]loginWindow)}
}

func (l *loginLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	window := l.failures[ip]
	if now.Sub(window.start) >= 15*time.Minute {
		delete(l.failures, ip)
		return true
	}
	return window.count < 8
}

func (l *loginLimiter) fail(ip string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	window := l.failures[ip]
	if now.Sub(window.start) >= 15*time.Minute {
		window = loginWindow{start: now}
	}
	window.count++
	l.failures[ip] = window
}

func (l *loginLimiter) clear(ip string) {
	l.mu.Lock()
	delete(l.failures, ip)
	l.mu.Unlock()
}

func (s *service) loginHandler(w http.ResponseWriter, r *http.Request) {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if ip == "" {
		ip = r.RemoteAddr
	}
	if !s.loginLimits.allow(ip, time.Now()) {
		w.Header().Set("Retry-After", "900")
		httpx.Error(w, http.StatusTooManyRequests, "trop de tentatives de connexion")
		return
	}
	var input struct {
		Email          string `json:"email"`
		Password       string `json:"password"`
		TurnstileToken string `json:"turnstileToken"`
	}
	if !decodeJSON(w, r, 16<<10, &input) {
		return
	}
	// Avant toute lecture en base: un jeton invalide ne doit rien apprendre
	// sur l'existence du compte.
	if !turnstile.Enforce(w, r, input.TurnstileToken, turnstile.ClientIP(r), "merchant-login") {
		return
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if email == "" || len(email) > 254 || input.Password == "" || len(input.Password) > password.MaxLength {
		s.loginLimits.fail(ip, time.Now())
		httpx.Error(w, http.StatusUnauthorized, "identifiants invalides")
		return
	}
	var identity merchantIdentity
	var hash, salt string
	var iterations int
	err := s.db.QueryRowContext(r.Context(), `SELECT id,email,name,password_hash,password_salt,password_iterations
		FROM merchant_accounts WHERE email=$1 AND status='active'`, email).
		Scan(&identity.ID, &identity.Email, &identity.Name, &hash, &salt, &iterations)
	if errors.Is(err, sql.ErrNoRows) {
		password.VerifyDummy(input.Password)
		s.loginLimits.fail(ip, time.Now())
		httpx.Error(w, http.StatusUnauthorized, "identifiants invalides")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier les identifiants")
		return
	}
	matches, _, err := password.Verify(input.Password, salt, iterations, hash)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier les identifiants")
		return
	}
	if !matches {
		s.loginLimits.fail(ip, time.Now())
		httpx.Error(w, http.StatusUnauthorized, "identifiants invalides")
		return
	}
	token, err := randomMerchantToken()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer la session")
		return
	}
	identity.ExpiresAt = time.Now().UTC().Add(merchantSessionLifetime)
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "service de connexion indisponible")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM merchant_sessions WHERE expires_at<=now()`); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer la session")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO merchant_sessions(token_hash,merchant_id,expires_at)
		VALUES($1,$2,$3)`, digestMerchantToken(token), identity.ID, identity.ExpiresAt); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer la session")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE merchant_accounts SET last_login_at=now() WHERE id=$1`, identity.ID); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer la session")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer la session")
		return
	}
	s.loginLimits.clear(ip)
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, map[string]any{"accessToken": token, "merchant": identity})
}

func (s *service) meHandler(w http.ResponseWriter, r *http.Request) {
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "session invalide ou expirée")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, identity)
}

func (s *service) logoutHandler(w http.ResponseWriter, r *http.Request) {
	token := bearerToken(r)
	if token != "" {
		if _, err := s.db.ExecContext(r.Context(), `DELETE FROM merchant_sessions WHERE token_hash=$1`,
			digestMerchantToken(token)); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de fermer la session")
			return
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"loggedOut": true})
}

func (s *service) merchantFromRequest(r *http.Request) (merchantIdentity, bool) {
	token := bearerToken(r)
	if token == "" {
		return merchantIdentity{}, false
	}
	var identity merchantIdentity
	err := s.db.QueryRowContext(r.Context(), `SELECT a.id,a.email,a.name,s.expires_at
		FROM merchant_sessions s JOIN merchant_accounts a ON a.id=s.merchant_id
		WHERE s.token_hash=$1 AND s.expires_at>now() AND a.status='active'`,
		digestMerchantToken(token)).
		Scan(&identity.ID, &identity.Email, &identity.Name, &identity.ExpiresAt)
	if err != nil {
		return merchantIdentity{}, false
	}
	return identity, true
}

func bearerToken(r *http.Request) string {
	header := r.Header.Get("Authorization")
	if !strings.HasPrefix(header, "Bearer ") {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
}

func digestMerchantToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func randomMerchantToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func decodeJSON(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		httpx.Error(w, http.StatusBadRequest, "corps JSON invalide")
		return false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "corps JSON invalide")
		return false
	}
	return true
}

func newID() string {
	return uuid.NewString()
}

func userAudit(ctx context.Context, tx *sql.Tx, actorType, actorID, action, resourceID string, details []byte) error {
	if len(details) == 0 {
		details = []byte("{}")
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO merchant_audit_events
		(id,actor_type,actor_id,action,resource_id,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
		newID(), actorType, actorID, action, resourceID, details)
	return err
}
