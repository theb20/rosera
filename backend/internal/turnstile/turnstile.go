package turnstile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/httpx"
)

const (
	verifyURL       = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
	rejectionReason = "Vérification anti-bot échouée"
)

var errInvalidToken = errors.New("Cloudflare rejected the Turnstile token")

type Verifier interface {
	Verify(context.Context, string, string, string) error
}

type VerifierFunc func(context.Context, string, string, string) error

func (verify VerifierFunc) Verify(ctx context.Context, token, ip, action string) error {
	return verify(ctx, token, ip, action)
}

type Client struct {
	secret            string
	endpoint          string
	http              *http.Client
	expectedHostnames map[string]struct{}
}

func New(secret string) *Client {
	return NewWithClient(secret, verifyURL, &http.Client{Timeout: 5 * time.Second},
		strings.Split(os.Getenv("TURNSTILE_HOSTNAMES"), ",")...)
}

func NewWithClient(secret, endpoint string, client *http.Client, hostnames ...string) *Client {
	expectedHostnames := make(map[string]struct{}, len(hostnames))
	for _, hostname := range hostnames {
		if normalized := normalizeHostname(hostname); normalized != "" {
			expectedHostnames[normalized] = struct{}{}
		}
	}
	return &Client{
		secret:            strings.TrimSpace(secret),
		endpoint:          endpoint,
		http:              client,
		expectedHostnames: expectedHostnames,
	}
}

func (client *Client) Verify(ctx context.Context, token, ip, expectedAction string) error {
	if client.secret == "" {
		return errors.New("TURNSTILE_SECRET_KEY is not configured")
	}
	if len(client.expectedHostnames) == 0 {
		return errors.New("TURNSTILE_HOSTNAMES is not configured")
	}
	if !validAction(expectedAction) {
		return errors.New("expected Turnstile action is invalid")
	}
	token = strings.TrimSpace(token)
	if token == "" || len(token) > 2048 {
		return errInvalidToken
	}

	form := url.Values{
		"secret":   {client.secret},
		"response": {token},
	}
	if parsed := net.ParseIP(strings.TrimSpace(ip)); parsed != nil {
		form.Set("remoteip", parsed.String())
	}

	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, client.endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return errors.New("could not create Turnstile verification request")
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	response, err := client.http.Do(request)
	if err != nil {
		return errors.New("Turnstile verification request failed")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return errors.New("Turnstile verification returned an unexpected status")
	}

	var result struct {
		Success    bool     `json:"success"`
		Action     string   `json:"action"`
		Hostname   string   `json:"hostname"`
		ErrorCodes []string `json:"error-codes"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 32<<10)).Decode(&result); err != nil {
		return errors.New("could not decode Turnstile verification response")
	}
	if !result.Success {
		// Les error-codes de Cloudflare distinguent une mauvaise clé secrete
		// d'un jeton perime ; sans eux, une erreur de configuration est
		// indiscernable d'un refus legitime.
		if codes := codesLisibles(result.ErrorCodes); codes != "" {
			return fmt.Errorf("%w (%s)", errInvalidToken, codes)
		}
		return errInvalidToken
	}
	if result.Action != expectedAction {
		return fmt.Errorf("Cloudflare returned an unexpected Turnstile action (attendu %q, recu %q)",
			expectedAction, troncature(result.Action))
	}
	if _, ok := client.expectedHostnames[normalizeHostname(result.Hostname)]; !ok {
		return fmt.Errorf("Cloudflare returned an unexpected Turnstile hostname (recu %q, autorises %s)",
			troncature(result.Hostname), strings.Join(client.hostnamesTries(), ","))
	}
	return nil
}

// codesLisibles assainit les error-codes avant journalisation : ils viennent
// d'un tiers, et un journal n'est pas l'endroit ou recopier une chaine libre.
func codesLisibles(codes []string) string {
	retenus := make([]string, 0, len(codes))
	for _, code := range codes {
		if code = troncature(code); code != "" && validAction(strings.ReplaceAll(code, "-", "_")) {
			retenus = append(retenus, code)
		}
		if len(retenus) == 4 {
			break
		}
	}
	return strings.Join(retenus, ",")
}

func troncature(valeur string) string {
	valeur = strings.TrimSpace(valeur)
	if len(valeur) > 64 {
		return valeur[:64]
	}
	return valeur
}

func (client *Client) hostnamesTries() []string {
	tries := make([]string, 0, len(client.expectedHostnames))
	for hostname := range client.expectedHostnames {
		tries = append(tries, hostname)
	}
	sort.Strings(tries)
	return tries
}

func validAction(action string) bool {
	if len(action) == 0 || len(action) > 32 {
		return false
	}
	for _, character := range action {
		if (character < 'a' || character > 'z') &&
			(character < 'A' || character > 'Z') &&
			(character < '0' || character > '9') &&
			character != '_' && character != '-' {
			return false
		}
	}
	return true
}

func normalizeHostname(hostname string) string {
	hostname = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(hostname)), ".")
	if hostname == "" || strings.ContainsAny(hostname, "/:@ \t\r\n") || strings.Contains(hostname, "*") {
		return ""
	}
	return hostname
}

type verifierContextKey struct{}

func WithVerifier(next http.Handler, verifier Verifier) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := context.WithValue(r.Context(), verifierContextKey{}, verifier)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func Enforce(w http.ResponseWriter, r *http.Request, token, ip, expectedAction string) bool {
	verifier, ok := r.Context().Value(verifierContextKey{}).(Verifier)
	if !ok {
		verifier = New(os.Getenv("TURNSTILE_SECRET_KEY"))
	}
	if err := verifier.Verify(r.Context(), token, ip, expectedAction); err != nil {
		log.Printf("Turnstile verification failed: %v", err)
		httpx.Error(w, http.StatusForbidden, rejectionReason)
		return false
	}
	return true
}

func ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	remote := net.ParseIP(host)
	if remote == nil {
		return ""
	}
	if remote.IsLoopback() || remote.IsPrivate() {
		forwarded := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0])
		if ip := net.ParseIP(forwarded); ip != nil {
			return ip.String()
		}
	}
	return remote.String()
}
