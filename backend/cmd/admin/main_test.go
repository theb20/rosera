package main

import (
	"encoding/csv"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/mailer"
)

func TestEmailTemplateCatalogueRequiresAdminAndListsEmbeddedTemplates(t *testing.T) {
	testAdminAuth(t)
	handler := emailTemplatesHandler()

	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/email-templates", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/email-templates", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("authorized status = %d, response %s", response.Code, response.Body.String())
	}

	var result struct {
		Items []struct {
			ID         string `json:"id"`
			HTMLFile   string `json:"htmlFile"`
			TextFile   string `json:"textFile"`
			LayoutFile string `json:"layoutFile"`
			Category   string `json:"category"`
			Trigger    string `json:"trigger"`
			Recipient  string `json:"recipient"`
			Subject    string `json:"subject"`
		} `json:"items"`
		Total int `json:"total"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 18 || len(result.Items) != 18 {
		t.Fatalf("catalogue contains %d templates (total %d), want 18", len(result.Items), result.Total)
	}
	for _, item := range result.Items {
		if item.ID == "" || item.HTMLFile != item.ID+".html" ||
			item.TextFile != item.ID+".txt" || item.LayoutFile != item.ID+"-layout.html" ||
			item.Category == "" || item.Trigger == "" || item.Recipient == "" || item.Subject == "" {
			t.Errorf("incomplete or inconsistent template entry: %+v", item)
		}
	}

	writeRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates", nil)
	writeRequest.Header.Set("Authorization", "Bearer valid-test-token")
	writeResponse := httptest.NewRecorder()
	handler.ServeHTTP(writeResponse, writeRequest)
	if writeResponse.Code != http.StatusMethodNotAllowed {
		t.Fatalf("write status = %d, want %d", writeResponse.Code, http.StatusMethodNotAllowed)
	}
}

func TestEmailTemplateTestRequiresAdminAndQueuesRenderedSample(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("RESEND_API_KEY", "not-used-by-the-queue")
	t.Setenv("MAIL_SECRET", strings.Repeat("s", 32))
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	handler := emailTemplateTestHandler(db)

	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/bienvenue/test",
		strings.NewReader(`{"recipient":"awa@example.test"}`)))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized test-send status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	invalid := emailTemplateTestRequest(handler, "bienvenue", `{"recipient":"Awa <awa@example.test>"}`)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("display-name recipient status = %d, want %d", invalid.Code, http.StatusBadRequest)
	}

	response := emailTemplateTestRequest(handler, "bienvenue", `{"recipient":"Awa@Example.Test"}`)
	if response.Code != http.StatusAccepted {
		t.Fatalf("test-send status = %d, response %s", response.Code, response.Body.String())
	}
	var queued emailTestResult
	if err := json.Unmarshal(response.Body.Bytes(), &queued); err != nil {
		t.Fatal(err)
	}
	if queued.ID == "" || queued.Status != "en-attente" || queued.Recipient != "awa@example.test" ||
		queued.Template != "bienvenue" {
		t.Fatalf("unexpected queued test response: %+v", queued)
	}

	var recipient, subject, html, text, key string
	if err := db.QueryRow(`SELECT recipient,subject,html,text,idempotency_key FROM email_outbox WHERE id=?`,
		queued.ID).Scan(&recipient, &subject, &html, &text, &key); err != nil {
		t.Fatal(err)
	}
	if recipient != "awa@example.test" || !strings.HasPrefix(subject, "[TEST]") ||
		html == "" || text == "" || !strings.HasPrefix(key, "email-test:") {
		t.Fatalf("unexpected stored test email: recipient=%q subject=%q key=%q", recipient, subject, key)
	}

	statusRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/email-tests/"+queued.ID, nil)
	statusRequest.Header.Set("Authorization", "Bearer valid-test-token")
	statusRequest.SetPathValue("id", queued.ID)
	statusResponse := httptest.NewRecorder()
	emailTestStatusHandler(db).ServeHTTP(statusResponse, statusRequest)
	if statusResponse.Code != http.StatusOK {
		t.Fatalf("test status lookup = %d, response %s", statusResponse.Code, statusResponse.Body.String())
	}
	var status emailTestResult
	if err := json.Unmarshal(statusResponse.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if status.ID != queued.ID || status.Status != "en-attente" {
		t.Fatalf("status endpoint reported an unconfirmed send as complete: %+v", status)
	}

	unauthorizedStatus := httptest.NewRecorder()
	emailTestStatusHandler(db).ServeHTTP(unauthorizedStatus,
		httptest.NewRequest(http.MethodGet, "/v1/admin/email-tests/"+queued.ID, nil))
	if unauthorizedStatus.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized test status = %d, want %d", unauthorizedStatus.Code, http.StatusUnauthorized)
	}
}

func TestEmailTemplateTestRejectsMissingProviderSuppressedAddressAndRateLimit(t *testing.T) {
	testAdminAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	handler := emailTemplateTestHandler(db)

	t.Setenv("RESEND_API_KEY", "")
	if response := emailTemplateTestRequest(handler, "bienvenue", `{"recipient":"awa@example.test"}`); response.Code != http.StatusServiceUnavailable {
		t.Fatalf("missing provider status = %d, want %d", response.Code, http.StatusServiceUnavailable)
	}
	t.Setenv("RESEND_API_KEY", "configured-for-test")

	t.Setenv("MAIL_SECRET", "")
	if response := emailTemplateTestRequest(handler, "mot-de-passe-oublie", `{"recipient":"awa@example.test"}`); response.Code != http.StatusServiceUnavailable {
		t.Fatalf("missing encryption secret status = %d, want %d", response.Code, http.StatusServiceUnavailable)
	}

	if _, err := db.Exec(`INSERT INTO email_suppressions(email,reason,detail)
		VALUES('blocked@example.test','rebond','test')`); err != nil {
		t.Fatal(err)
	}
	if response := emailTemplateTestRequest(handler, "bienvenue", `{"recipient":"blocked@example.test"}`); response.Code != http.StatusConflict {
		t.Fatalf("suppressed recipient status = %d, want %d", response.Code, http.StatusConflict)
	}

	for range emailTestRecipientLimit {
		if response := emailTemplateTestRequest(handler, "bienvenue", `{"recipient":"awa@example.test"}`); response.Code != http.StatusAccepted {
			t.Fatalf("test-send before limit status = %d, response %s", response.Code, response.Body.String())
		}
	}
	if response := emailTemplateTestRequest(handler, "avis-publie", `{"recipient":"AWA@example.test"}`); response.Code != http.StatusTooManyRequests {
		t.Fatalf("rate-limited test-send status = %d, want %d", response.Code, http.StatusTooManyRequests)
	}
}

func TestPasswordResetTestEmailIsConfidentialAndHasOnlyAnInertLink(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("RESEND_API_KEY", "configured-for-test")
	t.Setenv("MAIL_SECRET", strings.Repeat("s", 32))
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	response := emailTemplateTestRequest(emailTemplateTestHandler(db), "mot-de-passe-oublie",
		`{"recipient":"awa@example.test"}`)
	if response.Code != http.StatusAccepted {
		t.Fatalf("password-reset test-send status = %d, response %s", response.Code, response.Body.String())
	}
	var html, text string
	if err := db.QueryRow(`SELECT html,text FROM email_outbox WHERE template='mot-de-passe-oublie'`).
		Scan(&html, &text); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(html, "rosera-encrypted:v1:") || !strings.HasPrefix(text, "rosera-encrypted:v1:") {
		t.Fatal("password-reset test email was not encrypted before entering the outbox")
	}
}

func TestEmailTestSamplesRenderEveryEmbeddedTemplate(t *testing.T) {
	templates, err := mailer.CatalogueGabarits()
	if err != nil {
		t.Fatal(err)
	}
	renderer := mailer.Nouveau(nil, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://example.test"}, mailer.Journal{}, nil)
	for _, template := range templates {
		message, err := exempleMessage(template, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://example.test"})
		if err != nil {
			t.Errorf("%s: build sample: %v", template.ID, err)
			continue
		}
		rendered, err := renderer.Rendre(message)
		if err != nil {
			t.Errorf("%s: render sample: %v", template.ID, err)
			continue
		}
		if rendered.HTML == "" || rendered.Texte == "" || !strings.Contains(rendered.Objet, "[TEST]") {
			t.Errorf("%s: incomplete test render: %+v", template.ID, rendered)
		}
		if template.ID == "mot-de-passe-oublie" &&
			!strings.Contains(rendered.HTML, "EXEMPLE-INUTILISABLE") {
			t.Error("password-reset test email must only contain an inert example link")
		}
	}
}

func emailTemplateTestRequest(handler http.Handler, templateID, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/"+templateID+"/test", strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer valid-test-token")
	request.SetPathValue("id", templateID)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func testAdminAuth(t *testing.T) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)
}

func TestAuditLogRequiresAdminAndListsPersistedEvents(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES('event-1','admin','stock-adjusted','stock','product-1','{"stock":4}','2026-03-01T10:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	handler := auditHandler(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/audit", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/audit?q=product-1", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("authorized status = %d, response %s", response.Code, response.Body.String())
	}
	var result struct {
		Items []AuditEvent `json:"items"`
		Total int          `json:"total"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 || len(result.Items) != 1 || result.Items[0].ID != "event-1" ||
		result.Items[0].ResourceID != "product-1" {
		t.Fatalf("unexpected audit response: %s", response.Body.String())
	}

	writeRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/audit", nil)
	writeRequest.Header.Set("Authorization", "Bearer valid-test-token")
	writeResponse := httptest.NewRecorder()
	handler.ServeHTTP(writeResponse, writeRequest)
	if writeResponse.Code != http.StatusMethodNotAllowed {
		t.Fatalf("write status = %d, want %d", writeResponse.Code, http.StatusMethodNotAllowed)
	}
}

