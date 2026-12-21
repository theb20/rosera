package turnstile

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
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
	Verify(context.Context, string, string) error
}

type VerifierFunc func(context.Context, string, string) error

func (verify VerifierFunc) Verify(ctx context.Context, token, ip string) error {
	return verify(ctx, token, ip)
}

type Client struct {
	secret   string
	endpoint string
	http     *http.Client
}

func New(secret string) *Client {
	return &Client{
		secret:   strings.TrimSpace(secret),
		endpoint: verifyURL,
		http:     &http.Client{Timeout: 5 * time.Second},
	}
}

func NewWithClient(secret, endpoint string, client *http.Client) *Client {
	return &Client{secret: strings.TrimSpace(secret), endpoint: endpoint, http: client}
}

func (client *Client) Verify(ctx context.Context, token, ip string) error {
	if client.secret == "" {
		return errors.New("TURNSTILE_SECRET_KEY is not configured")
	}
	token = strings.TrimSpace(token)
	if token == "" {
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
		Success bool `json:"success"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 32<<10)).Decode(&result); err != nil {
		return errors.New("could not decode Turnstile verification response")
	}
	if !result.Success {
		return errInvalidToken
	}
	return nil
}

type verifierContextKey struct{}

func WithVerifier(next http.Handler, verifier Verifier) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := context.WithValue(r.Context(), verifierContextKey{}, verifier)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func Enforce(w http.ResponseWriter, r *http.Request, token, ip string) bool {
	verifier, ok := r.Context().Value(verifierContextKey{}).(Verifier)
	if !ok {
		verifier = New(os.Getenv("TURNSTILE_SECRET_KEY"))
	}
	if err := verifier.Verify(r.Context(), token, ip); err != nil {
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
