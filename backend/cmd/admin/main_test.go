package main

import (
	"context"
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
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	handler := emailTemplatesHandler(db)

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
			ID                 string `json:"id"`
			HTMLFile           string `json:"htmlFile"`
			TextFile           string `json:"textFile"`
			LayoutFile         string `json:"layoutFile"`
			Category           string `json:"category"`
			Trigger            string `json:"trigger"`
			Recipient          string `json:"recipient"`
			Subject            string `json:"subject"`
			AvailableVariables []struct {
				Tag         string `json:"tag"`
				Description string `json:"description"`
			} `json:"availableVariables"`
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
		tags := make(map[string]bool, len(item.AvailableVariables))
		for _, variable := range item.AvailableVariables {
			tags[variable.Tag] = variable.Description != ""
		}
		if item.ID == "" || item.HTMLFile != item.ID+".html" ||
			item.TextFile != item.ID+".txt" || item.LayoutFile != item.ID+"-layout.html" ||
			item.Category == "" || item.Trigger == "" || item.Recipient == "" || item.Subject == "" ||
			len(item.AvailableVariables) == 0 || !tags["{{.FirstName}}"] || !tags["{{.ShopName}}"] {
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

func TestEmbeddedCanvaCopyPublishesExplicitlyAndCanBeDisabled(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("RESEND_API_KEY", "test-resend-key")
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	request := func(handler http.Handler, method, id string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "/v1/admin/email-templates/"+id+"/canva", nil)
		req.Header.Set("Authorization", "Bearer valid-test-token")
		req.SetPathValue("id", id)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		return response
	}

	createdResponse := request(embeddedCanvaCopyHandler(db), http.MethodPost, "bienvenue")
	if createdResponse.Code != http.StatusCreated {
		t.Fatalf("create copy status=%d body=%s", createdResponse.Code, createdResponse.Body.String())
	}
	var created EmailTemplateRecord
	if err := json.Unmarshal(createdResponse.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if created.SourceTemplateID != "bienvenue" || created.Version != 1 {
		t.Fatalf("unexpected linked draft: %+v", created)
	}
	reusedResponse := request(embeddedCanvaCopyHandler(db), http.MethodPost, "bienvenue")
	var reused EmailTemplateRecord
	if reusedResponse.Code != http.StatusOK || json.Unmarshal(reusedResponse.Body.Bytes(), &reused) != nil ||
		reused.ID != created.ID {
		t.Fatalf("copy endpoint was not idempotent: status=%d body=%s", reusedResponse.Code, reusedResponse.Body.String())
	}

	publishHandler := publishCanvaOverrideHandler(db)
	if response := request(publishHandler, http.MethodPost, created.ID); response.Code != http.StatusConflict {
		t.Fatalf("empty Canva draft publish status=%d body=%s", response.Code, response.Body.String())
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	input := emailTemplateInput{
		Name: created.Name, Description: created.Description, Category: created.Category,
		Version: created.Version, Design: *created.Design,
	}
	updated, err := updateEmailTemplateContent(context.Background(), tx, created.ID, input,
		"canva-design-1", `<p>Bonjour {{.FirstName}}</p>`, `Bonjour {{.FirstName}}`)
	if err != nil {
		tx.Rollback()
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if updated.Version != 2 || !updated.HasCanvaHTML {
		t.Fatalf("import did not create an editable version: %+v", updated)
	}
	testResponse := emailTemplateTestRequest(emailTemplateTestHandler(db), created.ID,
		`{"recipient":"awa@example.test"}`)
	if testResponse.Code != http.StatusAccepted {
		t.Fatalf("linked Canva draft test status=%d body=%s", testResponse.Code, testResponse.Body.String())
	}
	var queued emailTestResult
	if err := json.Unmarshal(testResponse.Body.Bytes(), &queued); err != nil {
		t.Fatal(err)
	}
	var testHTML string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE id=?`, queued.ID).Scan(&testHTML); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(testHTML, "Bonjour Awa") {
		t.Fatalf("linked Canva draft test did not render its template variables: %s", testHTML)
	}

	publishedResponse := request(publishHandler, http.MethodPost, created.ID)
	var published EmailTemplateRecord
	if publishedResponse.Code != http.StatusOK ||
		json.Unmarshal(publishedResponse.Body.Bytes(), &published) != nil ||
		!published.IsActive || published.PublishedVersion != published.Version {
		t.Fatalf("publish status=%d body=%s", publishedResponse.Code, publishedResponse.Body.String())
	}

	listResponse := request(emailTemplatesHandler(db), http.MethodGet, "")
	if listResponse.Code != http.StatusOK {
		t.Fatalf("catalogue status=%d body=%s", listResponse.Code, listResponse.Body.String())
	}
	var listing struct {
		Items []EmailTemplateRecord `json:"items"`
	}
	if err := json.Unmarshal(listResponse.Body.Bytes(), &listing); err != nil {
		t.Fatal(err)
	}
	var linked *EmailTemplateRecord
	for i := range listing.Items {
		if listing.Items[i].ID == "bienvenue" {
			linked = &listing.Items[i]
			break
		}
		if listing.Items[i].ID == created.ID {
			t.Fatal("linked Canva draft should be presented under its embedded template only")
		}
	}
	if linked == nil || linked.CanvaTemplateID != created.ID || !linked.CanvaTemplateActive ||
		linked.CanvaPublishedVersion != 2 || !linked.CanvaTemplateHasHTML {
		t.Fatalf("embedded template did not expose its published Canva status: %+v", linked)
	}

	unpublishedResponse := request(unpublishCanvaOverrideHandler(db), http.MethodPost, created.ID)
	var unpublished EmailTemplateRecord
	if unpublishedResponse.Code != http.StatusOK ||
		json.Unmarshal(unpublishedResponse.Body.Bytes(), &unpublished) != nil ||
		unpublished.IsActive || unpublished.PublishedVersion != 2 {
		t.Fatalf("unpublish status=%d body=%s", unpublishedResponse.Code, unpublishedResponse.Body.String())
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

func TestCustomEmailTemplateLifecycleVersionsPreviewAndAuthorization(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("RESEND_API_KEY", "configured-for-test")
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	input := emailTemplateInput{
		Name: "Campagne bienvenue", Description: "Message de bienvenue", Category: "Marketing",
		Design: EmailDesign{
			Subject: "Bonjour {{.FirstName}}", Preheader: "Bienvenue chez ROSERA",
			Title: "Bienvenue", Body: "Texte avec <script>alert(1)</script>",
			ActionLabel: "Visiter la boutique", ActionURL: "/boutique",
			PrimaryColor: "#430608", BackgroundColor: "#FCE4E3",
		},
	}
	body, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}

	unauthorized := httptest.NewRecorder()
	emailTemplateCreateHandler(db).ServeHTTP(unauthorized,
		httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates", strings.NewReader(string(body))))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized create status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	createRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates", strings.NewReader(string(body)))
	createRequest.Header.Set("Authorization", "Bearer valid-test-token")
	createdResponse := httptest.NewRecorder()
	emailTemplateCreateHandler(db).ServeHTTP(createdResponse, createRequest)
	if createdResponse.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", createdResponse.Code, createdResponse.Body.String())
	}
	var created EmailTemplateRecord
	if err := json.Unmarshal(createdResponse.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if created.ID == "" || created.Source != "custom" || created.Version != 1 || created.Status != "brouillon" {
		t.Fatalf("unexpected created template: %+v", created)
	}
	testResponse := emailTemplateTestRequest(emailTemplateTestHandler(db), created.ID,
		`{"recipient":"awa@example.test"}`)
	if testResponse.Code != http.StatusAccepted {
		t.Fatalf("custom test-send status = %d, response %s", testResponse.Code, testResponse.Body.String())
	}
	var queued emailTestResult
	if err := json.Unmarshal(testResponse.Body.Bytes(), &queued); err != nil {
		t.Fatal(err)
	}
	var queuedHTML, queuedSubject string
	if err := db.QueryRow(`SELECT html,subject FROM email_outbox WHERE id=?`, queued.ID).
		Scan(&queuedHTML, &queuedSubject); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(queuedSubject, "[TEST]") || !strings.Contains(queuedHTML, "&lt;script&gt;") {
		t.Fatalf("custom test did not queue escaped rendered content: subject=%q html=%q", queuedSubject, queuedHTML)
	}

	listResponse := httptest.NewRecorder()
	listRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/email-templates", nil)
	listRequest.Header.Set("Authorization", "Bearer valid-test-token")
	emailTemplatesHandler(db).ServeHTTP(listResponse, listRequest)
	if listResponse.Code != http.StatusOK || !strings.Contains(listResponse.Body.String(), created.ID) {
		t.Fatalf("custom template missing from catalogue: status=%d body=%s", listResponse.Code, listResponse.Body.String())
	}

	input.Name = "Campagne mise à jour"
	input.Version = created.Version
	input.Design.Subject = "Nouvel objet"
	updatedBody, _ := json.Marshal(input)
	updateRequest := httptest.NewRequest(http.MethodPut, "/v1/admin/email-templates/"+created.ID, strings.NewReader(string(updatedBody)))
	updateRequest.Header.Set("Authorization", "Bearer valid-test-token")
	updateRequest.SetPathValue("id", created.ID)
	updateResponse := httptest.NewRecorder()
	emailTemplateUpdateHandler(db).ServeHTTP(updateResponse, updateRequest)
	if updateResponse.Code != http.StatusOK {
		t.Fatalf("update status = %d, response %s", updateResponse.Code, updateResponse.Body.String())
	}
	var updated EmailTemplateRecord
	if err := json.Unmarshal(updateResponse.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	if updated.Version != 2 || updated.Subject != "Nouvel objet" {
		t.Fatalf("update did not create a version: %+v", updated)
	}

	staleRequest := httptest.NewRequest(http.MethodPut, "/v1/admin/email-templates/"+created.ID, strings.NewReader(string(updatedBody)))
	staleRequest.Header.Set("Authorization", "Bearer valid-test-token")
	staleRequest.SetPathValue("id", created.ID)
	staleResponse := httptest.NewRecorder()
	emailTemplateUpdateHandler(db).ServeHTTP(staleResponse, staleRequest)
	if staleResponse.Code != http.StatusConflict {
		t.Fatalf("stale update status = %d, want %d", staleResponse.Code, http.StatusConflict)
	}

	versionsRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/email-templates/"+created.ID+"/versions", nil)
	versionsRequest.Header.Set("Authorization", "Bearer valid-test-token")
	versionsRequest.SetPathValue("id", created.ID)
	versionsResponse := httptest.NewRecorder()
	emailTemplateVersionsHandler(db).ServeHTTP(versionsResponse, versionsRequest)
	var versions struct {
		Items []emailTemplateVersion `json:"items"`
	}
	if versionsResponse.Code != http.StatusOK || json.Unmarshal(versionsResponse.Body.Bytes(), &versions) != nil ||
		len(versions.Items) != 2 {
		t.Fatalf("unexpected version history: status=%d body=%s", versionsResponse.Code, versionsResponse.Body.String())
	}

	restoreRequest := httptest.NewRequest(http.MethodPost,
		"/v1/admin/email-templates/"+created.ID+"/versions/"+versions.Items[1].ID+"/restore", nil)
	restoreRequest.Header.Set("Authorization", "Bearer valid-test-token")
	restoreRequest.SetPathValue("id", created.ID)
	restoreRequest.SetPathValue("versionId", versions.Items[1].ID)
	restoreResponse := httptest.NewRecorder()
	emailTemplateRestoreHandler(db).ServeHTTP(restoreResponse, restoreRequest)
	var restored EmailTemplateRecord
	if restoreResponse.Code != http.StatusOK || json.Unmarshal(restoreResponse.Body.Bytes(), &restored) != nil ||
		restored.Version != 3 || restored.Subject != "Bonjour {{.FirstName}}" {
		t.Fatalf("restore did not preserve history: status=%d body=%s", restoreResponse.Code, restoreResponse.Body.String())
	}

	duplicateRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/"+created.ID+"/duplicate", nil)
	duplicateRequest.Header.Set("Authorization", "Bearer valid-test-token")
	duplicateRequest.SetPathValue("id", created.ID)
	duplicateResponse := httptest.NewRecorder()
	emailTemplateDuplicateHandler(db).ServeHTTP(duplicateResponse, duplicateRequest)
	var duplicate EmailTemplateRecord
	if duplicateResponse.Code != http.StatusCreated || json.Unmarshal(duplicateResponse.Body.Bytes(), &duplicate) != nil ||
		duplicate.ID == created.ID || duplicate.Version != 1 {
		t.Fatalf("duplicate failed: status=%d body=%s", duplicateResponse.Code, duplicateResponse.Body.String())
	}

	deleteRequest := httptest.NewRequest(http.MethodDelete, "/v1/admin/email-templates/"+duplicate.ID, nil)
	deleteRequest.Header.Set("Authorization", "Bearer valid-test-token")
	deleteRequest.SetPathValue("id", duplicate.ID)
	deleteResponse := httptest.NewRecorder()
	emailTemplateDeleteHandler(db).ServeHTTP(deleteResponse, deleteRequest)
	if deleteResponse.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, response %s", deleteResponse.Code, deleteResponse.Body.String())
	}
	var remaining int
	if err := db.QueryRow(`SELECT COUNT(*) FROM email_template_versions WHERE template_id=?`, duplicate.ID).Scan(&remaining); err != nil {
		t.Fatal(err)
	}
	if remaining != 0 {
		t.Fatalf("deleting a template left %d orphaned versions", remaining)
	}

	builtinRequest := httptest.NewRequest(http.MethodDelete, "/v1/admin/email-templates/bienvenue", nil)
	builtinRequest.Header.Set("Authorization", "Bearer valid-test-token")
	builtinRequest.SetPathValue("id", "bienvenue")
	builtinResponse := httptest.NewRecorder()
	emailTemplateDeleteHandler(db).ServeHTTP(builtinResponse, builtinRequest)
	if builtinResponse.Code != http.StatusForbidden {
		t.Fatalf("built-in delete status = %d, want %d", builtinResponse.Code, http.StatusForbidden)
	}
}

func TestCustomEmailPreviewEscapesBodyAndRejectsUnsafeLinks(t *testing.T) {
	testAdminAuth(t)
	design := EmailDesign{
		Subject: "Essai", Title: "Titre", Body: "<script>alert(1)</script>",
		PrimaryColor: "#430608", BackgroundColor: "#FCE4E3",
	}
	body, _ := json.Marshal(design)
	request := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/preview", strings.NewReader(string(body)))
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	emailTemplatePreviewHandler().ServeHTTP(response, request)
	var preview struct {
		HTML string `json:"html"`
	}
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &preview) != nil ||
		strings.Contains(preview.HTML, "<script>") || !strings.Contains(preview.HTML, "&lt;script&gt;") {
		t.Fatalf("preview did not safely escape user content: status=%d body=%s", response.Code, response.Body.String())
	}

	design.ActionLabel = "Ouvrir"
	design.ActionURL = "javascript:alert(1)"
	unsafeBody, _ := json.Marshal(design)
	unsafeRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/preview", strings.NewReader(string(unsafeBody)))
	unsafeRequest.Header.Set("Authorization", "Bearer valid-test-token")
	unsafeResponse := httptest.NewRecorder()
	emailTemplatePreviewHandler().ServeHTTP(unsafeResponse, unsafeRequest)
	if unsafeResponse.Code != http.StatusBadRequest {
		t.Fatalf("unsafe link status = %d, want %d", unsafeResponse.Code, http.StatusBadRequest)
	}
}

func testAdminAuth(t *testing.T) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"email":"admin@example.test","role":"proprietaire","permissions":null}`))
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
