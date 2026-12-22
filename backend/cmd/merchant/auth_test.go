package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/theb20/rosera/backend/internal/turnstile"
)

// Le verrou Turnstile s'exécute avant toute requête SQL : un service sans base
// suffit donc à prouver qu'un jeton refusé n'atteint jamais les identifiants.
func serviceSansBase() *service {
	return &service{loginLimits: &loginLimiter{failures: make(map[string]loginWindow)}}
}

func posterLogin(t *testing.T, handler http.Handler, corps string) *httptest.ResponseRecorder {
	t.Helper()
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/v1/merchant/auth/login", strings.NewReader(corps))
	request.RemoteAddr = "192.0.2.10:4242"
	handler.ServeHTTP(response, request)
	return response
}

func TestLoginRefuseUnJetonTurnstileInvalide(t *testing.T) {
	s := serviceSansBase()
	handler := turnstile.WithVerifier(http.HandlerFunc(s.loginHandler),
		turnstile.VerifierFunc(func(context.Context, string, string, string) error {
			return errors.New("jeton refusé")
		}))

	response := posterLogin(t, handler,
		`{"email":"marchand@example.test","password":"long-test-password","turnstileToken":"mauvais"}`)

	if response.Code != http.StatusForbidden {
		t.Fatalf("statut = %d, attendu %d ; corps %s",
			response.Code, http.StatusForbidden, response.Body.String())
	}
}

func TestLoginTransmetLActionAttendueACloudflare(t *testing.T) {
	var (
		mu     sync.Mutex
		action string
		jeton  string
	)
	s := serviceSansBase()
	handler := turnstile.WithVerifier(http.HandlerFunc(s.loginHandler),
		turnstile.VerifierFunc(func(_ context.Context, token, _, expectedAction string) error {
			mu.Lock()
			defer mu.Unlock()
			jeton, action = token, expectedAction
			return errors.New("on s'arrête ici : la base n'existe pas dans ce test")
		}))

	posterLogin(t, handler,
		`{"email":"marchand@example.test","password":"long-test-password","turnstileToken":"jeton-du-client"}`)

	mu.Lock()
	defer mu.Unlock()
	if action != "merchant-login" {
		t.Fatalf("action transmise = %q, attendu %q", action, "merchant-login")
	}
	if jeton != "jeton-du-client" {
		t.Fatalf("jeton transmis = %q, attendu %q", jeton, "jeton-du-client")
	}
}
