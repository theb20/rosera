package authz

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/httpx"
)

// Identite rend l'adresse de l'administrateur connecté, en plus du verdict.
//
// Admin répond « est-ce un administrateur ? », ce qui suffit à protéger une
// route. Mais un journal d'audit et une note de suivi doivent dire *qui* a
// agi: « admin » en dur ne vaut rien le jour où deux personnes travaillent
// sur la même boutique.
func Identite(r *http.Request) (string, bool, error) {
	email, _, ok, err := adminRequest(r)
	return email, ok, err
}

func Admin(r *http.Request) (bool, error) {
	_, _, ok, err := adminRequest(r)
	return ok, err
}

// Les trois rôles. Ils sont volontairement peu nombreux: un rôle qui ne
// change rien au comportement du serveur est un mensonge d'interface.
const (
	RoleProprietaire = "proprietaire"
	RoleGestionnaire = "gestionnaire"
	RoleLecteur      = "lecteur"
)

// Session décrit l'administrateur derrière la requête.
type Session struct {
	Email string
	Role  string
}

// Compte rend l'identité complète, rôle compris.
func Compte(r *http.Request) (Session, bool, error) {
	email, role, ok, err := adminRequest(r)
	return Session{Email: email, Role: role}, ok, err
}

// PeutEcrire dit si ce rôle a le droit de modifier quoi que ce soit.
func (s Session) PeutEcrire() bool { return s.Role != RoleLecteur }

// PeutGererLesComptes dit si ce rôle a le droit de créer un compte ou de
// changer un rôle. Seul le propriétaire le peut: un gestionnaire qui pourrait
// se promouvoir rendrait la distinction décorative.
func (s Session) PeutGererLesComptes() bool { return s.Role == RoleProprietaire }

func adminRequest(r *http.Request) (email string, role string, ok bool, err error) {
	header := r.Header.Get("Authorization")
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	if token == "" || token == header {
		return "", "", false, nil
	}

	authURL := strings.TrimRight(os.Getenv("AUTH_URL"), "/")
	if authURL == "" {
		authURL = "http://localhost:8081"
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, authURL+"/v1/auth/me", nil)
	if err != nil {
		return "", "", false, fmt.Errorf("create auth request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", false, fmt.Errorf("contact auth service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", "", false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", "", false, fmt.Errorf("auth service returned status %d", resp.StatusCode)
	}
	// L'identité est un supplément: si le corps change ou ne se lit pas, le
	// verdict reste valable et l'appelant retombe sur un acteur générique.
	//
	// Le rôle, lui, suit la même règle de prudence: illisible, il retombe sur
	// `gestionnaire`. Pas `proprietaire`, qui donnerait les comptes à qui a
	// provoqué l'erreur; pas `lecteur` non plus, qui bloquerait le travail
	// courant sur un simple hoquet de décodage.
	var session struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(&session); err != nil {
		return "", RoleGestionnaire, true, nil
	}
	role = strings.TrimSpace(session.Role)
	switch role {
	case RoleProprietaire, RoleGestionnaire, RoleLecteur:
	default:
		role = RoleGestionnaire
	}
	return strings.TrimSpace(session.Email), role, true, nil
}

// Exiger applique les deux règles centrales d'accès au back-office, pour que
// chaque service les applique de la même façon au lieu d'en recopier une
// variante.
//
//  1. sans session valide, rien;
//  2. un `lecteur` ne peut qu'observer: toute méthode autre que GET ou HEAD
//     est refusée ici, avant d'atteindre le moindre handler.
//
// La règle 2 est posée au seul endroit traversé par toutes les routes. Une
// liste de routes « en écriture » tenue à la main se serait désynchronisée dès
// la première route ajoutée, et le rôle n'aurait plus rien protégé.
func Exiger(w http.ResponseWriter, r *http.Request) (Session, bool) {
	session, ok, err := Compte(r)
	if err != nil {
		log.Printf("admin authentication check: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return Session{}, false
	}
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "admin authentication required")
		return Session{}, false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !session.PeutEcrire() {
		httpx.Error(w, http.StatusForbidden, "accès en lecture seule")
		return session, false
	}
	return session, true
}
