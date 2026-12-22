package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/password"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// creerAdmin insère un compte de test haché comme en production. Les tests ne
// court-circuitent pas le hachage: c'est précisément ce qu'on veut vérifier.

// loginPourTest monte le handler derrière un vérificateur Turnstile permissif :
// ces tests valident la logique d'authentification, pas l'appel à Cloudflare.
func loginPourTest(db *database.DB, limiter *loginAttempts) http.Handler {
	return turnstile.WithVerifier(loginHandler(db, limiter),
		turnstile.VerifierFunc(func(context.Context, string, string, string) error { return nil }))
}

func creerAdmin(t *testing.T, db *database.DB, email, nom, motDePasse string) {
	t.Helper()
	hash, sel, err := password.Hash(motDePasse)
	if err != nil {
		t.Fatal(err)
	}
	maintenant := time.Now().UTC().Format(time.RFC3339)
	if _, err := db.Exec(`INSERT INTO admin_users
		(id,email,name,password_hash,password_salt,password_iterations,status,created_at,updated_at)
		VALUES(?,?,?,?,?,?,'active',?,?)`,
		uuid.NewString(), email, nom, hash, sel, password.Iterations, maintenant, maintenant); err != nil {
		t.Fatal(err)
	}
}

func TestAdminSessionPersistsHashedAndCanBeRevoked(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rosera.sqlite")
	db, err := database.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	creerAdmin(t, db, "admin@example.test", "Administratrice", "long-test-password")
	limiter := &loginAttempts{failures: make(map[string]failureWindow)}
	login := loginPourTest(db, limiter)
	response := httptest.NewRecorder()
	login.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
		strings.NewReader(`{"email":" ADMIN@example.test ","password":"long-test-password"}`)))
	if response.Code != http.StatusOK {
		t.Fatalf("login status = %d, response %s", response.Code, response.Body.String())
	}
	var credentials struct {
		AccessToken string `json:"accessToken"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &credentials); err != nil {
		t.Fatal(err)
	}
	if credentials.AccessToken == "" {
		t.Fatal("login did not return a bearer token")
	}
	var storedHash string
	if err := db.QueryRow(`SELECT token_hash FROM admin_sessions`).Scan(&storedHash); err != nil {
		t.Fatal(err)
	}
	if storedHash == credentials.AccessToken || storedHash != hashToken(credentials.AccessToken) {
		t.Fatal("raw bearer token was stored instead of its hash")
	}
	var loginEvents int
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='admin-login' AND actor='admin@example.test'`).Scan(&loginEvents); err != nil {
		t.Fatal(err)
	}
	if loginEvents != 1 {
		t.Fatalf("successful login should create one audit event, got %d", loginEvents)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := database.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	request := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	request.Header.Set("Authorization", "Bearer "+credentials.AccessToken)
	me := httptest.NewRecorder()
	sessionHandler(reopened).ServeHTTP(me, request)
	if me.Code != http.StatusOK || !strings.Contains(me.Body.String(), "admin@example.test") {
		t.Fatalf("persisted session was not validated: status=%d body=%s", me.Code, me.Body.String())
	}

	logoutRequest := httptest.NewRequest(http.MethodPost, "/v1/auth/logout", nil)
	logoutRequest.Header.Set("Authorization", "Bearer "+credentials.AccessToken)
	logout := httptest.NewRecorder()
	logoutHandler(reopened).ServeHTTP(logout, logoutRequest)
	if logout.Code != http.StatusOK {
		t.Fatalf("logout status = %d, response %s", logout.Code, logout.Body.String())
	}
	var logoutEvents int
	if err := reopened.QueryRow(`SELECT count(*) FROM audit_events WHERE action='admin-logout' AND actor='admin@example.test'`).Scan(&logoutEvents); err != nil {
		t.Fatal(err)
	}
	if logoutEvents != 1 {
		t.Fatalf("logout should create one audit event, got %d", logoutEvents)
	}
	revoked := httptest.NewRecorder()
	sessionHandler(reopened).ServeHTTP(revoked, request)
	if revoked.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session status = %d, want %d", revoked.Code, http.StatusUnauthorized)
	}
}

