package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func configureCanvaTest(t *testing.T) {
	t.Helper()
	t.Setenv("CANVA_CLIENT_ID", "test-client")
	t.Setenv("CANVA_CLIENT_SECRET", "cnvca-test-secret")
	t.Setenv("CANVA_REDIRECT_URI", "http://127.0.0.1:5174/emails")
	t.Setenv("CANVA_TOKEN_ENCRYPTION_KEY", strings.Repeat("k", 40))
}

func TestCanvaOAuthUsesPKCEBindsAdminAndEncryptsRefreshableTokens(t *testing.T) {
	testAdminAuth(t)
	configureCanvaTest(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	startRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/canva/oauth/start", nil)
	startRequest.Header.Set("Authorization", "Bearer valid-test-token")
	startResponse := httptest.NewRecorder()
	canvaOAuthStartHandler(db).ServeHTTP(startResponse, startRequest)
	if startResponse.Code != http.StatusOK {
		t.Fatalf("OAuth start status=%d body=%s", startResponse.Code, startResponse.Body.String())
	}
	var start canvaOAuthStartResponse
	if err := json.Unmarshal(startResponse.Body.Bytes(), &start); err != nil {
		t.Fatal(err)
	}
	authorizationURL, err := url.Parse(start.AuthorizationURL)
	if err != nil {
		t.Fatal(err)
	}
	query := authorizationURL.Query()
	state, challenge := query.Get("state"), query.Get("code_challenge")
	if authorizationURL.Host != "www.canva.com" || query.Get("code_challenge_method") != "S256" ||
		query.Get("response_type") != "code" || state == "" || challenge == "" ||
		strings.Contains(start.AuthorizationURL, "code_verifier") {
		t.Fatalf("unsafe or incomplete Canva authorization URL: %s", start.AuthorizationURL)
	}

	config, err := canvaConfiguration()
	if err != nil {
		t.Fatal(err)
	}
	var stateHash, verifierCiphertext, adminHash string
	if err := db.QueryRow(`SELECT state_hash,code_verifier_ciphertext,admin_token_hash
		FROM canva_oauth_states WHERE state_hash=?`, hashCanvaString(state)).
		Scan(&stateHash, &verifierCiphertext, &adminHash); err != nil {
		t.Fatal(err)
	}
	verifier, err := decryptCanvaSecret(config.TokenKey, verifierCiphertext)
	if err != nil {
		t.Fatal(err)
	}
	challengeSum := sha256.Sum256([]byte(verifier))
	wantChallenge := base64.RawURLEncoding.EncodeToString(challengeSum[:])
	if stateHash != hashCanvaString(state) || adminHash != canvaTokenFingerprint("valid-test-token") ||
		challenge != wantChallenge || verifierCiphertext == verifier {
		t.Fatal("Canva PKCE state was not bound and stored securely")
	}

	tokenServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		username, password, ok := r.BasicAuth()
		if !ok || username != "test-client" || password != "cnvca-test-secret" {
			t.Errorf("Canva token endpoint received invalid client authentication")
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse token request: %v", err)
		}
		if r.Form.Get("grant_type") != "authorization_code" || r.Form.Get("code") != "one-time-code" ||
			r.Form.Get("code_verifier") != verifier || r.Form.Get("redirect_uri") != "http://127.0.0.1:5174/emails" {
			t.Errorf("unexpected token exchange form: %v", r.Form)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"access_token":"access-secret","refresh_token":"refresh-secret","expires_in":3600,"token_type":"Bearer"}`)
	}))
	defer tokenServer.Close()
	previousTokenURL := canvaOAuthTokenURL
	canvaOAuthTokenURL = tokenServer.URL
	t.Cleanup(func() { canvaOAuthTokenURL = previousTokenURL })

	callbackBody, _ := json.Marshal(canvaOAuthCallbackInput{Code: "one-time-code", State: state})
	callbackRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/canva/oauth/callback", strings.NewReader(string(callbackBody)))
	callbackRequest.Header.Set("Authorization", "Bearer valid-test-token")
	callbackResponse := httptest.NewRecorder()
	canvaOAuthCallbackHandler(db).ServeHTTP(callbackResponse, callbackRequest)
	if callbackResponse.Code != http.StatusOK {
		t.Fatalf("OAuth callback status=%d body=%s", callbackResponse.Code, callbackResponse.Body.String())
	}
	var encryptedAccess, encryptedRefresh string
	if err := db.QueryRow(`SELECT access_token_ciphertext,refresh_token_ciphertext FROM canva_connections WHERE id=1`).
		Scan(&encryptedAccess, &encryptedRefresh); err != nil {
		t.Fatal(err)
	}
	access, err := decryptCanvaSecret(config.TokenKey, encryptedAccess)
	if err != nil {
		t.Fatal(err)
	}
	refresh, err := decryptCanvaSecret(config.TokenKey, encryptedRefresh)
	if err != nil {
		t.Fatal(err)
	}
	if access != "access-secret" || refresh != "refresh-secret" ||
		strings.Contains(encryptedAccess, access) || strings.Contains(encryptedRefresh, refresh) {
		t.Fatal("Canva bearer or refresh token was not encrypted at rest")
	}
	if _, err := canvaAccessToken(context.Background(), db); err != nil {
		t.Fatalf("read stored Canva token: %v", err)
	}
	var states int
	if err := db.QueryRow(`SELECT COUNT(*) FROM canva_oauth_states WHERE state_hash=?`, stateHash).Scan(&states); err != nil {
		t.Fatal(err)
	}
	if states != 0 {
		t.Fatal("OAuth state was not consumed after callback")
	}
	replayRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/canva/oauth/callback", strings.NewReader(string(callbackBody)))
	replayRequest.Header.Set("Authorization", "Bearer valid-test-token")
	replayResponse := httptest.NewRecorder()
	canvaOAuthCallbackHandler(db).ServeHTTP(replayResponse, replayRequest)
	if replayResponse.Code != http.StatusForbidden {
		t.Fatalf("replayed OAuth state status=%d, want %d", replayResponse.Code, http.StatusForbidden)
	}
}

func TestCanvaDesignCreatesEmailPresetAndReusesStoredDesign(t *testing.T) {
	testAdminAuth(t)
	configureCanvaTest(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	config, _ := canvaConfiguration()
	if err := saveCanvaToken(context.Background(), db, config.TokenKey, canvaOAuthToken{
		AccessToken: "access-secret", RefreshToken: "refresh-secret", ExpiresIn: 3600,
	}); err != nil {
		t.Fatal(err)
	}

	requests := 0
	apiServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if r.Header.Get("Authorization") != "Bearer access-secret" {
			t.Errorf("Canva REST request missing access token")
		}
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/rest/v1/designs":
			var body struct {
				DesignType struct {
					Name string `json:"name"`
				} `json:"design_type"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.DesignType.Name != "email" {
				t.Errorf("create-design did not request the email preset: %+v, %v", body, err)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"design":{"id":"design-123","urls":{"edit_url":"https://www.canva.com/api/design/secret/edit"}}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/designs/design-123":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"design":{"id":"design-123","urls":{"edit_url":"https://www.canva.com/api/design/refreshed/edit"}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer apiServer.Close()
	previousRESTURL := canvaRESTBaseURL
	canvaRESTBaseURL = apiServer.URL + "/rest/v1"
	t.Cleanup(func() { canvaRESTBaseURL = previousRESTURL })

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	record, err := insertEmailTemplate(context.Background(), tx, emailTemplateInput{
		Name: "Test Canva", Category: "Marketing",
		Design: EmailDesign{Subject: "Objet", Title: "Titre", Body: "Texte"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	call := func() *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/"+record.ID+"/canva/design", nil)
		request.Header.Set("Authorization", "Bearer valid-test-token")
		request.SetPathValue("id", record.ID)
		response := httptest.NewRecorder()
		canvaDesignHandler(db).ServeHTTP(response, request)
		return response
	}
	first := call()
	if first.Code != http.StatusOK || !strings.Contains(first.Body.String(), "secret/edit") {
		t.Fatalf("create Canva design status=%d body=%s", first.Code, first.Body.String())
	}
	second := call()
	if second.Code != http.StatusOK || !strings.Contains(second.Body.String(), "refreshed/edit") || requests != 2 {
		t.Fatalf("reopen Canva design status=%d requests=%d body=%s", second.Code, requests, second.Body.String())
	}
	var designID string
	if err := db.QueryRow(`SELECT canva_design_id FROM email_templates WHERE id=?`, record.ID).Scan(&designID); err != nil {
		t.Fatal(err)
	}
	if designID != "design-123" {
		t.Fatalf("stored Canva design ID = %q", designID)
	}
}

func TestCanvaImportStoresSanitizedHTMLAsRestorableVersion(t *testing.T) {
	testAdminAuth(t)
	configureCanvaTest(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	config, _ := canvaConfiguration()
	if err := saveCanvaToken(context.Background(), db, config.TokenKey, canvaOAuthToken{
		AccessToken: "access-secret", RefreshToken: "refresh-secret", ExpiresIn: 3600,
	}); err != nil {
		t.Fatal(err)
	}

	apiServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer access-secret" {
			t.Errorf("Canva REST request missing access token")
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/designs/design-import/export-formats":
			_, _ = io.WriteString(w, `{"formats":{"pdf":{"page_numbers":[1]},"html_standalone":{"page_numbers":[1]}}}`)
		case r.Method == http.MethodPost && r.URL.Path == "/rest/v1/exports":
			_, _ = io.WriteString(w, `{"job":{"id":"export-job"}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/exports/export-job":
			_, _ = io.WriteString(w, `{"job":{"id":"export-job","status":"success","urls":["https://download.canva.com/export.html"]}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer apiServer.Close()
	previousRESTURL := canvaRESTBaseURL
	previousDownloader := canvaExportDownloader
	canvaRESTBaseURL = apiServer.URL + "/rest/v1"
	canvaExportDownloader = func(context.Context, string) (string, error) {
		return `<html><body><table><tr><td style="color:#222" onclick="alert(1)">Bonjour {{.FirstName}}<script>alert(2)</script></td></tr></table></body></html>`, nil
	}
	t.Cleanup(func() {
		canvaRESTBaseURL = previousRESTURL
		canvaExportDownloader = previousDownloader
	})

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	record, err := insertEmailTemplate(context.Background(), tx, emailTemplateInput{
		Name: "Import Canva", Category: "Marketing",
		Design: EmailDesign{Subject: "Bonjour {{.FirstName}}", Title: "Titre", Body: "Texte"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`UPDATE email_templates SET canva_design_id='design-import' WHERE id=?`, record.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodPost, "/v1/admin/email-templates/"+record.ID+"/canva/import", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	request.SetPathValue("id", record.ID)
	response := httptest.NewRecorder()
	canvaTemplateImportHandler(db).ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("Canva import status=%d body=%s", response.Code, response.Body.String())
	}
	var imported EmailTemplateRecord
	if err := json.Unmarshal(response.Body.Bytes(), &imported); err != nil {
		t.Fatal(err)
	}
	if imported.Version != 2 || !imported.HasCanvaHTML || !imported.HasCanvaDesign {
		t.Fatalf("Canva import did not produce a versioned template: %+v", imported)
	}
	var savedHTML, savedText string
	if err := db.QueryRow(`SELECT html_content,text_content FROM email_templates WHERE id=?`, record.ID).
		Scan(&savedHTML, &savedText); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(savedHTML, "<script") || strings.Contains(savedHTML, "onclick") ||
		!strings.Contains(savedHTML, "Bonjour {{.FirstName}}") ||
		!strings.Contains(savedText, "Bonjour {{.FirstName}}") {
		t.Fatalf("unsafe or incomplete Canva HTML saved: html=%q text=%q", savedHTML, savedText)
	}

	versionsRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/email-templates/"+record.ID+"/versions", nil)
	versionsRequest.Header.Set("Authorization", "Bearer valid-test-token")
	versionsRequest.SetPathValue("id", record.ID)
	versionsResponse := httptest.NewRecorder()
	emailTemplateVersionsHandler(db).ServeHTTP(versionsResponse, versionsRequest)
	var versions struct {
		Items []emailTemplateVersion `json:"items"`
	}
	if versionsResponse.Code != http.StatusOK || json.Unmarshal(versionsResponse.Body.Bytes(), &versions) != nil ||
		len(versions.Items) != 2 || !versions.Items[0].HasCanvaHTML {
		t.Fatalf("Canva export version missing from history: status=%d body=%s", versionsResponse.Code, versionsResponse.Body.String())
	}
}

func TestCanvaExportSanitizerKeepsSafeLayoutAndRejectsUnsafeImages(t *testing.T) {
	source := `<html><body><table><tr><td style="color:#222;position:fixed;background:url(javascript:alert(3))" onclick="alert(1)">Bonjour <strong>{{.FirstName}}</strong> <a href="{{.ActionURL}}">Continuer</a> <a href="{{.Data.ActionURL}}">Commande</a><script>alert(2)</script></td></tr></table></body></html>`
	safe, err := sanitizeCanvaEmailHTML(source)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(safe, "<script") || strings.Contains(safe, "onclick") || strings.Contains(safe, "javascript:") ||
		strings.Contains(safe, "position:fixed") || !strings.Contains(safe, "Bonjour") ||
		!strings.Contains(safe, `href="{{.ActionURL}}"`) ||
		!strings.Contains(safe, `href="{{.Data.ActionURL}}"`) ||
		!strings.Contains(safe, "color: #222") {
		t.Fatalf("unexpected Canva sanitization output: %s", safe)
	}
	text, err := canvaHTMLToText(safe)
	if err != nil || !strings.Contains(text, "Bonjour") || !strings.Contains(text, "{{.FirstName}}") ||
		!strings.Contains(text, "Continuer") {
		t.Fatalf("unexpected plain-text email %q, err=%v", text, err)
	}
	if _, err := sanitizeCanvaEmailHTML(`<html><body><img src="javascript:alert(1)" alt="unsafe"></body></html>`); err == nil {
		t.Fatal("unsafe or stripped image resource was silently imported")
	}
	if _, err := downloadCanvaHTML(context.Background(), "http://127.0.0.1/export.html"); err == nil {
		t.Fatal("non-HTTPS export URL was accepted")
	}
}

func TestCanvaExportSanitizerInlinesStylesheetForEmailClients(t *testing.T) {
	source := `<html><head><style>.email-title { color: #123456; padding: 24px; position: fixed; }</style></head><body><h1 class="email-title">Bonjour</h1></body></html>`
	safe, err := sanitizeCanvaEmailHTML(source)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(safe, "<style") || !strings.Contains(safe, "style=") ||
		!strings.Contains(safe, "color: #123456") || !strings.Contains(safe, "padding: 24px") ||
		strings.Contains(safe, "position: fixed") || !strings.Contains(safe, "Bonjour") {
		t.Fatalf("Canva stylesheet was not safely inlined: %s", safe)
	}
}

func TestCanvaExportedHTMLIsUsedByCustomEmailTest(t *testing.T) {
	testAdminAuth(t)
	configureCanvaTest(t)
	t.Setenv("RESEND_API_KEY", "configured-for-test")
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	record, err := insertEmailTemplate(context.Background(), tx, emailTemplateInput{
		Name: "Canva test", Category: "Marketing",
		Design: EmailDesign{Subject: "Bonjour {{.FirstName}}", Title: "Titre", Body: "Texte"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`UPDATE email_templates SET canva_design_id='design-123',
		html_content='<html><body><p>Bonjour {{.FirstName}} - {{.ShopName}}</p></body></html>',
		text_content='Bonjour {{.FirstName}} - {{.ShopName}}' WHERE id=?`, record.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	response := emailTemplateTestRequest(emailTemplateTestHandler(db), record.ID, `{"recipient":"awa@example.test"}`)
	if response.Code != http.StatusAccepted {
		t.Fatalf("Canva test-send status=%d body=%s", response.Code, response.Body.String())
	}
	var result emailTestResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	var htmlBody, textBody string
	if err := db.QueryRow(`SELECT html,text FROM email_outbox WHERE id=?`, result.ID).Scan(&htmlBody, &textBody); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(htmlBody, "Bonjour Awa") || !strings.Contains(textBody, "Bonjour Awa") ||
		strings.Contains(htmlBody, "{{.FirstName}}") {
		t.Fatalf("Canva export placeholders were not rendered: html=%q text=%q", htmlBody, textBody)
	}
}

func TestCanvaRedirectURIRequiresTLSExceptLoopbackDevelopment(t *testing.T) {
	for _, test := range []struct {
		uri  string
		want bool
	}{
		{"https://admin.rosera.ci/emails", true},
		{"http://127.0.0.1:5174/emails", true},
		{"http://192.168.1.79:5174/emails", false},
		{"https://user:pass@admin.rosera.ci/emails", false},
		{"https://admin.rosera.ci/emails?token=x", false},
	} {
		if got := validCanvaRedirectURI(test.uri); got != test.want {
			t.Errorf("validCanvaRedirectURI(%q) = %t, want %t", test.uri, got, test.want)
		}
	}
}

func TestCanvaExportDownloadRejectsPrivateDNSTargets(t *testing.T) {
	previousLookup := canvaExportLookupIP
	canvaExportLookupIP = func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("127.0.0.1")}}, nil
	}
	t.Cleanup(func() { canvaExportLookupIP = previousLookup })

	if _, err := canvaPublicDialContext(context.Background(), "tcp", "canva-controlled.test:443"); err == nil {
		t.Fatal("Canva export hostname resolving to loopback was allowed")
	}
}

// Le nettoyage doit rendre fidèlement ce qu'un client de messagerie sait
// afficher, et pas davantage.
//
// Les deux moitiés comptent autant. Trop sévère, l'import rend une maquette
// Canva méconnaissable — fonds blancs, titres sans interlettrage. Trop
// permissif, l'aperçu devient fidèle et l'e-mail faux : Gmail et Outlook
// suppriment les calques en positionnement absolu, et le défaut n'apparaît
// qu'une fois le message parti.
func TestCanvaExportSanitizerKeepsEmailSafeStylingAndDropsLayeredLayout(t *testing.T) {
	source := `<html><head><style>` +
		`.titre { letter-spacing: 0.18em; text-transform: uppercase; }` +
		`.fond { background-image: url("https://static.canva.com/fond.jpg"); background-size: cover; background-position: center; }` +
		`.bloc { overflow: hidden; }` +
		`</style></head><body>` +
		`<table bgcolor="#FCE4E3"><tr><td background="https://static.canva.com/td.jpg" style="min-width:600px">` +
		`<div class="fond bloc"><h5 class="titre">ROSERA</h5>` +
		`<svg width="40" height="40"><circle cx="20" cy="20" r="18"/></svg>` +
		`</div></td></tr></table></body></html>`

	safe, err := sanitizeCanvaEmailHTML(source)
	if err != nil {
		t.Fatal(err)
	}

	// Conservé : ce que les clients de messagerie savent lire.
	for _, attendu := range []string{
		"letter-spacing: 0.18em", "text-transform: uppercase",
		"background-image", "background-size: cover", "background-position: center",
		`bgcolor="#FCE4E3"`, `background="https://static.canva.com/td.jpg"`,
		"min-width: 600px", "<h5", "ROSERA",
	} {
		if !strings.Contains(safe, attendu) {
			t.Errorf("le nettoyage a perdu %q, que les clients de messagerie acceptent :\n%s", attendu, safe)
		}
	}

	// Retiré : ce qui ne survivrait pas à un envoi réel.
	// Valeurs entières, pas fragments : « position: » se retrouve aussi dans
	// « background-position: », qui, lui, doit rester.
	for _, interdit := range []string{
		"position: absolute", "z-index", "overflow: hidden", "<svg", "<circle", "<style",
	} {
		if strings.Contains(safe, interdit) {
			t.Errorf("le nettoyage a laissé passer %q, que Gmail et Outlook suppriment :\n%s", interdit, safe)
		}
	}
}

// Des calques posés en absolu hors d'une page de taille connue ne peuvent pas
// être replacés : l'import refuse plutôt que d'empiler au hasard.
//
// La conversion, elle, est couverte par canva_layout_test.go : une vraie page
// Canva devient une structure de tableaux, et ses calques ne sont pas perdus.
func TestCanvaExportSanitizerRefuseDesCalquesSansPageDimensionnee(t *testing.T) {
	source := `<html><body><td>` +
		`<div style="position:absolute;top:48px;left:72px;z-index:2">ROSERA</div>` +
		`</td></body></html>`
	if _, err := sanitizeCanvaEmailHTML(source); err == nil {
		t.Fatal("des calques sans page dimensionnée devraient faire échouer l’import")
	}
}

// Un attribut d'arrière-plan reste une URL : il ne doit pas servir de porte
// dérobée là où `src` et `href` sont contrôlés.
func TestCanvaExportSanitizerRejectsUnsafeBackgroundAttribute(t *testing.T) {
	for _, mauvais := range []string{
		`<table background="javascript:alert(1)"><tr><td>x</td></tr></table>`,
		`<table background="http://exemple.invalid/f.jpg"><tr><td>x</td></tr></table>`,
		`<table bgcolor="url(javascript:alert(1))"><tr><td>x</td></tr></table>`,
	} {
		safe, err := sanitizeCanvaEmailHTML(`<html><body>` + mauvais + `</body></html>`)
		if err != nil {
			continue
		}
		if strings.Contains(safe, "javascript:") || strings.Contains(safe, "http://exemple.invalid") {
			t.Errorf("valeur dangereuse conservée pour %q :\n%s", mauvais, safe)
		}
	}
}
