package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func testAuth(t *testing.T) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"email":"admin@example.test","role":"proprietaire","permissions":null}`))
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)
}

func TestHomepageContentIsPubliclyReadableAndAdminWritable(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(homeContentPath, homeContent(db))

	read := httptest.NewRecorder()
	mux.ServeHTTP(read, httptest.NewRequest(http.MethodGet, homeContentPath, nil))
	if read.Code != http.StatusOK || !strings.Contains(read.Body.String(), `"items":[]`) {
		t.Fatalf("initial homepage content status=%d body=%s", read.Code, read.Body.String())
	}

	body := `{"items":[{"id":"hero-one","type":"image","title":"Collection Rosera","subtitle":"Une sélection de saison","src":"/imgs/hero/rosera.jpg","alt":"Collection Rosera"}]}`
	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodPut, homeContentPath, strings.NewReader(body)))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized homepage update status=%d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	save := httptest.NewRequest(http.MethodPut, homeContentPath, strings.NewReader(body))
	save.Header.Set("Authorization", "Bearer valid-test-token")
	saved := httptest.NewRecorder()
	mux.ServeHTTP(saved, save)
	if saved.Code != http.StatusOK || !strings.Contains(saved.Body.String(), "Collection Rosera") {
		t.Fatalf("homepage save status=%d body=%s", saved.Code, saved.Body.String())
	}

	read = httptest.NewRecorder()
	mux.ServeHTTP(read, httptest.NewRequest(http.MethodGet, homeContentPath, nil))
	if read.Code != http.StatusOK || !strings.Contains(read.Body.String(), "Une sélection de saison") {
		t.Fatalf("homepage readback status=%d body=%s", read.Code, read.Body.String())
	}

	invalidBody := `{"items":[{"id":"external","type":"image","title":"External","src":"https://example.com/image.jpg"}]}`
	invalid := httptest.NewRequest(http.MethodPut, homeContentPath, strings.NewReader(invalidBody))
	invalid.Header.Set("Authorization", "Bearer valid-test-token")
	invalidResponse := httptest.NewRecorder()
	mux.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("external homepage image path status=%d, want %d", invalidResponse.Code, http.StatusBadRequest)
	}

	clear := httptest.NewRequest(http.MethodPut, homeContentPath, strings.NewReader(`{"items":[]}`))
	clear.Header.Set("Authorization", "Bearer valid-test-token")
	cleared := httptest.NewRecorder()
	mux.ServeHTTP(cleared, clear)
	if cleared.Code != http.StatusOK || !strings.Contains(cleared.Body.String(), `"items":[]`) {
		t.Fatalf("clearing homepage content status=%d body=%s", cleared.Code, cleared.Body.String())
	}
}

func TestHomepageNavigationRequiresAdminAndAcceptsInternalLinksOnly(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(homeNavigationPath, homeNavigation(db))
	body := `{"items":[{"id":"parfums","label":"Parfums","href":"/catalogue?cat=parfum"}]}`
	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodPut, homeNavigationPath, strings.NewReader(body)))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized navigation update status=%d", unauthorized.Code)
	}

	save := httptest.NewRequest(http.MethodPut, homeNavigationPath, strings.NewReader(body))
	save.Header.Set("Authorization", "Bearer valid-test-token")
	saved := httptest.NewRecorder()
	mux.ServeHTTP(saved, save)
	if saved.Code != http.StatusOK || !strings.Contains(saved.Body.String(), "/catalogue?cat=parfum") {
		t.Fatalf("navigation save status=%d body=%s", saved.Code, saved.Body.String())
	}
	read := httptest.NewRecorder()
	mux.ServeHTTP(read, httptest.NewRequest(http.MethodGet, homeNavigationPath, nil))
	if read.Code != http.StatusOK || !strings.Contains(read.Body.String(), `"label":"Parfums"`) {
		t.Fatalf("public navigation read status=%d body=%s", read.Code, read.Body.String())
	}

	for _, invalidHref := range []string{"https://example.com", "//example.com", "/catalogue/../admin"} {
		invalidBody := `{"items":[{"id":"bad","label":"External","href":"` + invalidHref + `"}]}`
		request := httptest.NewRequest(http.MethodPut, homeNavigationPath, strings.NewReader(invalidBody))
		request.Header.Set("Authorization", "Bearer valid-test-token")
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Errorf("unsafe path %q status=%d, want %d", invalidHref, response.Code, http.StatusBadRequest)
		}
	}
}

func TestAdminConfigSupportsPersistentReadWriteAndReset(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(adminConfigPath, adminConfig(db))

	initial := httptest.NewRecorder()
	mux.ServeHTTP(initial, httptest.NewRequest(http.MethodGet, adminConfigPath+"promotions", nil))
	if initial.Code != http.StatusOK || !strings.Contains(initial.Body.String(), `"value":null`) {
		t.Fatalf("initial config response = %d, %s", initial.Code, initial.Body.String())
	}

	unauthorized := httptest.NewRequest(http.MethodPut, adminConfigPath+"promotions", strings.NewReader(`{"value":[]}`))
	unauthorizedResponse := httptest.NewRecorder()
	mux.ServeHTTP(unauthorizedResponse, unauthorized)
	if unauthorizedResponse.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized config update status = %d", unauthorizedResponse.Code)
	}

	update := httptest.NewRequest(http.MethodPut, adminConfigPath+"promotions", strings.NewReader(`{"value":[{"code":"WELCOME","value":10}]}`))
	update.Header.Set("Authorization", "Bearer valid-test-token")
	updated := httptest.NewRecorder()
	mux.ServeHTTP(updated, update)
	if updated.Code != http.StatusOK || !strings.Contains(updated.Body.String(), `"code":"WELCOME"`) {
		t.Fatalf("config update response = %d, %s", updated.Code, updated.Body.String())
	}

	read := httptest.NewRecorder()
	mux.ServeHTTP(read, httptest.NewRequest(http.MethodGet, adminConfigPath+"promotions", nil))
	if read.Code != http.StatusOK || !strings.Contains(read.Body.String(), `"code":"WELCOME"`) {
		t.Fatalf("persisted config response = %d, %s", read.Code, read.Body.String())
	}

	reset := httptest.NewRequest(http.MethodDelete, adminConfigPath+"promotions", nil)
	reset.Header.Set("Authorization", "Bearer valid-test-token")
	resetResponse := httptest.NewRecorder()
	mux.ServeHTTP(resetResponse, reset)
	if resetResponse.Code != http.StatusNoContent {
		t.Fatalf("config reset status = %d, %s", resetResponse.Code, resetResponse.Body.String())
	}

	threshold := httptest.NewRequest(http.MethodPut, adminConfigPath+"stock-low-threshold",
		strings.NewReader(`{"value":{"threshold":8}}`))
	threshold.Header.Set("Authorization", "Bearer valid-test-token")
	thresholdResponse := httptest.NewRecorder()
	mux.ServeHTTP(thresholdResponse, threshold)
	if thresholdResponse.Code != http.StatusOK || !strings.Contains(thresholdResponse.Body.String(), `"threshold":8`) {
		t.Fatalf("stock threshold config response = %d, %s", thresholdResponse.Code, thresholdResponse.Body.String())
	}
	thresholdRead := httptest.NewRecorder()
	mux.ServeHTTP(thresholdRead, httptest.NewRequest(http.MethodGet, adminConfigPath+"stock-low-threshold", nil))
	if thresholdRead.Code != http.StatusOK || !strings.Contains(thresholdRead.Body.String(), `"threshold":8`) {
		t.Fatalf("persisted stock threshold response = %d, %s", thresholdRead.Code, thresholdRead.Body.String())
	}

	// Supprimer le dernier élément d'une liste envoie un tableau vide: il doit être
	// accepté et relu tel quel, sinon la liste revient aux valeurs du code.
	emptied := httptest.NewRequest(http.MethodPut, adminConfigPath+"collections", strings.NewReader(`{"value":[]}`))
	emptied.Header.Set("Authorization", "Bearer valid-test-token")
	emptiedResponse := httptest.NewRecorder()
	mux.ServeHTTP(emptiedResponse, emptied)
	if emptiedResponse.Code != http.StatusOK {
		t.Fatalf("emptied list status = %d, %s", emptiedResponse.Code, emptiedResponse.Body.String())
	}
	readEmptied := httptest.NewRecorder()
	mux.ServeHTTP(readEmptied, httptest.NewRequest(http.MethodGet, adminConfigPath+"collections", nil))
	if !strings.Contains(readEmptied.Body.String(), `"value":[]`) {
		t.Fatalf("emptied list did not persist: %s", readEmptied.Body.String())
	}

	invalid := httptest.NewRequest(http.MethodPut, adminConfigPath+"promotions", strings.NewReader(`{"value":"not-an-object"}`))
	invalid.Header.Set("Authorization", "Bearer valid-test-token")
	invalidResponse := httptest.NewRecorder()
	mux.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("invalid config status = %d, %s", invalidResponse.Code, invalidResponse.Body.String())
	}
}

func TestCartSnapshotsArePrivateUntilAdminListsStaleCarts(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(cartsPath+"/", saveCart(db))
	mux.HandleFunc(abandonedCartsPath, abandonedCarts(db))
	cartID := "00000000-0000-4000-8000-000000000001"

	save := httptest.NewRequest(http.MethodPut, cartsPath+"/"+cartID,
		strings.NewReader(`{"items":[{"productId":"product-id","variantId":"50ml","qty":2}]}`))
	saved := httptest.NewRecorder()
	mux.ServeHTTP(saved, save)
	if saved.Code != http.StatusNoContent {
		t.Fatalf("cart save status=%d body=%s", saved.Code, saved.Body.String())
	}

	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, abandonedCartsPath, nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized abandoned cart list status=%d", unauthorized.Code)
	}
	if _, err := db.Exec(`UPDATE carts SET updated_at='2000-01-01T00:00:00Z' WHERE cart_id=?`, cartID); err != nil {
		t.Fatal(err)
	}
	list := httptest.NewRequest(http.MethodGet, abandonedCartsPath, nil)
	list.Header.Set("Authorization", "Bearer valid-test-token")
	listed := httptest.NewRecorder()
	mux.ServeHTTP(listed, list)
	var page struct {
		Items []abandonedCart `json:"items"`
		Total int             `json:"total"`
	}
	if listed.Code != http.StatusOK || json.Unmarshal(listed.Body.Bytes(), &page) != nil {
		t.Fatalf("abandoned cart list status=%d body=%s", listed.Code, listed.Body.String())
	}
	if page.Total != 1 || len(page.Items) != 1 || page.Items[0].Items[0].Quantity != 2 {
		t.Fatalf("unexpected abandoned cart page: %s", listed.Body.String())
	}

	clear := httptest.NewRequest(http.MethodPut, cartsPath+"/"+cartID, strings.NewReader(`{"items":[]}`))
	cleared := httptest.NewRecorder()
	mux.ServeHTTP(cleared, clear)
	if cleared.Code != http.StatusNoContent {
		t.Fatalf("cart clear status=%d body=%s", cleared.Code, cleared.Body.String())
	}
	list.Header.Set("Authorization", "Bearer valid-test-token")
	listed = httptest.NewRecorder()
	mux.ServeHTTP(listed, list)
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), `"total":0`) {
		t.Fatalf("cleared cart remained abandoned: status=%d body=%s", listed.Code, listed.Body.String())
	}
}

func TestCartRetentionRemovesOnlySnapshotsOlderThanNinetyDays(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, row := range []struct {
		id        string
		updatedAt string
	}{
		{"expired-active", "2000-01-01T00:00:00Z"},
		{"expired-converted", "2000-01-01T00:00:00Z"},
		{"recent-active", "2999-01-01T00:00:00Z"},
	} {
		if _, err := db.Exec(`INSERT INTO carts(cart_id,items_json,status,created_at,updated_at)
			VALUES(?,'[]','active',?,?)`, row.id, row.updatedAt, row.updatedAt); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`UPDATE carts SET status='converted' WHERE cart_id='expired-converted'`); err != nil {
		t.Fatal(err)
	}
	if err := purgeExpiredCarts(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	var remaining int
	if err := db.QueryRow(`SELECT count(*) FROM carts`).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 1 {
		t.Fatalf("cart retention left %d rows, want only the recent snapshot", remaining)
	}
}

func TestProductCRUDRequiresAdminForWrites(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))

	initialList := httptest.NewRecorder()
	mux.ServeHTTP(initialList, httptest.NewRequest(http.MethodGet, productPath, nil))
	if initialList.Code != http.StatusOK || !strings.Contains(initialList.Body.String(), `"total":0`) {
		t.Fatalf("initial product list status=%d body=%s", initialList.Code, initialList.Body.String())
	}

	createBody := `{"id":"demo-product","name":"Real record","brand":"Rosera","category":"soin","price":15000,"oldPrice":18000,"rating":4.5,"reviews":12,"stock":3,"active":true,"tint":["#fff","#000"],"seoTitle":"Produit SEO","seoDescription":"Description SEO","images":["/images/produit.webp"],"highlights":["Hydratant"],"ingredients":"Aqua","usage":"Appliquer le matin","story":[{"image":"/images/story.webp","alt":"Produit","title":"Le rituel","text":"Un texte de présentation."}],"variants":[{"id":"50ml","label":"50 ml","price":15000,"oldPrice":18000,"stock":3}],"collection":"rituel-clair"}`
	unauthorized := httptest.NewRequest(http.MethodPost, productPath, strings.NewReader(createBody))
	unauthorizedResponse := httptest.NewRecorder()
	mux.ServeHTTP(unauthorizedResponse, unauthorized)
	if unauthorizedResponse.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized create status = %d, want %d", unauthorizedResponse.Code, http.StatusUnauthorized)
	}

	create := httptest.NewRequest(http.MethodPost, productPath, strings.NewReader(createBody))
	create.Header.Set("Authorization", "Bearer valid-test-token")
	createResponse := httptest.NewRecorder()
	mux.ServeHTTP(createResponse, create)
	if createResponse.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", createResponse.Code, createResponse.Body.String())
	}

	list := httptest.NewRequest(http.MethodGet, productPath, nil)
	listResponse := httptest.NewRecorder()
	mux.ServeHTTP(listResponse, list)
	var result struct {
		Items []map[string]any `json:"items"`
		Total int              `json:"total"`
	}
	if err := json.Unmarshal(listResponse.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 || result.Items[0]["id"] != "demo-product" {
		t.Fatalf("unexpected catalog response: %s", listResponse.Body.String())
	}

	updateBody := `{"id":"demo-product","name":"Updated record","brand":"Rosera","category":"soin","price":18000,"oldPrice":20000,"rating":4.7,"reviews":18,"stock":2,"active":true,"tint":["#123456","#abcdef"],"seoTitle":"SEO updated","seoDescription":"Résumé actualisé","images":["/images/updated.webp"],"highlights":["Nourrissant","Confort"],"ingredients":"Aqua, Glycerin","usage":"Appliquer le soir","story":[{"image":"/images/updated-story.webp","alt":"Soin illustré","title":"La formule","text":"Un nouveau texte."}],"variants":[{"id":"100ml","label":"100 ml","price":18000,"oldPrice":20000,"stock":2}],"collection":"peau-nue"}`
	update := httptest.NewRequest(http.MethodPut, productPath+"/demo-product", strings.NewReader(updateBody))
	update.Header.Set("Authorization", "Bearer valid-test-token")
	updateResponse := httptest.NewRecorder()
	mux.ServeHTTP(updateResponse, update)
	if updateResponse.Code != http.StatusOK {
		t.Fatalf("update status = %d, response %s", updateResponse.Code, updateResponse.Body.String())
	}
	var updated map[string]any
	if err := json.Unmarshal(updateResponse.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	variants, ok := updated["variants"].([]any)
	if !ok || len(variants) != 1 {
		t.Fatalf("variant fields were not preserved: %s", updateResponse.Body.String())
	}
	variant, ok := variants[0].(map[string]any)
	if !ok || variant["oldPrice"] != float64(20000) || variant["stock"] != float64(2) ||
		updated["seoTitle"] != "SEO updated" || updated["seoDescription"] != "Résumé actualisé" ||
		updated["images"].([]any)[0] != "/images/updated.webp" ||
		updated["story"].([]any)[0].(map[string]any)["text"] != "Un nouveau texte." ||
		updated["collection"] != "peau-nue" || updated["active"] != true {
		t.Fatalf("product fields were not round-tripped: %s", updateResponse.Body.String())
	}
	updatedList := httptest.NewRecorder()
	mux.ServeHTTP(updatedList, httptest.NewRequest(http.MethodGet, productPath, nil))
	if !strings.Contains(updatedList.Body.String(), `"name":"Updated record"`) {
		t.Fatalf("product update left stale catalog cache: %s", updatedList.Body.String())
	}

	remove := httptest.NewRequest(http.MethodDelete, productPath+"/demo-product", nil)
	remove.Header.Set("Authorization", "Bearer valid-test-token")
	removeResponse := httptest.NewRecorder()
	mux.ServeHTTP(removeResponse, remove)
	if removeResponse.Code != http.StatusNoContent {
		t.Fatalf("archive status = %d, response %s", removeResponse.Code, removeResponse.Body.String())
	}

	archivedList := httptest.NewRequest(http.MethodGet, productPath, nil)
	archivedResponse := httptest.NewRecorder()
	mux.ServeHTTP(archivedResponse, archivedList)
	if strings.Contains(archivedResponse.Body.String(), "demo-product") {
		t.Fatalf("archived product leaked into public catalog: %s", archivedResponse.Body.String())
	}
	adminArchived := httptest.NewRequest(http.MethodGet, productPath+"?all=true", nil)
	adminArchived.Header.Set("Authorization", "Bearer valid-test-token")
	adminArchivedResponse := httptest.NewRecorder()
	mux.ServeHTTP(adminArchivedResponse, adminArchived)
	if !strings.Contains(adminArchivedResponse.Body.String(), `"active":false`) {
		t.Fatalf("admin catalog did not expose the archived status: %s", adminArchivedResponse.Body.String())
	}
}

func TestProductsPaginationFieldsAndETag(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, product := range []struct {
		id, name, image string
	}{
		{"alpha", "Alpha", "/imgs/alpha.webp"},
		{"beta", "Beta", "/imgs/beta.webp"},
		{"gamma", "Gamma", "/imgs/gamma.webp"},
	} {
		payload := `{"id":"` + product.id + `","name":"` + product.name +
			`","images":["` + product.image + `","/imgs/extra.webp"]}`
		if _, err := db.Exec(`INSERT INTO products(id,name,price,active,payload_json) VALUES(?,?,1000,1,?)`,
			product.id, product.name, payload); err != nil {
			t.Fatal(err)
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc(productPath, products(db))
	request := httptest.NewRequest(http.MethodGet, productPath+"?page=2&limit=1&fields=id,name,slug,thumbnail", nil)
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("page status=%d body=%s", response.Code, response.Body.String())
	}
	var result struct {
		Items   []map[string]json.RawMessage `json:"items"`
		Total   int                          `json:"total"`
		Page    int                          `json:"page"`
		Limit   int                          `json:"limit"`
		HasMore bool                         `json:"hasMore"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 3 || result.Page != 2 || result.Limit != 1 || !result.HasMore || len(result.Items) != 1 {
		t.Fatalf("unexpected pagination metadata: %s", response.Body.String())
	}
	item := result.Items[0]
	if string(item["id"]) != `"beta"` || string(item["slug"]) != `"beta"` ||
		string(item["thumbnail"]) != `"/imgs/beta.webp"` || string(item["name"]) != `"Beta"` || len(item) != 4 {
		t.Fatalf("unexpected projected product: %s", response.Body.String())
	}
	etag := response.Header().Get("ETag")
	if etag == "" || !strings.Contains(response.Header().Get("Cache-Control"), "max-age=60") {
		t.Fatalf("missing cache headers: %v", response.Header())
	}

	conditional := httptest.NewRequest(http.MethodGet, productPath+"?page=2&limit=1&fields=id,name,slug,thumbnail", nil)
	conditional.Header.Set("If-None-Match", etag)
	notModified := httptest.NewRecorder()
	mux.ServeHTTP(notModified, conditional)
	if notModified.Code != http.StatusNotModified || notModified.Body.Len() != 0 {
		t.Fatalf("conditional response status=%d body=%s", notModified.Code, notModified.Body.String())
	}

	invalid := httptest.NewRecorder()
	mux.ServeHTTP(invalid, httptest.NewRequest(http.MethodGet, productPath+"?fields=id,unknown", nil))
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("unknown field status=%d body=%s", invalid.Code, invalid.Body.String())
	}
}

func TestHomepageProductViewSelectsDisplayedGroups(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	records := []struct {
		id, name, category string
		bestSeller         bool
	}{
		{"a1", "A product", "parfum", false},
		{"a2", "B product", "parfum", false},
		{"a3", "C product", "parfum", false},
		{"a4", "D product", "parfum", false},
		{"a5", "E product", "parfum", false},
		{"a6", "F product", "parfum", false},
		{"a7", "G product", "parfum", false},
		{"a8", "H product", "parfum", false},
		{"best", "Middle best seller", "soin", true},
		{"makeup", "Makeup item", "maquillage", false},
		{"other", "Z other item", "soin", false},
	}
	for _, product := range records {
		payload, err := json.Marshal(map[string]any{
			"id": product.id, "name": product.name, "category": product.category,
			"isBestSeller": product.bestSeller, "images": []string{"/imgs/" + product.id + ".webp"},
			"description": strings.Repeat("long product description ", 100),
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO products(id,name,price,active,payload_json) VALUES(?,?,1000,1,?)`,
			product.id, product.name, string(payload)); err != nil {
			t.Fatal(err)
		}
	}

	mux := http.NewServeMux()
	mux.HandleFunc(productPath, products(db))
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet,
		productPath+"?view=home&limit=6&fields=id,name,thumbnail", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("homepage products status=%d body=%s", response.Code, response.Body.String())
	}
	var result struct {
		Items   []map[string]json.RawMessage `json:"items"`
		Total   int                          `json:"total"`
		Limit   int                          `json:"limit"`
		HasMore bool                         `json:"hasMore"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 10 || result.Limit != 6 || !result.HasMore || len(result.Items) != 6 {
		t.Fatalf("homepage returned %d of %d products, want 6 of 10: %s",
			len(result.Items), result.Total, response.Body.String())
	}
	for _, item := range result.Items {
		if len(item) != 3 || len(item["description"]) != 0 || len(item["images"]) != 0 {
			t.Fatalf("homepage returned unrequested product fields: %s", response.Body.String())
		}
		var id string
		if err := json.Unmarshal(item["id"], &id); err != nil {
			t.Fatal(err)
		}
		if id == "other" {
			t.Fatalf("unrendered product was included: %s", response.Body.String())
		}
	}
	if response.Body.Len() >= 2_000 {
		t.Fatalf("projected homepage response is unexpectedly large: %d bytes", response.Body.Len())
	}

	invalidPage := httptest.NewRecorder()
	mux.ServeHTTP(invalidPage, httptest.NewRequest(http.MethodGet,
		productPath+"?view=home&page=2&limit=6&fields=id", nil))
	if invalidPage.Code != http.StatusBadRequest {
		t.Fatalf("homepage page status=%d, want %d", invalidPage.Code, http.StatusBadRequest)
	}
}

func TestBulkDeleteProductsRemovesRelatedDataAndPreservesOrderHistory(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/bulk-delete", deleteProducts(db))
	for _, id := range []string{"remove-one", "remove-two", "keep", "historic", "protected"} {
		if _, err := db.Exec(`INSERT INTO products(id,name,price,payload_json) VALUES(?,?,1000,'{}')`, id, id); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"remove-one", "remove-two"} {
		if _, err := db.Exec(`INSERT INTO product_variants(id,product_id,label,price,payload_json) VALUES(?,?,?,1000,'{}')`, "variant-"+id, id, "Standard"); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO product_costs(product_id,cost_eur_cents,margin_rate) VALUES(?,100,20)`, id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO stock_movements(id,product_id,quantity,reason) VALUES(?,?,1,'réception')`, "movement-"+id, id); err != nil {
			t.Fatal(err)
		}
	}
	cartItems := `[{"productId":"remove-one","variantId":"","shade":"","qty":1},{"productId":"keep","variantId":"","shade":"","qty":1}]`
	if _, err := db.Exec(`INSERT INTO carts(cart_id,items_json,status,created_at,updated_at) VALUES('cart-1',?,'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, cartItems); err != nil {
		t.Fatal(err)
	}

	request := func(ids []string, authenticated bool) *httptest.ResponseRecorder {
		t.Helper()
		body, err := json.Marshal(map[string][]string{"ids": ids})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, productPath+"/bulk-delete", strings.NewReader(string(body)))
		if authenticated {
			req.Header.Set("Authorization", "Bearer valid-test-token")
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	if response := request([]string{"remove-one"}, false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized delete status=%d, want %d", response.Code, http.StatusUnauthorized)
	}
	if response := request([]string{"remove-one", "remove-two"}, true); response.Code != http.StatusOK {
		t.Fatalf("bulk delete status=%d body=%s", response.Code, response.Body.String())
	}
	for _, table := range []string{"products", "product_variants", "product_costs", "stock_movements"} {
		var remaining int
		column := "product_id"
		if table == "products" {
			column = "id"
		}
		if err := db.QueryRow(`SELECT COUNT(*) FROM ` + table + ` WHERE ` + column + ` IN ('remove-one','remove-two')`).Scan(&remaining); err != nil {
			t.Fatal(err)
		}
		if remaining != 0 {
			t.Errorf("%s still has %d related records", table, remaining)
		}
	}
	var cart string
	if err := db.QueryRow(`SELECT items_json FROM carts WHERE cart_id='cart-1'`).Scan(&cart); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(cart, "remove-one") || !strings.Contains(cart, `"productId":"keep"`) {
		t.Fatalf("active cart was not cleaned without losing unrelated items: %s", cart)
	}

	if _, err := db.Exec(`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
		VALUES('order-1','R-1','confirmee','XOF',1000,1000,'{}','{}',CURRENT_TIMESTAMP)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,payload_json)
		VALUES('order-1','historic','Historic',1,1000,'{}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO stock_movements(id,product_id,quantity,reason) VALUES('movement-protected','protected',1,'réception')`); err != nil {
		t.Fatal(err)
	}
	blocked := request([]string{"historic", "protected"}, true)
	if blocked.Code != http.StatusConflict {
		t.Fatalf("delete with order history status=%d body=%s", blocked.Code, blocked.Body.String())
	}
	for _, id := range []string{"historic", "protected"} {
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM products WHERE id=?`, id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Errorf("product %s was partially deleted despite transaction conflict", id)
		}
	}
}

func TestBrandCRUDKeepsProductBrandNamesSynchronized(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(brandPath, brands(db))
	mux.HandleFunc(brandPath+"/", brandByID(db))
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))

	createBrand := httptest.NewRequest(http.MethodPost, brandPath, strings.NewReader(`{"id":"maison-demo","name":"Maison Demo"}`))
	createBrand.Header.Set("Authorization", "Bearer valid-test-token")
	createdBrand := httptest.NewRecorder()
	mux.ServeHTTP(createdBrand, createBrand)
	if createdBrand.Code != http.StatusCreated {
		t.Fatalf("create brand status=%d body=%s", createdBrand.Code, createdBrand.Body.String())
	}

	createProduct := httptest.NewRequest(http.MethodPost, productPath, strings.NewReader(
		`{"id":"brand-linked-product","name":"Brand linked product","brand":"Maison Demo","category":"soin","price":15000,"tint":["#fff","#000"]}`,
	))
	createProduct.Header.Set("Authorization", "Bearer valid-test-token")
	createdProduct := httptest.NewRecorder()
	mux.ServeHTTP(createdProduct, createProduct)
	if createdProduct.Code != http.StatusCreated {
		t.Fatalf("create product status=%d body=%s", createdProduct.Code, createdProduct.Body.String())
	}

	updateBrand := httptest.NewRequest(http.MethodPut, brandPath+"/maison-demo", strings.NewReader(`{"name":"Maison Renommée"}`))
	updateBrand.Header.Set("Authorization", "Bearer valid-test-token")
	updatedBrand := httptest.NewRecorder()
	mux.ServeHTTP(updatedBrand, updateBrand)
	if updatedBrand.Code != http.StatusOK || !strings.Contains(updatedBrand.Body.String(), `"productCount":1`) {
		t.Fatalf("update brand status=%d body=%s", updatedBrand.Code, updatedBrand.Body.String())
	}

	getProduct := httptest.NewRecorder()
	mux.ServeHTTP(getProduct, httptest.NewRequest(http.MethodGet, productPath+"/brand-linked-product", nil))
	if getProduct.Code != http.StatusOK || !strings.Contains(getProduct.Body.String(), `"brand":"Maison Renommée"`) {
		t.Fatalf("renamed brand was not synchronized to product: status=%d body=%s", getProduct.Code, getProduct.Body.String())
	}

	deleteUsedBrand := httptest.NewRequest(http.MethodDelete, brandPath+"/maison-demo", nil)
	deleteUsedBrand.Header.Set("Authorization", "Bearer valid-test-token")
	deleteUsed := httptest.NewRecorder()
	mux.ServeHTTP(deleteUsed, deleteUsedBrand)
	if deleteUsed.Code != http.StatusConflict {
		t.Fatalf("delete brand with products status=%d, want %d", deleteUsed.Code, http.StatusConflict)
	}
}

func TestParseProductRejectsInvalidOptionalFields(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "negative old price", body: `{"id":"product","name":"Product","price":100,"oldPrice":-1}`},
		{name: "rating above five", body: `{"id":"product","name":"Product","price":100,"rating":5.1}`},
		{name: "negative variant old price", body: `{"id":"product","name":"Product","price":100,"variants":[{"id":"small","label":"Small","price":100,"oldPrice":-1}]}`},
		{name: "incomplete story", body: `{"id":"product","name":"Product","price":100,"story":[{"image":"","text":"Story"}]}`},
		{name: "more than four images", body: `{"id":"product","name":"Product","price":100,"images":["/a.jpg","/b.jpg","/c.jpg","/d.jpg","/e.jpg"]}`},
		{name: "shade without a name", body: `{"id":"shade","name":"Shade","price":100,"parentProductId":"parent","shadeColor":"#abcdef"}`},
		{name: "shade without a parent", body: `{"id":"shade","name":"Shade","price":100,"shadeLabel":"Corail","shadeColor":"#abcdef"}`},
		{name: "shade with its own id as parent", body: `{"id":"shade","name":"Shade","price":100,"parentProductId":"shade","shadeLabel":"Corail","shadeColor":"#abcdef"}`},
		{name: "invalid shade color", body: `{"id":"shade","name":"Shade","price":100,"parentProductId":"parent","shadeLabel":"Corail","shadeColor":"red"}`},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if _, _, err := parseProduct([]byte(test.body)); err == nil {
				t.Fatal("expected invalid product field to be rejected")
			}
		})
	}
}

func TestBulkShadeProductCanBeCreatedWithItsParentAndProtectsAssociations(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/bulk", bulkProducts(db))
	mux.HandleFunc(productPath+"/bulk-delete", deleteProducts(db))
	body := `{"mode":"creer","products":[
		{"id":"cream-corail","name":"Cream Blush - Corail","price":1000,"parentProductId":"cream-blush","shadeLabel":"Corail","shadeColor":"#d97565"},
		{"id":"cream-blush","name":"Cream Blush","price":1000}
	]}`
	request := httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusCreated {
		t.Fatalf("bulk create status=%d body=%s", response.Code, response.Body.String())
	}

	var parentID string
	if err := db.QueryRow(`SELECT json_extract(payload_json,'$.parentProductId') FROM products WHERE id='cream-corail'`).Scan(&parentID); err != nil {
		t.Fatal(err)
	}
	if parentID != "cream-blush" {
		t.Fatalf("shade parent id=%q, want cream-blush", parentID)
	}

	missingParent := httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(
		`{"mode":"creer","products":[{"id":"orphan-shade","name":"Orphan Shade","price":1000,"parentProductId":"absent-parent","shadeLabel":"Corail","shadeColor":"#d97565"}]}`,
	))
	missingParent.Header.Set("Authorization", "Bearer valid-test-token")
	missingParentResponse := httptest.NewRecorder()
	mux.ServeHTTP(missingParentResponse, missingParent)
	if missingParentResponse.Code != http.StatusBadRequest {
		t.Fatalf("missing parent status=%d body=%s, want %d", missingParentResponse.Code, missingParentResponse.Body.String(), http.StatusBadRequest)
	}

	remove := httptest.NewRequest(http.MethodPost, productPath+"/bulk-delete", strings.NewReader(`{"ids":["cream-blush"]}`))
	remove.Header.Set("Authorization", "Bearer valid-test-token")
	removeResponse := httptest.NewRecorder()
	mux.ServeHTTP(removeResponse, remove)
	if removeResponse.Code != http.StatusConflict {
		t.Fatalf("delete parent with a shade status=%d body=%s, want %d", removeResponse.Code, removeResponse.Body.String(), http.StatusConflict)
	}
}

func TestParseProductAllowsOptionalDescriptionAndFourImages(t *testing.T) {
	raw, input, err := parseProduct([]byte(`{"id":"product","name":"Product","price":100,"images":["/a.jpg","/b.jpg","/c.jpg","/d.jpg"]}`))
	if err != nil {
		t.Fatalf("valid product with four images and no description rejected: %v", err)
	}
	if len(input.Images) != 4 || !strings.Contains(string(raw), `"images":["/a.jpg","/b.jpg","/c.jpg","/d.jpg"]`) {
		t.Fatalf("four images were not preserved: %s", raw)
	}
}

func TestBulkProductCreateIsAtomicAndRequiresAdmin(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/bulk", bulkProducts(db))

	body := `[{"id":"product-one","name":"Product one","brand":"Brand","category":"soin","price":15000},{"id":"product-two","name":"Product two","brand":"Brand","category":"soin","price":20000}]`
	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(body)))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized import status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	create := httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(body))
	create.Header.Set("Authorization", "Bearer valid-test-token")
	created := httptest.NewRecorder()
	mux.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		t.Fatalf("bulk create status = %d, response %s", created.Code, created.Body.String())
	}

	conflictingBody := `[{"id":"product-three","name":"Product three","price":1000},{"id":"product-one","name":"Duplicate","price":1000}]`
	conflict := httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(conflictingBody))
	conflict.Header.Set("Authorization", "Bearer valid-test-token")
	conflictResponse := httptest.NewRecorder()
	mux.ServeHTTP(conflictResponse, conflict)
	if conflictResponse.Code != http.StatusConflict {
		t.Fatalf("conflicting import status = %d, response %s", conflictResponse.Code, conflictResponse.Body.String())
	}

	var count int
	if err := db.QueryRow(`SELECT count(*) FROM products`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("failed import left partial records: got %d products, want 2", count)
	}
}

func TestStockAdjustmentRequiresAdminAndRecordsHistory(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))
	mux.HandleFunc(stockMovementsPath, stockMovements(db))

	create := httptest.NewRequest(http.MethodPost, productPath, strings.NewReader(
		`{"id":"tracked","name":"Tracked product","price":15000,"stock":3}`))
	create.Header.Set("Authorization", "Bearer valid-test-token")
	created := httptest.NewRecorder()
	mux.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", created.Code, created.Body.String())
	}

	unauthorized := httptest.NewRequest(http.MethodPatch, productPath+"/tracked/stock", strings.NewReader(
		`{"stock":5,"reason":"inventory count"}`))
	unauthorizedResponse := httptest.NewRecorder()
	mux.ServeHTTP(unauthorizedResponse, unauthorized)
	if unauthorizedResponse.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized adjustment status = %d, want %d", unauthorizedResponse.Code, http.StatusUnauthorized)
	}

	adjust := httptest.NewRequest(http.MethodPatch, productPath+"/tracked/stock", strings.NewReader(
		`{"stock":5,"reason":"inventory count"}`))
	adjust.Header.Set("Authorization", "Bearer valid-test-token")
	adjusted := httptest.NewRecorder()
	mux.ServeHTTP(adjusted, adjust)
	if adjusted.Code != http.StatusOK {
		t.Fatalf("adjustment status = %d, response %s", adjusted.Code, adjusted.Body.String())
	}
	var product map[string]any
	if err := json.Unmarshal(adjusted.Body.Bytes(), &product); err != nil {
		t.Fatal(err)
	}
	if product["stock"] != float64(5) {
		t.Fatalf("adjusted product stock = %v, want 5", product["stock"])
	}

	historyRequest := httptest.NewRequest(http.MethodGet, stockMovementsPath+"?productId=tracked", nil)
	historyRequest.Header.Set("Authorization", "Bearer valid-test-token")
	historyResponse := httptest.NewRecorder()
	mux.ServeHTTP(historyResponse, historyRequest)
	if historyResponse.Code != http.StatusOK {
		t.Fatalf("history status = %d, response %s", historyResponse.Code, historyResponse.Body.String())
	}
	var history struct {
		Items []stockMovement `json:"items"`
		Total int             `json:"total"`
	}
	if err := json.Unmarshal(historyResponse.Body.Bytes(), &history); err != nil {
		t.Fatal(err)
	}
	if history.Total != 1 || len(history.Items) != 1 || history.Items[0].Quantity != 2 ||
		history.Items[0].Reason != "inventory count" || history.Items[0].ProductName != "Tracked product" ||
		history.Items[0].UnitCost != nil || history.Items[0].Currency != "XOF" {
		t.Fatalf("unexpected stock history: %s", historyResponse.Body.String())
	}
	if _, err := db.Exec(`INSERT INTO stock_movements(id,product_id,quantity,reason,unit_cost,currency)
		VALUES('purchase-cost-movement','tracked',1,'purchase-order:test',1234,'EUR')`); err != nil {
		t.Fatal(err)
	}
	costRequest := httptest.NewRequest(http.MethodGet, stockMovementsPath+"?productId=tracked", nil)
	costRequest.Header.Set("Authorization", "Bearer valid-test-token")
	costResponse := httptest.NewRecorder()
	mux.ServeHTTP(costResponse, costRequest)
	if costResponse.Code != http.StatusOK {
		t.Fatalf("cost history status = %d, response %s", costResponse.Code, costResponse.Body.String())
	}
	if err := json.Unmarshal(costResponse.Body.Bytes(), &history); err != nil {
		t.Fatal(err)
	}
	if history.Total != 2 || len(history.Items) != 2 ||
		history.Items[0].UnitCost == nil || *history.Items[0].UnitCost != 1234 ||
		history.Items[0].Currency != "EUR" {
		t.Fatalf("purchase cost missing from stock history: %s", costResponse.Body.String())
	}
	var auditCount int
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='stock-adjusted' AND resource_id='tracked'`).Scan(&auditCount); err != nil {
		t.Fatal(err)
	}
	if auditCount != 1 {
		t.Fatalf("stock adjustment audit records = %d, want 1", auditCount)
	}
}

func TestVariantStockAdjustmentSynchronizesProductPayload(t *testing.T) {
	testAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mux := http.NewServeMux()
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))
	mux.HandleFunc(stockMovementsPath, stockMovements(db))

	body := `{"id":"variant-product","name":"Variant product","price":15000,"variants":[{"id":"small","label":"Small","price":15000,"stock":2}]}`
	create := httptest.NewRequest(http.MethodPost, productPath, strings.NewReader(body))
	create.Header.Set("Authorization", "Bearer valid-test-token")
	created := httptest.NewRecorder()
	mux.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", created.Code, created.Body.String())
	}

	adjust := httptest.NewRequest(http.MethodPatch, productPath+"/variant-product/stock", strings.NewReader(
		`{"variantId":"small","stock":4,"reason":"received shipment"}`))
	adjust.Header.Set("Authorization", "Bearer valid-test-token")
	adjusted := httptest.NewRecorder()
	mux.ServeHTTP(adjusted, adjust)
	if adjusted.Code != http.StatusOK {
		t.Fatalf("adjustment status = %d, response %s", adjusted.Code, adjusted.Body.String())
	}
	var product struct {
		Stock    int `json:"stock"`
		Variants []struct {
			ID    string `json:"id"`
			Stock int    `json:"stock"`
		} `json:"variants"`
	}
	if err := json.Unmarshal(adjusted.Body.Bytes(), &product); err != nil {
		t.Fatal(err)
	}
	if product.Stock != 4 || len(product.Variants) != 1 ||
		product.Variants[0].ID != "small" || product.Variants[0].Stock != 4 {
		t.Fatalf("product and variant stock are not synchronized: %s", adjusted.Body.String())
	}
}

