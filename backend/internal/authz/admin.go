package authz

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// Identite rend l'adresse de l'administrateur connecté, en plus du verdict.
//
// Admin répond « est-ce un administrateur ? », ce qui suffit à protéger une
// route. Mais un journal d'audit et une note de suivi doivent dire *qui* a
// agi: « admin » en dur ne vaut rien le jour où deux personnes travaillent
// sur la même boutique.
func Identite(r *http.Request) (string, bool, error) {
	return adminRequest(r)
}

func Admin(r *http.Request) (bool, error) {
	_, ok, err := adminRequest(r)
	return ok, err
}

func adminRequest(r *http.Request) (string, bool, error) {
	header := r.Header.Get("Authorization")
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	if token == "" || token == header {
		return "", false, nil
	}

	authURL := strings.TrimRight(os.Getenv("AUTH_URL"), "/")
	if authURL == "" {
		authURL = "http://localhost:8081"
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, authURL+"/v1/auth/me", nil)
	if err != nil {
		return "", false, fmt.Errorf("create auth request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", false, fmt.Errorf("contact auth service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", false, fmt.Errorf("auth service returned status %d", resp.StatusCode)
	}
	// L'identité est un supplément: si le corps change ou ne se lit pas, le
	// verdict reste valable et l'appelant retombe sur un acteur générique.
	var session struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(&session); err != nil {
		return "", true, nil
	}
	return strings.TrimSpace(session.Email), true, nil
}
