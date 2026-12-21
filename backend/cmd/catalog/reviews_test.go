package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// Jeu d'essai : un produit, une commande livrée qui le contient, et le
// jeton d'accès remis à l'acheteuse.
const reviewTestToken = "jeton-de-la-cliente"

func reviewFixture(t *testing.T) (*database.DB, *http.ServeMux) {
	t.Helper()
	testAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	sum := sha256.Sum256([]byte(reviewTestToken))
	hash := hex.EncodeToString(sum[:])
	now := time.Now().UTC().Format(time.RFC3339)

	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatalf("%s: %v", query, err)
		}
	}
	exec(`INSERT INTO products(id,name,price,active,payload_json)
		VALUES('oud','Oud Satin',25500,1,'{"id":"oud","name":"Oud Satin","rating":4.9,"reviews":113}')`)
	exec(`INSERT INTO products(id,name,price,active,payload_json)
		VALUES('autre','Autre',1000,1,'{"id":"autre","name":"Autre"}')`)
	exec(`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,lookup_token_hash)
		VALUES('cmd-1','RO-1','livree','XOF',25500,25500,'{"email":"awa@example.ci"}','{}',?,?)`, now, hash)
	exec(`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,payload_json)
		VALUES('cmd-1','oud','Oud Satin',1,25500,'{}')`)
	exec(`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,lookup_token_hash)
		VALUES('cmd-2','RO-2','expediee','XOF',25500,25500,'{"email":"fatou@example.ci"}','{}',?,?)`, now, hash)
	exec(`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,payload_json)
		VALUES('cmd-2','oud','Oud Satin',1,25500,'{}')`)

	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/", products(db))
	mux.HandleFunc(reviewsPath, reviewsAdmin(db))
	mux.HandleFunc(reviewsPath+"/", reviewsAdmin(db))
	return db, mux
}

func postReview(t *testing.T, mux http.Handler, productID, token, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, productPath+"/"+productID+"/reviews", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Order-Access-Token", token)
	}
	rec := httptest.NewRecorder()
	handler := turnstile.WithVerifier(mux, turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	}))
	handler.ServeHTTP(rec, req)
	return rec
}

const validReview = `{"orderNumber":"RO-1","author":"Awa K.","rating":5,"title":"Tenue remarquable","body":"Le sillage tient toute la journée sans jamais devenir entêtant."}`