// Le catalogue doit pouvoir être réimporté après correction, sans supprimer
// d'abord : c'est tout l'intérêt d'un export/réimport.
func TestBulkReplaceUpdatesExistingProducts(t *testing.T) {
	testAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	mux := http.NewServeMux()
	mux.HandleFunc(productPath+"/bulk", bulkProducts(db))

	envoyer := func(corps string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, productPath+"/bulk", strings.NewReader(corps))
		request.Header.Set("Authorization", "Bearer valid-test-token")
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		return response
	}

	const depart = `[{"id":"oud-satin","name":"Oud Satin","brand":"Rosera","category":"parfum","subcategory":"femme","type":"edp","price":45000,"description":"Un sillage ambré et profond, tenace.","tint":["#111111","#222222"],"shades":["#b5626b","#8e2c3a"],"rating":0,"reviews":0,"variants":[{"id":"v1","label":"50 ml","price":45000,"stock":4},{"id":"v2","label":"100 ml","price":72000,"stock":2}]}]`
	creation := envoyer(depart)
	if creation.Code != http.StatusCreated && creation.Code != http.StatusOK {
		t.Fatalf("premier import = %d", creation.Code)
	}
	var payloadInitial string
	if err := db.QueryRow(`SELECT payload_json FROM products WHERE id='oud-satin'`).Scan(&payloadInitial); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(payloadInitial, `"shades":["#b5626b","#8e2c3a"]`) {
		t.Fatalf("teintes absentes du produit créé : %s", payloadInitial)
	}

	// Sans mode, l'ancien comportement : un identifiant connu est refusé.
	if code := envoyer(depart).Code; code != http.StatusConflict {
		t.Fatalf("réimport sans mode = %d, want 409", code)
	}

	const corrige = `{"mode":"remplacer","products":[{"id":"oud-satin","name":"Oud Satin Intense","brand":"Rosera","category":"parfum","subcategory":"femme","type":"edp","price":49000,"description":"Un sillage ambré et profond, tenace.","tint":["#111111","#222222"],"shades":["#c46a5a"],"rating":0,"reviews":0,"variants":[{"id":"v1","label":"50 ml","price":49000,"stock":9}]}]}`
	if code := envoyer(corrige).Code; code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("réimport en remplacement = %d", code)
	}

	var nom, payload string
	var prix int64
	if err := db.QueryRow(`SELECT name, price, payload_json FROM products WHERE id='oud-satin'`).Scan(&nom, &prix, &payload); err != nil {
		t.Fatal(err)
	}
	if nom != "Oud Satin Intense" || prix != 49000 {
		t.Fatalf("produit non mis à jour : %q à %d", nom, prix)
	}
	var produit map[string]any
	if err := json.Unmarshal([]byte(payload), &produit); err != nil {
		t.Fatal(err)
	}
	teintes, ok := produit["shades"].([]any)
	if !ok || len(teintes) != 1 || teintes[0] != "#c46a5a" {
		t.Fatalf("teintes non rattachées au produit après la mise à jour : %s", payload)
	}
	var doublons int
	if err := db.QueryRow(`SELECT COUNT(*) FROM products WHERE id='oud-satin'`).Scan(&doublons); err != nil {
		t.Fatal(err)
	}
	if doublons != 1 {
		t.Fatalf("%d lignes pour un seul identifiant", doublons)
	}
	// La contenance retirée du fichier doit disparaître.
	var variantes int
	if err := db.QueryRow(`SELECT COUNT(*) FROM product_variants WHERE product_id='oud-satin'`).Scan(&variantes); err != nil {
		t.Fatal(err)
	}
	if variantes != 1 {
		t.Fatalf("%d contenances, want 1 : la variante retirée n'a pas été supprimée", variantes)
	}
}