func TestLoginRateLimitAppliesPerRemoteAddress(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	creerAdmin(t, db, "admin@example.test", "Administratrice", "long-test-password")
	login := loginPourTest(db, &loginAttempts{failures: make(map[string]failureWindow)})
	for attempt := 0; attempt < maxLoginFailure; attempt++ {
		response := httptest.NewRecorder()
		login.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
			strings.NewReader(`{"email":"admin@example.test","password":"wrong"}`)))
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("failed attempt %d status = %d, want unauthorized", attempt+1, response.Code)
		}
	}
	response := httptest.NewRecorder()
	login.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
		strings.NewReader(`{"email":"admin@example.test","password":"long-test-password"}`)))
	if response.Code != http.StatusTooManyRequests {
		t.Fatalf("attempt after threshold status = %d, want %d", response.Code, http.StatusTooManyRequests)
	}
}

// TestAucunCompteParDefaut verrouille la régression qui a motivé ce changement:
// `admin@rosera.local` / `change-me` étaient les valeurs de repli du service.
// Une base sans administrateur ne doit ouvrir aucune session.
func TestAucunCompteParDefaut(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, identifiants := range []string{
		`{"email":"admin@rosera.local","password":"change-me"}`,
		`{"email":"admin@rosera.local","password":""}`,
		`{"email":"","password":""}`,
	} {
		login := loginPourTest(db, &loginAttempts{failures: make(map[string]failureWindow)})
		response := httptest.NewRecorder()
		login.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
			strings.NewReader(identifiants)))
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("%s: status = %d, want %d (body %s)",
				identifiants, response.Code, http.StatusUnauthorized, response.Body.String())
		}
	}
	var sessions int
	if err := db.QueryRow(`SELECT count(*) FROM admin_sessions`).Scan(&sessions); err != nil {
		t.Fatal(err)
	}
	if sessions != 0 {
		t.Fatalf("aucune session ne devait être créée, %d trouvée(s)", sessions)
	}
}

// TestCompteSuspenduNePeutPlusSeConnecter: suspendre un compte doit suffire à
// couper l'accès, sans avoir à supprimer la ligne ni à changer le mot de passe.
func TestCompteSuspenduNePeutPlusSeConnecter(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	creerAdmin(t, db, "ancien@example.test", "Ancien", "long-test-password")
	if _, err := db.Exec(`UPDATE admin_users SET status='suspended' WHERE email='ancien@example.test'`); err != nil {
		t.Fatal(err)
	}

	login := loginPourTest(db, &loginAttempts{failures: make(map[string]failureWindow)})
	response := httptest.NewRecorder()
	login.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
		strings.NewReader(`{"email":"ancien@example.test","password":"long-test-password"}`)))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want %d", response.Code, http.StatusUnauthorized)
	}
}

// TestMotDePasseJamaisStockeEnClair: l'empreinte en base ne doit ressembler ni
// au mot de passe, ni à un simple SHA-256 de celui-ci.
func TestMotDePasseJamaisStockeEnClair(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const motDePasse = "long-test-password"
	creerAdmin(t, db, "admin@example.test", "Administratrice", motDePasse)

	var hash, sel string
	var iterations int
	if err := db.QueryRow(`SELECT password_hash,password_salt,password_iterations FROM admin_users`).
		Scan(&hash, &sel, &iterations); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(hash, motDePasse) || hash == hashToken(motDePasse) {
		t.Fatal("le mot de passe est stocké en clair ou simplement haché sans sel")
	}
	if iterations != password.Iterations {
		t.Fatalf("iterations = %d, want %d", iterations, password.Iterations)
	}
	ok, _, err := password.Verify(motDePasse, sel, iterations, hash)
	if err != nil || !ok {
		t.Fatalf("l'empreinte stockée ne valide pas le mot de passe: ok=%v err=%v", ok, err)
	}
	// Deux comptes avec le même mot de passe doivent produire deux empreintes
	// différentes: c'est tout l'intérêt du sel par compte.
	creerAdmin(t, db, "autre@example.test", "Autre", motDePasse)
	var second string
	if err := db.QueryRow(`SELECT password_hash FROM admin_users WHERE email='autre@example.test'`).
		Scan(&second); err != nil {
		t.Fatal(err)
	}
	if second == hash {
		t.Fatal("deux comptes au même mot de passe partagent la même empreinte: le sel n'est pas par compte")
	}
}

