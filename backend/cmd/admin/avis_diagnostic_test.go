package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/kundello"
)

// La forme de l'identifiant est jugée sans jamais rendre sa valeur: un
// rapport se colle dans un message de support, il ne doit pas emporter le
// secret avec lui.
func TestLaFormeDeLIdentifiantEstJugeeSansLeReveler(t *testing.T) {
	secret := "Basic " + "dXRpbGlzYXRldXI6c2VjcmV0" // utilisateur:secret
	etat, detail := formeIdentifiant(secret)
	if etat != "ok" {
		t.Fatalf("état = %q (%s)", etat, detail)
	}
	if strings.Contains(detail, "dXRpbGlzYXRldXI") || strings.Contains(detail, "secret") {
		t.Errorf("le constat laisse fuir l’identifiant: %q", detail)
	}

	for _, cas := range []struct{ valeur, attendu string }{
		{"dXRpbGlzYXRldXI6c2VjcmV0", "echec"},        // préfixe manquant
		{"Basic pas-du-base64!!", "echec"},           // non décodable
		{"Basic " + "c2Fuc3NlcGFyYXRldXI=", "echec"}, // pas de « : »
	} {
		if etat, _ := formeIdentifiant(cas.valeur); etat != cas.attendu {
			t.Errorf("%q: état = %q, attendu %q", cas.valeur, etat, cas.attendu)
		}
	}
}

// Sans identifiant, le diagnostic s'arrête net et le dit: inutile d'appeler
// un service qui refusera tout.
func TestLeDiagnosticSArreteSansIdentifiant(t *testing.T) {
	rapport := diagnostiquerAvis(context.Background(), kundello.Configuration{}, "essai@example.com")
	if rapport.Reussi {
		t.Error("le diagnostic se déclare réussi sans identifiant")
	}
	if len(rapport.Etapes) != 1 || rapport.Etapes[0].Etat != "echec" {
		t.Fatalf("étapes = %+v", rapport.Etapes)
	}
	if rapport.ASuivre == "" {
		t.Error("le rapport ne dit pas quoi faire")
	}
}

/*
 * Le cœur du diagnostic: isoler le champ fautif.
 *
 * Le service simulé refuse tout ce qui ne porte pas de `photo`, ce qui est
 * l'hypothèse qu'on cherche à confirmer ou écarter en production. Le rapport
 * doit nommer ce champ, et non se contenter de dire que ça échoue.
 */
func TestLeDiagnosticDesigneLeChampFautif(t *testing.T) {
	var references []string
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		references = append(references, r.MultipartForm.Value["order_id"][0])
		produits := ""
		if valeurs := r.MultipartForm.Value["products"]; len(valeurs) > 0 {
			produits = valeurs[0]
		}
		if produits != "" && !strings.Contains(produits, "photo") {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer serveur.Close()

	rapport := diagnostiquerAvis(context.Background(),
		kundello.Configuration{Autorisation: "Basic dXRpbGlzYXRldXI6c2VjcmV0", URL: serveur.URL},
		"essai@example.com")

	if !rapport.Reussi {
		t.Fatalf("le diagnostic n’a rien conclu: %+v", rapport)
	}
	// La première variante acceptée est la charge minimale, qui ne porte pas
	// de produits: c'est donc `products` qui est désigné.
	if !strings.Contains(rapport.Conclusion, "products") {
		t.Errorf("conclusion = %q, elle devrait nommer le champ fautif", rapport.Conclusion)
	}
	// Chaque essai doit porter une référence différente, sinon le service
	// refuserait les suivants comme doublons et le verdict serait faux.
	vues := map[string]bool{}
	for _, reference := range references {
		if vues[reference] {
			t.Fatalf("référence réemployée entre deux essais: %s", reference)
		}
		vues[reference] = true
	}
	if len(references) < 4 {
		t.Errorf("%d appel(s) au service, attendu au moins 4 (sonde sans jeton + variantes)", len(references))
	}
}

// Quand rien ne passe, le rapport doit le dire clairement et orienter vers le
// service tiers plutôt que de laisser croire à une erreur de la boutique.
func TestQuandRienNePasseLeRapportDesigneLeService(t *testing.T) {
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer serveur.Close()

	rapport := diagnostiquerAvis(context.Background(),
		kundello.Configuration{Autorisation: "Basic dXRpbGlzYXRldXI6c2VjcmV0", URL: serveur.URL},
		"essai@example.com")
	if rapport.Reussi {
		t.Error("le diagnostic se déclare réussi alors que tout échoue")
	}
	if !strings.Contains(rapport.ASuivre, "Kundello") {
		t.Errorf("la suite à donner devrait orienter vers le service: %q", rapport.ASuivre)
	}
}

func TestLeDiagnosticExigeUnAdministrateur(t *testing.T) {
	testAdminAuth(t)
	w := httptest.NewRecorder()
	avisDiagnosticHandler().ServeHTTP(w,
		httptest.NewRequest(http.MethodPost, "/v1/admin/avis-demandes/diagnostic", nil))
	if w.Code != http.StatusUnauthorized {
		t.Errorf("statut sans jeton = %d, attendu 401", w.Code)
	}
}