func TestReviewRequiresDeliveredPurchase(t *testing.T) {
	_, mux := reviewFixture(t)

	t.Run("sans jeton", func(t *testing.T) {
		if rec := postReview(t, mux, "oud", "", validReview); rec.Code != http.StatusUnauthorized {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("jeton faux", func(t *testing.T) {
		if rec := postReview(t, mux, "oud", "pas-le-bon", validReview); rec.Code != http.StatusUnauthorized {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("commande inconnue traitée comme un jeton faux", func(t *testing.T) {
		body := strings.Replace(validReview, `"RO-1"`, `"RO-INEXISTANTE"`, 1)
		rec := postReview(t, mux, "oud", reviewTestToken, body)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
		// L'existence d'une commande ne doit pas se déduire du message.
		if strings.Contains(rec.Body.String(), "not found") {
			t.Fatalf("le message révèle l'absence de commande : %s", rec.Body.String())
		}
	})

	t.Run("commande non livrée", func(t *testing.T) {
		body := strings.Replace(validReview, `"RO-1"`, `"RO-2"`, 1)
		if rec := postReview(t, mux, "oud", reviewTestToken, body); rec.Code != http.StatusConflict {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})

	t.Run("produit absent de la commande", func(t *testing.T) {
		if rec := postReview(t, mux, "autre", reviewTestToken, validReview); rec.Code != http.StatusConflict {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	})
}

func TestReviewIsAcceptedOncePerPurchase(t *testing.T) {
	_, mux := reviewFixture(t)

	rec := postReview(t, mux, "oud", reviewTestToken, validReview)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("premier dépôt status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"status":"pending"`) {
		t.Fatalf("un avis déposé doit attendre la relecture : %s", rec.Body.String())
	}

	again := postReview(t, mux, "oud", reviewTestToken, validReview)
	if again.Code != http.StatusConflict {
		t.Fatalf("second dépôt status=%d body=%s", again.Code, again.Body.String())
	}
}

func TestPendingReviewIsNotPublic(t *testing.T) {
	_, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, productPath+"/oud/reviews", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d", rec.Code)
	}
	var payload struct {
		Items   []reviewRecord `json:"items"`
		Count   int            `json:"count"`
		Average float64        `json:"average"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Items) != 0 || payload.Count != 0 {
		t.Fatalf("un avis en attente ne doit pas être public : %s", rec.Body.String())
	}
}

func TestReviewRejectsInvalidContent(t *testing.T) {
	_, mux := reviewFixture(t)
	cases := map[string]string{
		"note hors bornes": `{"orderNumber":"RO-1","author":"Awa","rating":9,"body":"Un texte bien assez long pour passer."}`,
		"texte trop court": `{"orderNumber":"RO-1","author":"Awa","rating":4,"body":"Bien."}`,
		"sans nom":         `{"orderNumber":"RO-1","author":"","rating":4,"body":"Un texte bien assez long pour passer."}`,
		"champ inconnu":    `{"orderNumber":"RO-1","author":"Awa","rating":4,"body":"Un texte bien assez long.","status":"published"}`,
	}
	for nom, body := range cases {
		t.Run(nom, func(t *testing.T) {
			if rec := postReview(t, mux, "oud", reviewTestToken, body); rec.Code != http.StatusBadRequest {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}
		})
	}
}

func adminPatch(t *testing.T, mux *http.ServeMux, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPatch, reviewsPath+"/"+id, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer valid-test-token")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func reviewIDOf(t *testing.T, mux *http.ServeMux) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, reviewsPath+"?status=pending", nil)
	req.Header.Set("Authorization", "Bearer valid-test-token")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var payload struct {
		Items []reviewRecord `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil || len(payload.Items) == 0 {
		t.Fatalf("file de modération vide : %s", rec.Body.String())
	}
	return payload.Items[0].ID
}

func TestModerationIsAdminOnly(t *testing.T) {
	_, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, reviewsPath, nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("la file de modération doit être fermée : status=%d", rec.Code)
	}
}

func TestPublishingRecomputesProductRating(t *testing.T) {
	db, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := reviewIDOf(t, mux)

	if rec := adminPatch(t, mux, id, `{"status":"published","moderationNote":""}`); rec.Code != http.StatusOK {
		t.Fatalf("publication status=%d body=%s", rec.Code, rec.Body.String())
	}

	var rating float64
	var count int
	var payload string
	if err := db.QueryRow(`SELECT json_extract(payload_json,'$.rating'),json_extract(payload_json,'$.reviews'),payload_json
		FROM products WHERE id='oud'`).Scan(&rating, &count, &payload); err != nil {
		t.Fatal(err)
	}
	// La note saisie à la main (4,9 sur 113 avis) cède la place au seul
	// avis réellement publié.
	if rating != 5 || count != 1 {
		t.Fatalf("note=%v avis=%d", rating, count)
	}
	if !strings.Contains(payload, `"reviews":1`) {
		t.Fatalf("le payload servi à la boutique n'a pas suivi : %s", payload)
	}

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, productPath+"/oud/reviews", nil))
	if !strings.Contains(rec.Body.String(), "Tenue remarquable") {
		t.Fatalf("l'avis publié doit être visible : %s", rec.Body.String())
	}
	// L'adresse de la cliente n'a rien à faire sur une page publique.
	if strings.Contains(rec.Body.String(), "awa@example.ci") {
		t.Fatalf("l'adresse de la cliente fuit : %s", rec.Body.String())
	}
}

func TestRejectionNeedsAReasonAndHidesTheReview(t *testing.T) {
	db, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := reviewIDOf(t, mux)

	if rec := adminPatch(t, mux, id, `{"status":"rejected","moderationNote":""}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("un refus sans motif doit être refusé : status=%d", rec.Code)
	}
	if rec := adminPatch(t, mux, id, `{"status":"rejected","moderationNote":"Hors sujet."}`); rec.Code != http.StatusOK {
		t.Fatalf("refus status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Refusé, l'avis reste en base avec son motif : on doit pouvoir
	// répondre à la cliente qui demande pourquoi.
	var status, note string
	if err := db.QueryRow(`SELECT status,moderation_note FROM product_reviews WHERE id=?`, id).
		Scan(&status, &note); err != nil {
		t.Fatal(err)
	}
	if status != reviewRejected || note != "Hors sujet." {
		t.Fatalf("statut=%s motif=%q", status, note)
	}

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, productPath+"/oud/reviews", nil))
	if strings.Contains(rec.Body.String(), "Tenue remarquable") {
		t.Fatalf("un avis refusé ne doit pas être public : %s", rec.Body.String())
	}

	var count int
	if err := db.QueryRow(`SELECT json_extract(payload_json,'$.reviews') FROM products WHERE id='oud'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("le compteur d'avis doit retomber à %d, pas %d", 0, count)
	}
}

func TestUnpublishingRestoresTheQueue(t *testing.T) {
	_, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := reviewIDOf(t, mux)
	adminPatch(t, mux, id, `{"status":"published","moderationNote":""}`)

	if rec := adminPatch(t, mux, id, `{"status":"pending","moderationNote":"À revoir."}`); rec.Code != http.StatusOK {
		t.Fatalf("retour en attente status=%d body=%s", rec.Code, rec.Body.String())
	}
	req := httptest.NewRequest(http.MethodGet, reviewsPath+"?status=pending", nil)
	req.Header.Set("Authorization", "Bearer valid-test-token")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), id) {
		t.Fatalf("l'avis doit revenir dans la file : %s", rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), fmt.Sprintf(`"%s":1`, reviewPending)) {
		t.Fatalf("les compteurs doivent suivre : %s", rec.Body.String())
	}
}

// moderer tranche sur un avis, comme la gérante depuis le back-office.
func moderer(t *testing.T, mux *http.ServeMux, id, corps string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPatch, reviewsPath+"/"+id, strings.NewReader(corps))
	requete.Header.Set("Authorization", "Bearer valid-test-token")
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// idDuDernierAvis rend l'identifiant de l'avis déposé.
func idDuDernierAvis(t *testing.T, db *database.DB) string {
	t.Helper()
	var id string
	if err := db.QueryRow(`SELECT id FROM product_reviews ORDER BY rowid DESC LIMIT 1`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// Publier un avis le dit à son autrice, et le message renvoie au produit.
func TestPublishingAReviewTellsItsAuthor(t *testing.T) {
	db, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := idDuDernierAvis(t, db)

	if r := moderer(t, mux, id, `{"status":"published","moderationNote":""}`); r.Code != http.StatusOK {
		t.Fatalf("publication: %d %s", r.Code, r.Body.String())
	}
	var objet, corps string
	if err := db.QueryRow(`SELECT subject,text FROM email_outbox WHERE template='avis-publie'`).
		Scan(&objet, &corps); err != nil {
		t.Fatalf("aucun message de publication: %v", err)
	}
	if !strings.Contains(corps, "/produit/oud") {
		t.Errorf("le message ne renvoie pas au produit: %s", corps)
	}
}

// Un refus doit porter son motif jusqu'à l'autrice: c'est la seule chose
// qui lui permette de corriger ou de comprendre.
func TestRejectingAReviewCarriesTheReasonToItsAuthor(t *testing.T) {
	db, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := idDuDernierAvis(t, db)

	motif := "Votre avis cite le nom d’un autre commerçant."
	if r := moderer(t, mux, id, `{"status":"rejected","moderationNote":"`+motif+`"}`); r.Code != http.StatusOK {
		t.Fatalf("refus: %d %s", r.Code, r.Body.String())
	}
	var corps string
	if err := db.QueryRow(`SELECT text FROM email_outbox WHERE template='avis-refuse'`).Scan(&corps); err != nil {
		t.Fatalf("aucun message de refus: %v", err)
	}
	if !strings.Contains(corps, motif) {
		t.Errorf("le motif du refus n'atteint pas l'autrice: %s", corps)
	}
}

// Une remise en attente ne regarde pas l'autrice: on ne lui fait pas suivre
// nos hésitations.
func TestPuttingAReviewBackOnHoldSaysNothing(t *testing.T) {
	db, mux := reviewFixture(t)
	postReview(t, mux, "oud", reviewTestToken, validReview)
	id := idDuDernierAvis(t, db)

	if r := moderer(t, mux, id, `{"status":"published","moderationNote":""}`); r.Code != http.StatusOK {
		t.Fatalf("publication: %d %s", r.Code, r.Body.String())
	}
	if r := moderer(t, mux, id, `{"status":"pending","moderationNote":""}`); r.Code != http.StatusOK {
		t.Fatalf("remise en attente: %d %s", r.Code, r.Body.String())
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template LIKE 'avis-%'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Errorf("%d message(s) pour une publication puis une remise en attente, attendu 1", compte)
	}
}