// Le rôle doit voyager avec la session: c'est lui que les autres services
// interrogent pour savoir qui a le droit d'écrire.
func TestLaSessionPorteLeRoleEtSuitLaSuspension(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	creerAdmin(t, db, "lectrice@example.test", "Lectrice", "long-test-password")
	if _, err := db.Exec(`UPDATE admin_users SET role='lecteur',permissions_json='["integrations"]'
		WHERE email='lectrice@example.test'`); err != nil {
		t.Fatal(err)
	}

	limiter := &loginAttempts{failures: make(map[string]failureWindow)}
	response := httptest.NewRecorder()
	loginPourTest(db, limiter).ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
		strings.NewReader(`{"email":"lectrice@example.test","password":"long-test-password"}`)))
	if response.Code != http.StatusOK {
		t.Fatalf("login status = %d, %s", response.Code, response.Body.String())
	}
	var credentials struct {
		AccessToken string `json:"accessToken"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &credentials); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	request.Header.Set("Authorization", "Bearer "+credentials.AccessToken)
	me := httptest.NewRecorder()
	sessionHandler(db).ServeHTTP(me, request)
	var session struct {
		Role        string   `json:"role"`
		Permissions []string `json:"permissions"`
	}
	if err := json.Unmarshal(me.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	if session.Role != "lecteur" {
		t.Errorf("rôle rendu = %q, attendu lecteur", session.Role)
	}
	if len(session.Permissions) != 1 || session.Permissions[0] != "integrations" {
		t.Errorf("sections rendues = %v, attendu [integrations]", session.Permissions)
	}

	// Suspendre doit couper l'accès tout de suite, sans attendre l'expiration
	// du jeton: sinon retirer un accès ne veut rien dire.
	if _, err := db.Exec(`UPDATE admin_users SET status='suspended' WHERE email='lectrice@example.test'`); err != nil {
		t.Fatal(err)
	}
	apres := httptest.NewRecorder()
	sessionHandler(db).ServeHTTP(apres, request)
	if apres.Code != http.StatusUnauthorized {
		t.Errorf("session d’un compte suspendu = %d, attendu 401", apres.Code)
	}
}

func TestLoginRefuseUnJetonTurnstileInvalide(t *testing.T) {
	path := filepath.Join(t.TempDir(), "auth.db")
	db, err := database.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	creerAdmin(t, db, "admin@example.test", "Administratrice", "long-test-password")

	var action string
	handler := turnstile.WithVerifier(
		loginHandler(db, &loginAttempts{failures: make(map[string]failureWindow)}),
		turnstile.VerifierFunc(func(_ context.Context, _, _, expectedAction string) error {
			action = expectedAction
			return errors.New("jeton refusé")
		}))

	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/v1/auth/login",
		strings.NewReader(`{"email":"admin@example.test","password":"long-test-password","turnstileToken":"mauvais"}`)))

	if response.Code != http.StatusForbidden {
		t.Fatalf("statut = %d, attendu %d ; corps %s",
			response.Code, http.StatusForbidden, response.Body.String())
	}
	if action != "admin-login" {
		t.Fatalf("action transmise = %q, attendu %q", action, "admin-login")
	}
}
