package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func TestAdminSessionPersistsHashedAndCanBeRevoked(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rosera.sqlite")
	db, err := database.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	limiter := &loginAttempts{failures: make(map[string]failureWindow)}
	login := loginHandler(db, "admin@example.test", "long-test-password", limiter)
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
	login := loginHandler(db, "admin@example.test", "password", &loginAttempts{failures: make(map[string]failureWindow)})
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
		strings.NewReader(`{"email":"admin@example.test","password":"password"}`)))
	if response.Code != http.StatusTooManyRequests {
		t.Fatalf("attempt after threshold status = %d, want %d", response.Code, http.StatusTooManyRequests)
	}
}