func TestOrdersCSVExportRequiresAdminAndExportsRealRowsSafely(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, statement := range []string{
		`INSERT INTO products(id,name,price,payload_json) VALUES('csv-product','=2+2',100,'{"id":"csv-product","name":"=2+2","price":100}')`,
		`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
			VALUES('csv-order','=CMD()','en-attente','XOF',200,200,'{}','{}','2026-12-15T07:00:00Z')`,
		`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,payload_json)
			VALUES('csv-order','csv-product','=2+2',2,100,'{}')`,
	} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}

	handler := ordersCSV(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/reports/orders.csv", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized export status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}
	request := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/orders.csv", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export status=%d headers=%v body=%s", response.Code, response.Header(), response.Body.String())
	}
	records, err := csv.NewReader(strings.NewReader(response.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[1][0] != "'=CMD()" || records[1][5] != "'=2+2" ||
		records[1][7] != "2" || records[1][9] != "200" {
		t.Fatalf("unexpected CSV export: %#v", records)
	}
}

func TestOperationsCSVExportsKnownAdminResourcesAndNeutralizesFormulas(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO operations_records
		(resource,id,status,subject,data_json,created_at,updated_at)
		VALUES('returns','return-1','nouveau','=HYPERLINK("https://example.test")','{"message":"=2+2"}','2026-12-15T07:00:00Z','2026-12-15T07:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO expenses
		(id,category,description,amount,currency,occurred_at,status,created_at,updated_at)
		VALUES('expense-1','transport','Livraison fournisseur',12000,'XOF','2026-12-14T00:00:00Z','enregistre','2026-12-15T07:00:00Z','2026-12-15T07:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	handler := operationsCSV(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=returns", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized export status=%d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}
	invalid := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=users", nil)
	invalid.Header.Set("Authorization", "Bearer valid-test-token")
	invalidResponse := httptest.NewRecorder()
	handler.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("unsupported resource status=%d, want %d", invalidResponse.Code, http.StatusBadRequest)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=returns", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export status=%d headers=%v body=%s", response.Code, response.Header(), response.Body.String())
	}
	records, err := csv.NewReader(strings.NewReader(response.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[1][1] != "'=HYPERLINK(\"https://example.test\")" || !strings.Contains(records[1][5], `"message":"=2+2"`) {
		t.Fatalf("unexpected operations CSV export: %#v", records)
	}

	expenseRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=expenses", nil)
	expenseRequest.Header.Set("Authorization", "Bearer valid-test-token")
	expenseResponse := httptest.NewRecorder()
	handler.ServeHTTP(expenseResponse, expenseRequest)
	expenses, err := csv.NewReader(strings.NewReader(expenseResponse.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if expenseResponse.Code != http.StatusOK || len(expenses) != 2 ||
		expenses[1][1] != "Livraison fournisseur" || !strings.Contains(expenses[1][5], `"amount":12000`) {
		t.Fatalf("unexpected expense CSV export: status=%d records=%#v", expenseResponse.Code, expenses)
	}
}
