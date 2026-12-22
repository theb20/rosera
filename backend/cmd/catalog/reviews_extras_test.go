package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

/*
Tests des quatre ajouts : réponse de la maison, photos, vote d'utilité,
tri et filtres.

Ils partagent le jeu d'essai de reviews_test.go — un produit « oud », une
commande « RO-1 » livrée qui le contient, et le jeton de l'acheteuse.
*/

// avisPublie dépose un avis puis le publie, et rend son identifiant.
func avisPublie(t *testing.T, mux *http.ServeMux, corps string) string {
	t.Helper()
	if rec := postReview(t, mux, "oud", reviewTestToken, corps); rec.Code != http.StatusAccepted {
		t.Fatalf("dépôt de l'avis : %d — %s", rec.Code, rec.Body.String())
	}
	id := dernierAvisEnAttente(t, mux)
	if rec := moderer(t, mux, id, `{"status":"published","moderationNote":""}`); rec.Code != http.StatusOK {
		t.Fatalf("publication : %d — %s", rec.Code, rec.Body.String())
	}
	return id
}

// dernierAvisEnAttente lit la file de modération et rend le dernier arrivé.
func dernierAvisEnAttente(t *testing.T, mux *http.ServeMux) string {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, reviewsPath+"?status=pending", nil)
	req.Header.Set("Authorization", "Bearer valid-test-token")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var liste struct {
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &liste); err != nil || len(liste.Items) == 0 {
		t.Fatalf("file de modération vide : %s", rec.Body.String())
	}
	return liste.Items[len(liste.Items)-1].ID
}

/*
avisDirect pose un avis publié sans passer par le dépôt public.

Chaque avis reçoit sa propre commande : l'index unique (commande, produit)
interdit d'en attacher deux à la même, et c'est précisément la règle « un
achat, un avis » qu'on ne veut pas contourner en la cassant.
*/
func avisDirect(t *testing.T, db *database.DB, id string, note int, date string) {
	t.Helper()
	commande := "cmd-" + id
	if _, err := db.Exec(
		`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
		 VALUES(?,?,'livree','XOF',1000,1000,'{"email":"x@example.ci"}','{}',?)`,
		commande, "RO-"+id, date); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(
		`INSERT INTO product_reviews(id,product_id,order_id,customer_email,author_name,rating,title,body,status,photos_json,created_at,updated_at,published_at)
		 VALUES(?,'oud',?,'x@example.ci','Autre',?,'','Un corps d avis bien assez long pour passer.','published','[]',?,?,?)`,
		id, commande, note, date, date, date); err != nil {
		t.Fatal(err)
	}
}

// avisPublics lit la fiche publique avec la requête donnée.
func avisPublics(t *testing.T, mux *http.ServeMux, requete string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, productPath+"/oud/reviews"+requete, nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var corps map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &corps)
	return rec.Code, corps
}

/* ------------------------------------------------------------------ */
/* Réponse de la maison                                                */
/* ------------------------------------------------------------------ */

