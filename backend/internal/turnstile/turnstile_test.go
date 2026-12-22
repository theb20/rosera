package turnstile

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestVerifyPostsFormAndAcceptsValidToken(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("method = %s, want POST", r.Method)
		}
		if got := r.Header.Get("Content-Type"); got != "application/x-www-form-urlencoded" {
			t.Errorf("content type = %q", got)
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		form, err := url.ParseQuery(string(body))
		if err != nil {
			t.Fatal(err)
		}
		if form.Get("secret") != "test-secret" || form.Get("response") != "valid-token" ||
			form.Get("remoteip") != "203.0.113.8" {
			t.Errorf("unexpected verification form: %v", form)
		}
		_, _ = io.WriteString(w, `{"success":true,"action":"contact","hostname":"rosera-beauty.com"}`)
	}))
	defer server.Close()

	verifier := NewWithClient("test-secret", server.URL, server.Client(), "rosera-beauty.com")
	if err := verifier.Verify(context.Background(), "valid-token", "203.0.113.8", "contact"); err != nil {
		t.Fatalf("Verify() error = %v", err)
	}
}

func TestVerifyRejectsMissingAndInvalidTokens(t *testing.T) {
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if err := r.ParseForm(); err != nil {
			t.Fatal(err)
		}
		if r.Form.Get("secret") != "2x0000000000000000000000000000000AA" {
			t.Errorf("secret key = %q, want Cloudflare's always-invalid test key", r.Form.Get("secret"))
		}
		_, _ = io.WriteString(w, `{"success":false}`)
	}))
	defer server.Close()

	verifier := NewWithClient("2x0000000000000000000000000000000AA", server.URL, server.Client(), "rosera-beauty.com")
	if err := verifier.Verify(context.Background(), "", "", "contact"); err == nil {
		t.Fatal("empty token was accepted")
	}
	if requests != 0 {
		t.Fatalf("empty token made %d verification requests", requests)
	}
	if err := verifier.Verify(context.Background(), "invalid-token", "", "contact"); err == nil {
		t.Fatal("invalid token was accepted")
	}
	if requests != 1 {
		t.Fatalf("invalid token made %d verification requests, want 1", requests)
	}
}

func TestVerifyFailsClosedWithoutSecretOrOnInvalidResponse(t *testing.T) {
	if err := New("").Verify(context.Background(), "token", "", "contact"); err == nil ||
		!strings.Contains(err.Error(), "TURNSTILE_SECRET_KEY") {
		t.Fatalf("missing secret error = %v", err)
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `not-json`)
	}))
	defer server.Close()
	if err := NewWithClient("test-secret", server.URL, server.Client(), "rosera-beauty.com").Verify(context.Background(), "token", "", "contact"); err == nil {
		t.Fatal("malformed Cloudflare response was accepted")
	}
}

func TestVerifyRejectsUnexpectedActionAndHostname(t *testing.T) {
	tests := map[string]string{
		"wrong action":   `{"success":true,"action":"signup","hostname":"rosera-beauty.com"}`,
		"wrong hostname": `{"success":true,"action":"contact","hostname":"attacker.example"}`,
	}
	for name, payload := range tests {
		t.Run(name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, payload)
			}))
			defer server.Close()

			verifier := NewWithClient("test-secret", server.URL, server.Client(), "rosera-beauty.com")
			if err := verifier.Verify(context.Background(), "valid-token", "", "contact"); err == nil {
				t.Fatal("unexpected action or hostname was accepted")
			}
		})
	}
}

func TestVerifyFailsClosedWithoutExpectedHostnames(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"success":true,"action":"contact","hostname":"rosera-beauty.com"}`)
	}))
	defer server.Close()

	verifier := NewWithClient("test-secret", server.URL, server.Client())
	if err := verifier.Verify(context.Background(), "valid-token", "", "contact"); err == nil ||
		!strings.Contains(err.Error(), "TURNSTILE_HOSTNAMES") {
		t.Fatalf("missing hostname allowlist error = %v", err)
	}
}

func TestClientIPUsesForwardedIPOnlyFromPrivateProxy(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/", nil)
	request.RemoteAddr = "10.0.0.4:8080"
	request.Header.Set("X-Forwarded-For", "203.0.113.8, 10.0.0.1")
	if got := ClientIP(request); got != "203.0.113.8" {
		t.Fatalf("ClientIP() = %q", got)
	}

	request.RemoteAddr = "198.51.100.5:8080"
	if got := ClientIP(request); got != "198.51.100.5" {
		t.Fatalf("ClientIP() trusted a forwarded header from a public peer: %q", got)
	}
}

// Sans les error-codes de Cloudflare, une clé secrète erronée et un jeton
// périmé produisent le même journal : le diagnostic en production devient
// impossible. L'erreur doit donc les porter, assainis.
func TestVerifyExposesCloudflareErrorCodesInTheError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"success":false,"error-codes":["invalid-input-secret","<script>",`+
			`"timeout-or-duplicate"]}`)
	}))
	defer server.Close()

	verifier := NewWithClient("test-secret", server.URL, server.Client(), "rosera-beauty.com")
	err := verifier.Verify(context.Background(), "jeton", "", "account")
	if err == nil {
		t.Fatal("Verify() error = nil, want an error")
	}
	if !errors.Is(err, errInvalidToken) {
		t.Errorf("errors.Is(err, errInvalidToken) = false, err = %v", err)
	}
	for _, code := range []string{"invalid-input-secret", "timeout-or-duplicate"} {
		if !strings.Contains(err.Error(), code) {
			t.Errorf("l'erreur %q ne porte pas le code %q", err, code)
		}
	}
	if strings.Contains(err.Error(), "<script>") {
		t.Errorf("un code non assaini a été recopié dans l'erreur: %v", err)
	}
}

// Un hostname refusé est presque toujours une variable TURNSTILE_HOSTNAMES
// incomplète : l'erreur doit nommer ce qui était autorisé.
func TestVerifyNamesAllowedHostnamesWhenRejecting(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"success":true,"action":"account","hostname":"essai.exemple.test"}`)
	}))
	defer server.Close()

	verifier := NewWithClient("test-secret", server.URL, server.Client(),
		"rosera-beauty.com", "rosera-by-skignas.web.app")
	err := verifier.Verify(context.Background(), "jeton", "", "account")
	if err == nil {
		t.Fatal("Verify() error = nil, want an error")
	}
	for _, fragment := range []string{"essai.exemple.test", "rosera-beauty.com", "rosera-by-skignas.web.app"} {
		if !strings.Contains(err.Error(), fragment) {
			t.Errorf("l'erreur %q ne mentionne pas %q", err, fragment)
		}
	}
}
