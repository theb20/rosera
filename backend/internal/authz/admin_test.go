package authz

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSectionsPourCheminAssocieLesAPIAdminAuxModules(t *testing.T) {
	tests := []struct {
		path string
		want []string
	}{
		{"/v1/admin/dashboard", []string{"dashboard", "statistiques"}},
		{"/v1/orders/RO-1", []string{"commandes"}},
		{"/v1/operations/returns/ret-1/notes", []string{"retours"}},
		{"/v1/catalog/admin-config/payment-methods", []string{"paiements"}},
		{"/v1/admin/canva/oauth/start", []string{"emails", "integrations"}},
		{"/v1/admin/merchant-accounts", []string{"marchands"}},
		{"/v1/admin/merchant-catalogs/rev-1/publish", []string{"marchands"}},
		{"/v1/admin/unknown", []string{"__unmapped__"}},
	}
	for _, test := range tests {
		got := sectionsPourChemin(test.path)
		if len(got) != len(test.want) {
			t.Errorf("%s mapped to %v, want %v", test.path, got, test.want)
			continue
		}
		for i := range got {
			if got[i] != test.want[i] {
				t.Errorf("%s mapped to %v, want %v", test.path, got, test.want)
				break
			}
		}
	}
}

func TestSectionsPourRequeteSuitLesUsagesPartagesDuCatalogue(t *testing.T) {
	tests := []struct {
		method string
		path   string
		want   []string
	}{
		{http.MethodGet, "/v1/catalog/products", []string{
			"produits", "seo", "stock", "marques", "collections", "portefeuille",
			"paniers-abandonnes", "fournisseurs",
		}},
		{http.MethodPatch, "/v1/catalog/products/p-1/stock", []string{"produits", "stock"}},
		{http.MethodPatch, "/v1/catalog/products/p-1", []string{"produits"}},
		{http.MethodPut, "/v1/catalog/products/p-1", []string{"produits"}},
	}
	for _, test := range tests {
		request := httptest.NewRequest(test.method, test.path, nil)
		got := sectionsPourRequete(request)
		if len(got) != len(test.want) {
			t.Errorf("%s %s mapped to %v, want %v", test.method, test.path, got, test.want)
			continue
		}
		for i := range got {
			if got[i] != test.want[i] {
				t.Errorf("%s %s mapped to %v, want %v", test.method, test.path, got, test.want)
				break
			}
		}
	}
}

func TestExigerRefuseLesSectionsNonAttribuees(t *testing.T) {
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer section-test" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"email":"gestionnaire@example.test","role":"gestionnaire","permissions":["integrations"]}`))
	}))
	defer auth.Close()
	t.Setenv("AUTH_URL", auth.URL)

	tests := []struct {
		path       string
		wantStatus int
	}{
		{"/v1/admin/integrations", http.StatusOK},
		{"/v1/operations/returns", http.StatusForbidden},
		{"/v1/admin/unknown", http.StatusForbidden},
	}
	for _, test := range tests {
		request := httptest.NewRequest(http.MethodGet, test.path, nil)
		request.Header.Set("Authorization", "Bearer section-test")
		response := httptest.NewRecorder()
		_, allowed := Exiger(response, request)
		if test.wantStatus == http.StatusOK {
			if !allowed || response.Code != http.StatusOK {
				t.Errorf("%s allowed=%t status=%d, want allowed status 200", test.path, allowed, response.Code)
			}
		} else if allowed || response.Code != test.wantStatus {
			t.Errorf("%s allowed=%t status=%d, want status %d", test.path, allowed, response.Code, test.wantStatus)
		}
	}
}

func TestPeutAccederAUneSectionRespecteLeRoleEtLaListe(t *testing.T) {
	tests := []struct {
		name        string
		session     Session
		section     string
		wantAllowed bool
	}{
		{"owner is unrestricted", Session{Role: RoleProprietaire, Permissions: []string{}}, "integrations", true},
		{"granted section", Session{Role: RoleGestionnaire, Permissions: []string{"integrations"}}, "integrations", true},
		{"unassigned section", Session{Role: RoleGestionnaire, Permissions: []string{"integrations"}}, "retours", false},
		{"empty list denies", Session{Role: RoleGestionnaire, Permissions: []string{}}, "dashboard", false},
		{"legacy session remains unrestricted", Session{Role: RoleGestionnaire}, "retours", true},
	}
	for _, test := range tests {
		if got := test.session.PeutAccederAUneSection(test.section); got != test.wantAllowed {
			t.Errorf("%s: allowed=%t, want %t", test.name, got, test.wantAllowed)
		}
	}
}

func TestSectionsAdminValidesRefuseLesValeursInconnuesEtLesDoublons(t *testing.T) {
	if !SectionsAdminValides([]string{"integrations", "retours", "marchands"}) {
		t.Fatal("known unique sections were rejected")
	}
	if SectionsAdminValides([]string{"integrations", "unknown"}) {
		t.Fatal("unknown section was accepted")
	}
	if SectionsAdminValides([]string{"integrations", "integrations"}) {
		t.Fatal("duplicate section was accepted")
	}
}

// Une route d'administration non cartographiée retombe sur « __unmapped__ »,
// qui ne figure dans aucune liste d'autorisations : un compte restreint se la
// voit donc refuser. C'est le bon défaut, mais cela veut dire qu'une nouvelle
// route oubliée ici devient inaccessible sans qu'on comprenne pourquoi.
func TestUneRouteCartographieeResteAccessibleAuxComptesRestreints(t *testing.T) {
	restreint := Session{Role: RoleGestionnaire, Permissions: []string{"avis"}}

	if sections := sectionsPourChemin("/v1/admin/avis-demandes"); !restreint.PeutAccederAUneSection(sections...) {
		t.Errorf("la file des demandes d’avis est refusée à un compte autorisé sur « avis » (sections=%v)", sections)
	}
	if restreint.PeutAccederAUneSection(sectionsPourChemin("/v1/admin/une-route-oubliee")...) {
		t.Error("une route non cartographiée devrait être refusée à un compte restreint")
	}
}