func TestLaReponseDeLaMaisonEstPubliqueEtDatee(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)

	rec := moderer(t, mux, id,
		`{"status":"published","moderationNote":"","reply":"Merci Awa, nous transmettons à l'atelier."}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("réponse refusée : %d — %s", rec.Code, rec.Body.String())
	}

	code, corps := avisPublics(t, mux, "")
	if code != http.StatusOK {
		t.Fatalf("lecture publique : %d", code)
	}
	items, _ := corps["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("un avis attendu, %d trouvés", len(items))
	}
	avis, _ := items[0].(map[string]any)
	if avis["reply"] != "Merci Awa, nous transmettons à l'atelier." {
		t.Fatalf("réponse absente de la fiche publique : %v", avis["reply"])
	}
	// La date de réponse accompagne le texte : sans elle, impossible de
	// dire si la maison a répondu le jour même ou six mois plus tard.
	if date, _ := avis["replyAt"].(string); date == "" {
		t.Fatal("la réponse est publiée sans date")
	}
}

func TestEffacerLaReponseEffaceAussiSaDate(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)
	moderer(t, mux, id, `{"status":"published","moderationNote":"","reply":"Merci beaucoup."}`)

	if rec := moderer(t, mux, id, `{"status":"published","moderationNote":"","reply":""}`); rec.Code != http.StatusOK {
		t.Fatalf("effacement refusé : %d", rec.Code)
	}
	_, corps := avisPublics(t, mux, "")
	avis := corps["items"].([]any)[0].(map[string]any)
	// `omitempty` fait disparaître les deux champs : une réponse effacée
	// ne doit pas laisser un horodatage derrière elle.
	if _, present := avis["replyAt"]; present {
		t.Fatalf("la date survit à l'effacement : %v", avis["replyAt"])
	}
}

func TestUneDecisionSansChampReponseNEffacePasLaReponse(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)
	moderer(t, mux, id, `{"status":"published","moderationNote":"","reply":"Merci Awa."}`)

	// Remettre en attente puis republier, sans parler de la réponse : elle
	// doit survivre. C'est tout l'intérêt du pointeur côté serveur.
	moderer(t, mux, id, `{"status":"pending","moderationNote":""}`)
	moderer(t, mux, id, `{"status":"published","moderationNote":""}`)

	_, corps := avisPublics(t, mux, "")
	avis := corps["items"].([]any)[0].(map[string]any)
	if avis["reply"] != "Merci Awa." {
		t.Fatalf("la réponse a été perdue : %v", avis["reply"])
	}
}

func TestUneReponseTropLongueEstRefusee(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)

	corps, _ := json.Marshal(map[string]any{
		"status":         "published",
		"moderationNote": "",
		"reply":          strings.Repeat("a", reviewReplyMax+1),
	})
	if rec := moderer(t, mux, id, string(corps)); rec.Code != http.StatusBadRequest {
		t.Fatalf("attendu 400, obtenu %d", rec.Code)
	}
}

/* ------------------------------------------------------------------ */
/* Vote d'utilité                                                      */
/* ------------------------------------------------------------------ */

func voter(t *testing.T, mux *http.ServeMux, id, ip string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, productPath+"/oud/reviews/"+id+"/utile", nil)
	req.Header.Set("X-Forwarded-For", ip)
	req.Header.Set("User-Agent", "navigateur-de-test")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestUnVoteCompteUneSeuleFoisParVotant(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)

	premier := voter(t, mux, id, "41.207.0.1")
	if premier.Code != http.StatusOK {
		t.Fatalf("premier vote : %d — %s", premier.Code, premier.Body.String())
	}
	var r1 struct {
		Helpful int  `json:"helpful"`
		Counted bool `json:"counted"`
	}
	json.Unmarshal(premier.Body.Bytes(), &r1)
	if r1.Helpful != 1 || !r1.Counted {
		t.Fatalf("premier vote non compté : %+v", r1)
	}

	second := voter(t, mux, id, "41.207.0.1")
	var r2 struct {
		Helpful int  `json:"helpful"`
		Counted bool `json:"counted"`
	}
	json.Unmarshal(second.Body.Bytes(), &r2)
	// Revoter n'est pas une erreur : l'état demandé est déjà atteint. Mais
	// le compteur ne doit pas bouger.
	if second.Code != http.StatusOK || r2.Helpful != 1 || r2.Counted {
		t.Fatalf("le second vote a compté : %d %+v", second.Code, r2)
	}

	autre := voter(t, mux, id, "41.207.0.2")
	var r3 struct {
		Helpful int `json:"helpful"`
	}
	json.Unmarshal(autre.Body.Bytes(), &r3)
	if r3.Helpful != 2 {
		t.Fatalf("un autre votant devrait compter : %+v", r3)
	}
}

func TestOnNeVotePasSurUnAvisNonPublie(t *testing.T) {
	_, mux := reviewFixture(t)
	if rec := postReview(t, mux, "oud", reviewTestToken, validReview); rec.Code != http.StatusAccepted {
		t.Fatal(rec.Body.String())
	}
	id := dernierAvisEnAttente(t, mux)

	// L'avis est en attente : il n'existe pas pour le public, et son
	// identifiant ne doit pas permettre de le deviner.
	if rec := voter(t, mux, id, "41.207.0.1"); rec.Code != http.StatusNotFound {
		t.Fatalf("attendu 404, obtenu %d", rec.Code)
	}
}

func TestOnNeVotePasDepuisUnAutreProduit(t *testing.T) {
	_, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)

	req := httptest.NewRequest(http.MethodPost, productPath+"/autre/reviews/"+id+"/utile", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("attendu 404, obtenu %d", rec.Code)
	}
}

/* ------------------------------------------------------------------ */
/* Tri, filtre, pagination, répartition                                */
/* ------------------------------------------------------------------ */

func TestLaRepartitionPorteSurTousLesAvisPasSurLaPage(t *testing.T) {
	db, mux := reviewFixture(t)
	id := avisPublie(t, mux, validReview)

	// Deux avis publiés de plus, chacun avec sa commande.
	avisDirect(t, db, "trois", 3, "2026-01-01T00:00:00Z")
	avisDirect(t, db, "un", 1, "2026-01-02T00:00:00Z")
	_ = id

	// Une page d'un seul avis : la répartition doit tout de même décrire
	// les trois.
	code, corps := avisPublics(t, mux, "?limit=1")
	if code != http.StatusOK {
		t.Fatalf("lecture : %d", code)
	}
	repartition, _ := corps["distribution"].(map[string]any)
	for note, attendu := range map[string]float64{"5": 1, "3": 1, "1": 1, "4": 0, "2": 0} {
		if repartition[note] != attendu {
			t.Fatalf("répartition fausse pour %s★ : %v (attendu %v)", note, repartition[note], attendu)
		}
	}
	if corps["hasMore"] != true {
		t.Fatal("hasMore devrait signaler qu'il reste des avis")
	}
	if items, _ := corps["items"].([]any); len(items) != 1 {
		t.Fatalf("la limite n'est pas respectée : %d", len(items))
	}
}

func TestLeFiltreParNoteNeRendQueCetteNote(t *testing.T) {
	db, mux := reviewFixture(t)
	avisPublie(t, mux, validReview)
	avisDirect(t, db, "bas", 2, "2026-01-01T00:00:00Z")

	_, corps := avisPublics(t, mux, "?note=2")
	items, _ := corps["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("un seul avis à 2★ attendu, %d trouvés", len(items))
	}
	if avis := items[0].(map[string]any); avis["rating"] != float64(2) {
		t.Fatalf("mauvaise note rendue : %v", avis["rating"])
	}
	// Le compte global ne bouge pas avec le filtre : il décrit le produit,
	// pas la sélection courante.
	if corps["count"] != float64(2) {
		t.Fatalf("le compte global devrait rester 2 : %v", corps["count"])
	}
	if corps["matching"] != float64(1) {
		t.Fatalf("matching devrait valoir 1 : %v", corps["matching"])
	}
}

func TestLeTriParUtiliteRemonteLesAvisVotes(t *testing.T) {
	db, mux := reviewFixture(t)
	premier := avisPublie(t, mux, validReview)
	avisDirect(t, db, "recent", 4, "2099-01-01T00:00:00Z")

	// « recent » place l'avis de 2099 en tête.
	_, parDate := avisPublics(t, mux, "?tri=recent")
	if tete := parDate["items"].([]any)[0].(map[string]any)["id"]; tete != "recent" {
		t.Fatalf("tri par date cassé : %v", tete)
	}

	voter(t, mux, premier, "41.207.0.1")

	// « utile » place devant celui qui a reçu un vote, malgré sa date.
	_, parUtilite := avisPublics(t, mux, "?tri=utile")
	if tete := parUtilite["items"].([]any)[0].(map[string]any)["id"]; tete != premier {
		t.Fatalf("tri par utilité cassé : %v", tete)
	}
}

func TestUnTriInconnuEstRefuse(t *testing.T) {
	_, mux := reviewFixture(t)
	if code, _ := avisPublics(t, mux, "?tri=nimporte"); code != http.StatusBadRequest {
		t.Fatalf("attendu 400, obtenu %d", code)
	}
	if code, _ := avisPublics(t, mux, "?note=9"); code != http.StatusBadRequest {
		t.Fatalf("note hors bornes : attendu 400, obtenu %d", code)
	}
	if code, _ := avisPublics(t, mux, "?limit=500"); code != http.StatusBadRequest {
		t.Fatalf("limite hors bornes : attendu 400, obtenu %d", code)
	}
}

/* ------------------------------------------------------------------ */
/* Photos                                                              */
/* ------------------------------------------------------------------ */

// deposerPhoto envoie une image en multipart et rend la réponse.
func deposerPhoto(t *testing.T, mux *http.ServeMux, produit, numero, jeton string, octets []byte) *httptest.ResponseRecorder {
	t.Helper()
	var corps bytes.Buffer
	formulaire := multipart.NewWriter(&corps)
	_ = formulaire.WriteField("orderNumber", numero)
	partie, err := formulaire.CreateFormFile("photos", "teinte.png")
	if err != nil {
		t.Fatal(err)
	}
	partie.Write(octets)
	formulaire.Close()

	req := httptest.NewRequest(http.MethodPost, productPath+"/"+produit+"/review-photos", &corps)
	req.Header.Set("Content-Type", formulaire.FormDataContentType())
	if jeton != "" {
		req.Header.Set("X-Order-Access-Token", jeton)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

// pngMinimal : un PNG valide réduit à sa signature et son en-tête. Il suffit
// à la détection par octets, qui ne décode pas l'image.
var pngMinimal = append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{0}, 64)...)

func TestUnePhotoExigeLaCommandeLivree(t *testing.T) {
	_, mux := reviewFixture(t)

	if rec := deposerPhoto(t, mux, "oud", "RO-1", "", pngMinimal); rec.Code != http.StatusUnauthorized {
		t.Fatalf("sans jeton : attendu 401, obtenu %d", rec.Code)
	}
	if rec := deposerPhoto(t, mux, "oud", "RO-1", "mauvais-jeton", pngMinimal); rec.Code != http.StatusUnauthorized {
		t.Fatalf("jeton faux : attendu 401, obtenu %d", rec.Code)
	}
	// RO-2 est expédiée, pas livrée.
	if rec := deposerPhoto(t, mux, "oud", "RO-2", reviewTestToken, pngMinimal); rec.Code != http.StatusConflict {
		t.Fatalf("commande non livrée : attendu 409, obtenu %d", rec.Code)
	}
	// Le produit « autre » n'est pas dans la commande RO-1.
	if rec := deposerPhoto(t, mux, "autre", "RO-1", reviewTestToken, pngMinimal); rec.Code != http.StatusConflict {
		t.Fatalf("produit hors commande : attendu 409, obtenu %d", rec.Code)
	}
}

func TestUnFichierQuiNEstPasUneImageEstRefuse(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	_, mux := reviewFixture(t)
	// Un script déguisé en .png : le nom dit « image », les octets non.
	rec := deposerPhoto(t, mux, "oud", "RO-1", reviewTestToken, []byte("<svg onload=alert(1)>"))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("attendu 415, obtenu %d — %s", rec.Code, rec.Body.String())
	}
}

func TestUnePhotoDeposeeSeRetrouveSurLAvisPublie(t *testing.T) {
	racine := t.TempDir()
	t.Setenv("DATA_DIR", racine)
	_, mux := reviewFixture(t)

	rec := deposerPhoto(t, mux, "oud", "RO-1", reviewTestToken, pngMinimal)
	if rec.Code != http.StatusCreated {
		t.Fatalf("dépôt refusé : %d — %s", rec.Code, rec.Body.String())
	}
	var depot struct {
		Photos []string `json:"photos"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &depot); err != nil || len(depot.Photos) != 1 {
		t.Fatalf("aucune adresse rendue : %s", rec.Body.String())
	}
	// Le fichier est réellement sur le disque, dans le dossier des avis.
	if _, err := os.Stat(filepath.Join(racine, "media", reviewPhotoDossier,
		filepath.Base(filepath.Dir(depot.Photos[0])), filepath.Base(depot.Photos[0]))); err != nil {
		t.Fatalf("fichier absent du disque : %v", err)
	}

	avec, _ := json.Marshal(map[string]any{
		"orderNumber": "RO-1", "author": "Awa K.", "rating": 5, "title": "",
		"body":   "Le sillage tient toute la journée sans jamais devenir entêtant.",
		"photos": depot.Photos,
	})
	id := avisPublie(t, mux, string(avec))
	_ = id

	_, corps := avisPublics(t, mux, "")
	avis := corps["items"].([]any)[0].(map[string]any)
	photos, _ := avis["photos"].([]any)
	if len(photos) != 1 || photos[0] != depot.Photos[0] {
		t.Fatalf("photo absente de l'avis publié : %v", avis["photos"])
	}

	// Et le filtre « avec photos » la retrouve.
	_, filtre := avisPublics(t, mux, "?photos=1")
	if items, _ := filtre["items"].([]any); len(items) != 1 {
		t.Fatalf("le filtre photos ne trouve rien : %v", filtre["items"])
	}
}

