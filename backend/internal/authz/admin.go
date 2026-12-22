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
	email, _, _, ok, err := adminRequest(r)
	return email, ok, err
}

func Admin(r *http.Request) (bool, error) {
	email, role, permissions, ok, err := adminRequest(r)
	if !ok || err != nil {
		return ok, err
	}
	session := Session{Email: email, Role: role, Permissions: permissions}
	if sections := sectionsPourRequete(r); len(sections) > 0 && !session.PeutAccederAUneSection(sections...) {
		return false, nil
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !session.PeutEcrire() {
		return false, nil
	}
	return true, nil
}

// Les trois rôles. Les accès par section s'ajoutent à ces capacités générales.
const (
	RoleProprietaire = "proprietaire"
	RoleGestionnaire = "gestionnaire"
	RoleLecteur      = "lecteur"
)

// Session décrit l'administrateur derrière la requête.
type Session struct {
	Email       string
	Role        string
	Permissions []string
}

// Compte rend l'identité complète, rôle compris.
func Compte(r *http.Request) (Session, bool, error) {
	email, role, permissions, ok, err := adminRequest(r)
	return Session{Email: email, Role: role, Permissions: permissions}, ok, err
}

// PeutEcrire dit si ce rôle a le droit de modifier quoi que ce soit.
func (s Session) PeutEcrire() bool { return s.Role != RoleLecteur }

// PeutGererLesComptes dit si ce rôle a le droit de créer un compte ou de
// changer un rôle. Seul le propriétaire le peut: un gestionnaire qui pourrait
// se promouvoir rendrait la distinction décorative.
func (s Session) PeutGererLesComptes() bool { return s.Role == RoleProprietaire }

func (s Session) PeutAccederAUneSection(sections ...string) bool {
	// Une liste nulle garde les autorisations historiques; une liste vide, elle,
	// signifie qu'aucune section n'est accordée.
	if s.Role == RoleProprietaire || s.Permissions == nil {
		return true
	}
	for _, section := range sections {
		for _, permission := range s.Permissions {
			if permission == section {
				return true
			}
		}
	}
	return false
}

var sectionsAdmin = []string{
	"dashboard", "statistiques", "commandes", "clients", "service-client", "retours",
	"fidelite", "promotions", "marketing", "produits", "marques", "categories",
	"collections", "stock", "portefeuille", "avis", "fournisseurs", "livraison",
	"paiements", "contenu", "comptabilite", "registre-financier", "seo",
	"personnalisation", "paniers-abandonnes", "notifications", "sms", "emails", "rapports",
	"integrations", "reglages", "utilisateurs", "journal", "marchands",
}

func SectionsAdmin() []string {
	return append([]string(nil), sectionsAdmin...)
}

func SectionsAdminValides(sections []string) bool {
	known := make(map[string]struct{}, len(sectionsAdmin))
	for _, section := range sectionsAdmin {
		known[section] = struct{}{}
	}
	seen := make(map[string]struct{}, len(sections))
	for _, section := range sections {
		if _, ok := known[section]; !ok {
			return false
		}
		if _, duplicate := seen[section]; duplicate {
			return false
		}
		seen[section] = struct{}{}
	}
	return true
}

func adminRequest(r *http.Request) (email string, role string, permissions []string, ok bool, err error) {
	header := r.Header.Get("Authorization")
	token := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
	if token == "" || token == header {
		return "", "", nil, false, nil
	}

	authURL := strings.TrimRight(os.Getenv("AUTH_URL"), "/")
	if authURL == "" {
		authURL = "http://localhost:8081"
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, authURL+"/v1/auth/me", nil)
	if err != nil {
		return "", "", nil, false, fmt.Errorf("create auth request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", nil, false, fmt.Errorf("contact auth service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", "", nil, false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", "", nil, false, fmt.Errorf("auth service returned status %d", resp.StatusCode)
	}
	// Le contenu d'une session détermine les autorisations: une réponse illisible
	// doit donc échouer fermée au lieu d'accorder un accès par défaut.
	var session struct {
		Email       string   `json:"email"`
		Role        string   `json:"role"`
		Permissions []string `json:"permissions"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(&session); err != nil {
		return "", "", nil, false, fmt.Errorf("decode auth session: %w", err)
	}
	role = strings.TrimSpace(session.Role)
	switch role {
	case RoleProprietaire, RoleGestionnaire, RoleLecteur:
	default:
		role = RoleGestionnaire
	}
	return strings.TrimSpace(session.Email), role, session.Permissions, true, nil
}

// Exiger applique les règles centrales d'accès au back-office, pour que
// chaque service les applique de la même façon au lieu d'en recopier une
// variante.
//
//  1. sans session valide, rien;
//  2. seules les sections attribuées sont accessibles;
//  3. un `lecteur` ne peut qu'observer: toute méthode autre que GET ou HEAD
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
	if sections := sectionsPourRequete(r); len(sections) > 0 && !session.PeutAccederAUneSection(sections...) {
		httpx.Error(w, http.StatusForbidden, "accès à cette section refusé")
		return session, false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !session.PeutEcrire() {
		httpx.Error(w, http.StatusForbidden, "accès en lecture seule")
		return session, false
	}
	return session, true
}

func sectionsPourRequete(r *http.Request) []string {
	path := r.URL.Path
	if strings.HasPrefix(path, "/v1/catalog/products") {
		if strings.HasSuffix(path, "/stock") {
			return []string{"produits", "stock"}
		}
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			return []string{
				"produits", "seo", "stock", "marques", "collections", "portefeuille",
				"paniers-abandonnes", "fournisseurs",
			}
		}
		return []string{"produits"}
	}
	return sectionsPourChemin(path)
}

func sectionsPourChemin(path string) []string {
	switch {
	case strings.HasPrefix(path, "/v1/admin/merchant-accounts"),
		strings.HasPrefix(path, "/v1/admin/merchant-catalogs"):
		return []string{"marchands"}
	case path == "/v1/admin/dashboard":
		return []string{"dashboard", "statistiques"}
	case strings.HasPrefix(path, "/v1/admin/utilisateurs"):
		return []string{"utilisateurs"}
	case strings.HasPrefix(path, "/v1/admin/email-templates"),
		strings.HasPrefix(path, "/v1/admin/email-tests"):
		if strings.Contains(path, "/canva/") {
			return []string{"emails", "integrations"}
		}
		return []string{"emails"}
	case strings.HasPrefix(path, "/v1/admin/canva"):
		return []string{"emails", "integrations"}
	case strings.HasPrefix(path, "/v1/admin/audit"):
		return []string{"journal"}
	case strings.HasPrefix(path, "/v1/admin/reports"):
		return []string{"rapports"}
	case strings.HasPrefix(path, "/v1/admin/avis-demandes"):
		return []string{"avis"}
	// Les SMS ont leur propre section plutôt que de se ranger sous
	// « notifications »: envoyer un SMS coûte de l'argent et touche un
	// téléphone personnel. Confier ce droit à quiconque peut lire le journal
	// des notifications internes serait accorder beaucoup plus qu'il n'y
	// paraît.
	case strings.HasPrefix(path, "/v1/admin/sms"):
		return []string{"sms"}
	case strings.HasPrefix(path, "/v1/admin/finances"):
		return []string{"registre-financier"}
	case strings.HasPrefix(path, "/v1/admin/integrations"):
		return []string{"integrations"}
	case strings.HasPrefix(path, "/v1/admin"):
		return []string{"__unmapped__"}
	case strings.HasPrefix(path, "/v1/orders"):
		return []string{"commandes"}
	case strings.HasPrefix(path, "/v1/customers"):
		return []string{"clients"}
	case strings.HasPrefix(path, "/v1/notifications"):
		return []string{"notifications"}
	case strings.HasPrefix(path, "/v1/operations/tickets"):
		return []string{"service-client"}
	case strings.HasPrefix(path, "/v1/operations/returns"):
		return []string{"retours"}
	case strings.HasPrefix(path, "/v1/operations/campaigns"):
		return []string{"marketing"}
	case strings.HasPrefix(path, "/v1/operations/suppliers"),
		strings.HasPrefix(path, "/v1/operations/purchase-orders"):
		return []string{"fournisseurs"}
	case strings.HasPrefix(path, "/v1/operations/expenses"):
		return []string{"comptabilite"}
	case strings.HasPrefix(path, "/v1/operations"):
		return []string{"__unmapped__"}
	case strings.HasPrefix(path, "/v1/catalog/products"):
		return []string{"produits", "seo"}
	case strings.HasPrefix(path, "/v1/catalog/brands"):
		return []string{"marques"}
	case strings.HasPrefix(path, "/v1/catalog/categories"):
		return []string{"categories"}
	case strings.HasPrefix(path, "/v1/catalog/collections"):
		return []string{"collections"}
	case strings.HasPrefix(path, "/v1/catalog/stock-movements"):
		return []string{"stock"}
	case strings.HasPrefix(path, "/v1/catalog/abandoned-carts"):
		return []string{"paniers-abandonnes"}
	case strings.HasPrefix(path, "/v1/catalog/reviews"):
		return []string{"avis"}
	case strings.HasPrefix(path, "/v1/catalog/costs"),
		strings.HasPrefix(path, "/v1/catalog/finance-settings"):
		return []string{"portefeuille"}
	case strings.HasPrefix(path, "/v1/catalog/media"):
		return []string{"contenu"}
	case strings.HasPrefix(path, "/v1/catalog/home-content"),
		strings.HasPrefix(path, "/v1/catalog/home-navigation"):
		return []string{"personnalisation"}
	case strings.HasPrefix(path, "/v1/catalog/admin-config/"):
		return sectionPourConfiguration(path)
	case strings.HasPrefix(path, "/v1/catalog"):
		return []string{"__unmapped__"}
	default:
		return nil
	}
}

func sectionPourConfiguration(path string) []string {
	switch path[strings.LastIndex(path, "/")+1:] {
	case "payment-methods":
		return []string{"paiements"}
	case "stock-low-threshold":
		return []string{"stock"}
	case "shipping-methods":
		return []string{"livraison"}
	case "loyalty-tiers":
		return []string{"fidelite"}
	case "promotions", "samples":
		return []string{"promotions"}
	case "catalog-categories":
		return []string{"categories", "produits", "collections"}
	case "collections":
		return []string{"collections"}
	case "content-links":
		return []string{"contenu"}
	case "store-settings", "header-banners":
		return []string{"reglages"}
	default:
		return []string{"__unmapped__"}
	}
}
