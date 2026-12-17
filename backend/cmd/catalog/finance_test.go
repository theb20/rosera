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

// financeMux monte les routes nécessaires au prix d'achat, sur une base vierge.
func financeMux(t *testing.T) (*http.ServeMux, *database.DB) {
	t.Helper()
	testAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/bulk", bulkProducts(db))
	mux.HandleFunc(costsPath, costs(db))
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))
	return mux, db
}

func envoiAdmin(t *testing.T, mux *http.ServeMux, methode, chemin, corps string) *httptest.ResponseRecorder {
	t.Helper()
	var lecteur *strings.Reader
	if corps == "" {
		lecteur = strings.NewReader("")
	} else {
		lecteur = strings.NewReader(corps)
	}
	request := httptest.NewRequest(methode, chemin, lecteur)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	return response
}

const produitAvecCout = `[{"id":"oud-satin","name":"Oud Satin","brand":"Rosera","category":"parfum","subcategory":"femme","type":"edp","price":45000,"description":"Un sillage ambré et profond, tenace.","tint":["#111111","#222222"],"rating":0,"reviews":0,"costEur":1850,"margin":42}]`

// Le prix d'achat est la donnée la plus sensible du catalogue : une cliente
// qui le lit connaît la marge à l'unité près. Ce test regarde la réponse
// publique octet par octet plutôt que champ par champ, parce qu'un champ
// inconnu du décodeur passerait inaperçu d'une comparaison structurée.
func TestPurchasePriceNeverReachesTheShop(t *testing.T) {
	mux, db := financeMux(t)

	if code := envoiAdmin(t, mux, http.MethodPost, productPath+"/bulk", produitAvecCout).Code; code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("import = %d", code)
	}

	public := httptest.NewRecorder()
	mux.ServeHTTP(public, httptest.NewRequest(http.MethodGet, productPath, nil))
	if public.Code != http.StatusOK {
		t.Fatalf("catalogue public = %d", public.Code)
	}
	for _, interdit := range []string{"costEur", "1850", "margin"} {
		if strings.Contains(public.Body.String(), interdit) {
			t.Fatalf("le catalogue public laisse voir %q: %s", interdit, public.Body.String())
		}
	}

	fiche := httptest.NewRecorder()
	mux.ServeHTTP(fiche, httptest.NewRequest(http.MethodGet, productPath+"/oud-satin", nil))
	if strings.Contains(fiche.Body.String(), "costEur") || strings.Contains(fiche.Body.String(), "1850") {
		t.Fatalf("la fiche publique laisse voir le prix d'achat: %s", fiche.Body.String())
	}

	// Et il n'est pas non plus écrit dans le payload stocké : si la colonne
	// le portait, n'importe quelle route future le ressortirait.
	var payload string
	if err := db.QueryRow(`SELECT payload_json FROM products WHERE id='oud-satin'`).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(payload, "costEur") || strings.Contains(payload, "margin") {
		t.Fatalf("le payload stocké porte le prix d'achat: %s", payload)
	}
}

func TestPurchasePriceIsServedToTheAdminOnly(t *testing.T) {
	mux, _ := financeMux(t)
	if code := envoiAdmin(t, mux, http.MethodPost, productPath+"/bulk", produitAvecCout).Code; code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("import = %d", code)
	}

	anonyme := httptest.NewRecorder()
	mux.ServeHTTP(anonyme, httptest.NewRequest(http.MethodGet, costsPath, nil))
	if anonyme.Code != http.StatusUnauthorized && anonyme.Code != http.StatusForbidden {
		t.Fatalf("coûts servis sans session = %d: %s", anonyme.Code, anonyme.Body.String())
	}

	admin := envoiAdmin(t, mux, http.MethodGet, costsPath, "")
	if admin.Code != http.StatusOK {
		t.Fatalf("coûts pour l'admin = %d", admin.Code)
	}
	var corps struct {
		Items []struct {
			ProductID string   `json:"productId"`
			CostEUR   *int64   `json:"costEur"`
			Margin    *float64 `json:"margin"`
		} `json:"items"`
	}
	if err := json.Unmarshal(admin.Body.Bytes(), &corps); err != nil {
		t.Fatal(err)
	}
	if len(corps.Items) != 1 || corps.Items[0].ProductID != "oud-satin" {
		t.Fatalf("coûts = %s", admin.Body.String())
	}
	if corps.Items[0].CostEUR == nil || *corps.Items[0].CostEUR != 1850 {
		t.Fatalf("prix d'achat = %v, want 1850", corps.Items[0].CostEUR)
	}
	if corps.Items[0].Margin == nil || *corps.Items[0].Margin != 42 {
		t.Fatalf("marge = %v, want 42", corps.Items[0].Margin)
	}
}

// Réimporter une grille sans la colonne de prix d'achat ne doit pas effacer
// ce qui a été saisi : la plupart des imports portent sur autre chose.
func TestReimportWithoutCostKeepsIt(t *testing.T) {
	mux, _ := financeMux(t)
	if code := envoiAdmin(t, mux, http.MethodPost, productPath+"/bulk", produitAvecCout).Code; code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("import = %d", code)
	}

	const sansCout = `{"mode":"remplacer","products":[{"id":"oud-satin","name":"Oud Satin Intense","brand":"Rosera","category":"parfum","subcategory":"femme","type":"edp","price":49000,"description":"Un sillage ambré et profond, tenace.","tint":["#111111","#222222"],"rating":0,"reviews":0}]}`
	if code := envoiAdmin(t, mux, http.MethodPost, productPath+"/bulk", sansCout).Code; code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("réimport = %d", code)
	}

	admin := envoiAdmin(t, mux, http.MethodGet, costsPath, "")
	if !strings.Contains(admin.Body.String(), "1850") {
		t.Fatalf("le prix d'achat a été perdu: %s", admin.Body.String())
	}
}

func TestImpossibleMarginIsRefused(t *testing.T) {
	mux, _ := financeMux(t)
	for _, corps := range []string{
		`[{"id":"a","name":"A","brand":"R","category":"parfum","subcategory":"f","type":"edp","price":1000,"description":"Une description assez longue pour passer.","tint":["#111111","#222222"],"rating":0,"reviews":0,"margin":100}]`,
		`[{"id":"b","name":"B","brand":"R","category":"parfum","subcategory":"f","type":"edp","price":1000,"description":"Une description assez longue pour passer.","tint":["#111111","#222222"],"rating":0,"reviews":0,"margin":-5}]`,
		`[{"id":"c","name":"C","brand":"R","category":"parfum","subcategory":"f","type":"edp","price":1000,"description":"Une description assez longue pour passer.","tint":["#111111","#222222"],"rating":0,"reviews":0,"costEur":-1}]`,
	} {
		response := envoiAdmin(t, mux, http.MethodPost, productPath+"/bulk", corps)
		if response.Code == http.StatusCreated || response.Code == http.StatusOK {
			t.Fatalf("valeur impossible acceptée: %s", corps)
		}
	}
}