func TestUneAdressePhotoInventeeEstRefusee(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	_, mux := reviewFixture(t)

	for _, adresse := range []string{
		"https://exemple.test/photo.png",                         // domaine tiers
		mediaPath + "/2026-01/aaaaaaaaaaaaaaaaaaaaaaaa.png",      // hors dossier des avis
		mediaPath + "/avis/2026-01/../../../etc/passwd",          // traversée
		mediaPath + "/avis/2026-01/zzzzzzzzzzzzzzzzzzzzzzzz.png", // bien formée, fichier absent
	} {
		corps, _ := json.Marshal(map[string]any{
			"orderNumber": "RO-1", "author": "Awa K.", "rating": 5, "title": "",
			"body":   "Le sillage tient toute la journée sans jamais devenir entêtant.",
			"photos": []string{adresse},
		})
		rec := postReview(t, mux, "oud", reviewTestToken, string(corps))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s : attendu 400, obtenu %d — %s", adresse, rec.Code, rec.Body.String())
		}
	}
}

func TestPasPlusDeTroisPhotosParAvis(t *testing.T) {
	t.Setenv("DATA_DIR", t.TempDir())
	_, mux := reviewFixture(t)

	trop := make([]string, reviewPhotosMax+1)
	for i := range trop {
		trop[i] = fmt.Sprintf("%s/avis/2026-01/%024x.png", mediaPath, i)
	}
	corps, _ := json.Marshal(map[string]any{
		"orderNumber": "RO-1", "author": "Awa K.", "rating": 5, "title": "",
		"body":   "Le sillage tient toute la journée sans jamais devenir entêtant.",
		"photos": trop,
	})
	if rec := postReview(t, mux, "oud", reviewTestToken, string(corps)); rec.Code != http.StatusBadRequest {
		t.Fatalf("attendu 400, obtenu %d", rec.Code)
	}
}
