package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// Le jeton de l'invitation, tel que le courrier de livraison le porte.
const shopReviewToken = "jeton-de-l-invitation"

func shopReviewFixture(t *testing.T) (*database.DB, http.Handler) {
	t.Helper()
	testAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	sum := sha256.Sum256([]byte(shopReviewToken))
	empreinte := hex.EncodeToString(sum[:])
	maintenant := time.Now().UTC().Format(time.RFC3339)

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	// Une commande livrée, invitée à donner son avis…
	exec(`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,review_token_hash)
		VALUES('cmd-1','RO-1','livree','XOF',25500,25500,'{"email":"awa@example.ci"}','{}',?,?)`, maintenant, empreinte)
	// …et une autre encore en route, avec le même jeton : seul l'état doit
	// la distinguer, sans quoi le test ne prouverait rien.
	exec(`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,review_token_hash)
		VALUES('cmd-2','RO-2','expediee','XOF',25500,25500,'{"email":"fatou@example.ci"}','{}',?,?)`, maintenant, empreinte)

	mux := http.NewServeMux()
	mux.HandleFunc(shopReviewsPath, shopReviews(db))
	mux.HandleFunc(shopReviewsPath+"/", shopReviews(db))
	return db, turnstile.WithVerifier(mux, turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	}))
}

func postAvisBoutique(t *testing.T, handler http.Handler, jeton, corps string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, shopReviewsPath, strings.NewReader(corps))
	requete.Header.Set("Content-Type", "application/json")
	if jeton != "" {
		requete.Header.Set("X-Order-Review-Token", jeton)
	}
	reponse := httptest.NewRecorder()
	handler.ServeHTTP(reponse, requete)
	return reponse
}

const avisBoutiqueValide = `{"orderNumber":"RO-1","author":"Awa K.","rating":5,` +
	`"title":"Rapide et soigné","body":"Colis reçu en deux jours, emballage impeccable et un mot écrit à la main."}`

// Le droit d'écrire se prouve, sinon la moyenne n'informe personne.
func TestAvisBoutiqueExigeUneLivraisonProuvee(t *testing.T) {
	_, handler := shopReviewFixture(t)

	cas := map[string]struct {
		jeton  string
		corps  string
		statut int
	}{
		"sans jeton": {"", avisBoutiqueValide, http.StatusUnauthorized},
		"jeton faux": {"jeton-invente", avisBoutiqueValide, http.StatusUnauthorized},
		"commande inconnue": {shopReviewToken,
			strings.Replace(avisBoutiqueValide, `"RO-1"`, `"RO-9999"`, 1), http.StatusUnauthorized},
		"commande non livrée": {shopReviewToken,
			strings.Replace(avisBoutiqueValide, `"RO-1"`, `"RO-2"`, 1), http.StatusConflict},
	}
	for nom, essai := range cas {
		t.Run(nom, func(t *testing.T) {
			if reponse := postAvisBoutique(t, handler, essai.jeton, essai.corps); reponse.Code != essai.statut {
				t.Fatalf("code=%d attendu=%d corps=%s", reponse.Code, essai.statut, reponse.Body.String())
			}
		})
	}
}

// Un achat, un avis : la seconde tentative est refusée par l'index unique,
// et non par une lecture préalable qui laisserait passer deux envois
// simultanés.
func TestAvisBoutiqueUnSeulParCommande(t *testing.T) {
	_, handler := shopReviewFixture(t)
	if reponse := postAvisBoutique(t, handler, shopReviewToken, avisBoutiqueValide); reponse.Code != http.StatusAccepted {
		t.Fatalf("premier dépôt: code=%d corps=%s", reponse.Code, reponse.Body.String())
	}
	if reponse := postAvisBoutique(t, handler, shopReviewToken, avisBoutiqueValide); reponse.Code != http.StatusConflict {
		t.Fatalf("second dépôt: code=%d corps=%s", reponse.Code, reponse.Body.String())
	}
}

// Rien ne s'affiche avant d'avoir été lu : c'est la règle que la page
// d'accueil met en jeu, puisqu'elle publie ce que l'API lui donne.
func TestAvisBoutiqueResteInvisibleAvantPublication(t *testing.T) {
	db, handler := shopReviewFixture(t)
	postAvisBoutique(t, handler, shopReviewToken, avisBoutiqueValide)

	lire := func() (map[string]any, []any) {
		t.Helper()
		requete := httptest.NewRequest(http.MethodGet, shopReviewsPath, nil)
		reponse := httptest.NewRecorder()
		handler.ServeHTTP(reponse, requete)
		if reponse.Code != http.StatusOK {
			t.Fatalf("lecture publique: code=%d", reponse.Code)
		}
		var corps map[string]any
		if err := json.Unmarshal(reponse.Body.Bytes(), &corps); err != nil {
			t.Fatal(err)
		}
		return corps, corps["items"].([]any)
	}

	corps, items := lire()
	if len(items) != 0 || corps["count"].(float64) != 0 || corps["average"].(float64) != 0 {
		t.Fatalf("un avis en attente est déjà public: %v", corps)
	}

	if _, err := db.Exec(`UPDATE shop_reviews SET status='published', published_at=?`,
		time.Now().UTC().Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	corps, items = lire()
	if len(items) != 1 || corps["count"].(float64) != 1 || corps["average"].(float64) != 5 {
		t.Fatalf("avis publié mal rendu: %v", corps)
	}
	// L'adresse de la cliente et le numéro de commande n'ont rien à faire
	// sur une page publique.
	premier := items[0].(map[string]any)
	if _, present := premier["customerEmail"]; present {
		t.Fatal("l'adresse de la cliente sort en public")
	}
	if _, present := premier["orderNumber"]; present {
		t.Fatal("le numéro de commande sort en public")
	}
}

// La page du lien unique doit pouvoir dire pourquoi elle n'affiche pas de
// formulaire, sans quoi la cliente écrit trois paragraphes pour rien.
func TestInvitationDitPourquoiElleRefuse(t *testing.T) {
	_, handler := shopReviewFixture(t)

	etat := func(numero, jeton string) map[string]any {
		t.Helper()
		requete := httptest.NewRequest(http.MethodGet, shopReviewsPath+"/invitation?commande="+numero, nil)
		if jeton != "" {
			requete.Header.Set("X-Order-Review-Token", jeton)
		}
		reponse := httptest.NewRecorder()
		handler.ServeHTTP(reponse, requete)
		if reponse.Code != http.StatusOK {
			t.Fatalf("code=%d corps=%s", reponse.Code, reponse.Body.String())
		}
		var corps map[string]any
		if err := json.Unmarshal(reponse.Body.Bytes(), &corps); err != nil {
			t.Fatal(err)
		}
		return corps
	}

	if corps := etat("RO-1", shopReviewToken); corps["eligible"] != true {
		t.Fatalf("une commande livrée devrait être éligible: %v", corps)
	}
	if corps := etat("RO-1", "jeton-invente"); corps["reason"] != "lien-invalide" {
		t.Fatalf("motif attendu lien-invalide: %v", corps)
	}
	if corps := etat("RO-2", shopReviewToken); corps["reason"] != "non-livree" {
		t.Fatalf("motif attendu non-livree: %v", corps)
	}
	postAvisBoutique(t, handler, shopReviewToken, avisBoutiqueValide)
	if corps := etat("RO-1", shopReviewToken); corps["reason"] != "deja-donne" {
		t.Fatalf("motif attendu deja-donne: %v", corps)
	}
}

/*
La modération est le seul chemin par lequel un avis atteint l'accueil : si
elle ne répond pas, ou si elle laisse passer une requête sans jeton
d'administration, le reste de la chaîne n'a plus d'importance.
*/
func TestModerationAvisBoutiquePublieEtCompte(t *testing.T) {
	_, handler := shopReviewFixture(t)
	postAvisBoutique(t, handler, shopReviewToken, avisBoutiqueValide)

	appeler := func(methode, chemin, corps, jeton string) *httptest.ResponseRecorder {
		t.Helper()
		var lecteur io.Reader
		if corps != "" {
			lecteur = strings.NewReader(corps)
		}
		requete := httptest.NewRequest(methode, chemin, lecteur)
		if jeton != "" {
			requete.Header.Set("Authorization", "Bearer "+jeton)
		}
		requete.Header.Set("Content-Type", "application/json")
		reponse := httptest.NewRecorder()
		handler.ServeHTTP(reponse, requete)
		return reponse
	}

	moderation := shopReviewsPath + "/moderation"
	if reponse := appeler(http.MethodGet, moderation, "", ""); reponse.Code != http.StatusUnauthorized {
		t.Fatalf("file de modération ouverte sans jeton: code=%d", reponse.Code)
	}

	lireFile := func(filtre string) (items []shopReviewRecord, compteurs map[string]int) {
		t.Helper()
		chemin := moderation
		if filtre != "" {
			chemin += "?status=" + filtre
		}
		reponse := appeler(http.MethodGet, chemin, "", "valid-test-token")
		if reponse.Code != http.StatusOK {
			t.Fatalf("file de modération: code=%d corps=%s", reponse.Code, reponse.Body.String())
		}
		var charge struct {
			Items  []shopReviewRecord `json:"items"`
			Counts map[string]int     `json:"counts"`
		}
		if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
			t.Fatal(err)
		}
		return charge.Items, charge.Counts
	}

	items, compteurs := lireFile("pending")
	if len(items) != 1 {
		t.Fatalf("un avis déposé, %d en attente", len(items))
	}
	if items[0].OrderNumber != "RO-1" || items[0].CustomerEmail == "" {
		t.Fatalf("la modération doit voir la commande et l'adresse: %+v", items[0])
	}
	if compteurs["pending"] != 1 || compteurs["published"] != 0 {
		t.Fatalf("compteurs faux: %v", compteurs)
	}

	id := items[0].ID
	decision := appeler(http.MethodPatch, moderation+"/"+id,
		`{"status":"published","moderationNote":"","reply":"Merci à vous."}`, "valid-test-token")
	if decision.Code != http.StatusOK {
		t.Fatalf("publication: code=%d corps=%s", decision.Code, decision.Body.String())
	}

	// Les compteurs portent sur toute la table : vus depuis l'onglet
	// « Publiés », ils doivent encore dire qu'il ne reste rien à relire.
	publies, compteurs := lireFile("published")
	if len(publies) != 1 || publies[0].Reply != "Merci à vous." || publies[0].PublishedAt == "" {
		t.Fatalf("avis publié mal enregistré: %+v", publies)
	}
	if compteurs["published"] != 1 || compteurs["pending"] != 0 {
		t.Fatalf("compteurs après publication: %v", compteurs)
	}

	// Et il est désormais visible de la boutique, réponse comprise.
	public := appeler(http.MethodGet, shopReviewsPath, "", "")
	if public.Code != http.StatusOK || !strings.Contains(public.Body.String(), "Merci à vous.") {
		t.Fatalf("lecture publique après publication: code=%d corps=%s", public.Code, public.Body.String())
	}
}
