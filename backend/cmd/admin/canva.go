package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/aymerick/douceur/inliner"
	"github.com/microcosm-cc/bluemonday"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
	xhtml "golang.org/x/net/html"
)

const (
	canvaScopeList       = "design:content:read design:content:write design:meta:read"
	canvaOAuthAuthorize  = "https://www.canva.com/api/oauth/authorize"
	canvaRequestMaxBytes = 2 << 20
	canvaExportMaxBytes  = 16 << 20
)

var (
	canvaRESTBaseURL        = "https://api.canva.com/rest/v1"
	canvaOAuthTokenURL      = "https://api.canva.com/rest/v1/oauth/token"
	canvaHTTPClient         = &http.Client{Timeout: 20 * time.Second}
	canvaDownloadHTTPClient = &http.Client{
		Timeout:   20 * time.Second,
		Transport: newCanvaDownloadTransport(),
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 4 || req.URL.Scheme != "https" || !canvaHostIsPublic(req.URL.Hostname()) {
				return errors.New("refusing unsafe Canva export redirect")
			}
			return nil
		},
	}
	canvaTokenRefreshMu   sync.Mutex
	canvaExportDownloader = downloadCanvaHTML
	canvaExportLookupIP   = net.DefaultResolver.LookupIPAddr
)

/*
 * canvaBalisesCourrielCanva traduit les balises de fusion des exports e-mail
 * de Canva vers les variables de ROSERA.
 *
 * Ces exports portent des balises de style Mailchimp — `{{ unsubscribe }}`,
 * `{{ view_in_browser }}`. Laissées telles quelles, elles ne sont pas de
 * simples textes inertes : `html/template` y voit l'appel d'une fonction qui
 * n'existe pas et refuse le gabarit, donc l'e-mail ne part pas. Le lien de
 * désabonnement a un équivalent chez nous ; les deux autres n'en ont pas et
 * deviennent le site, faute de mieux.
 */
var canvaBalisesCourrielCanva = strings.NewReplacer(
	"{{ unsubscribe }}", "{{.UnsubscribeURL}}",
	"{{unsubscribe}}", "{{.UnsubscribeURL}}",
	"{{ update_preferences }}", "{{.UnsubscribeURL}}",
	"{{update_preferences}}", "{{.UnsubscribeURL}}",
	"{{ view_in_browser }}", "{{.SiteURL}}",
	"{{view_in_browser}}", "{{.SiteURL}}",
)

var canvaTemplateURLsForSanitizer = strings.NewReplacer(
	"{{.SiteURL}}", "https://rosera-template.invalid/__SITE_URL__",
	"{{.ActionURL}}", "https://rosera-template.invalid/__ACTION_URL__",
	"{{.Data.ActionURL}}", "https://rosera-template.invalid/__DATA_ACTION_URL__",
	"{{.UnsubscribeURL}}", "https://rosera-template.invalid/__UNSUBSCRIBE_URL__",
	// Le préfixe `mailto:` fait partie des deux côtés du remplacement.
	// Sans lui à l'aller, un `{{.ContactEmail}}` écrit comme simple texte dans
	// la maquette revenait du nettoyage en « mailto:{{.ContactEmail}} » :
	// l'aller consommait les accolades seules, le retour rendait le schéma en
	// plus, et l'adresse s'affichait précédée de « mailto: » dans le pied de
	// page du message.
	"mailto:{{.ContactEmail}}", "mailto:rosera-template@example.invalid",
)

var canvaTemplateURLsAfterSanitizer = strings.NewReplacer(
	"https://rosera-template.invalid/__SITE_URL__", "{{.SiteURL}}",
	"https://rosera-template.invalid/__ACTION_URL__", "{{.ActionURL}}",
	"https://rosera-template.invalid/__DATA_ACTION_URL__", "{{.Data.ActionURL}}",
	"https://rosera-template.invalid/__UNSUBSCRIBE_URL__", "{{.UnsubscribeURL}}",
	"mailto:rosera-template@example.invalid", "mailto:{{.ContactEmail}}",
)

var (
	errCanvaNotConfigured = errors.New("Canva integration is not configured")
	errCanvaNotConnected  = errors.New("Canva account is not connected")
	errCanvaReconnect     = errors.New("Canva authorization must be renewed")
)

type canvaAppConfig struct {
	ClientID     string
	ClientSecret string
	RedirectURI  string
	TokenKey     []byte
}

type canvaOAuthToken struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	TokenType    string `json:"token_type"`
}

type canvaOAuthStartResponse struct {
	AuthorizationURL string `json:"authorizationUrl"`
}

type canvaStatusResponse struct {
	Configured bool `json:"configured"`
	Connected  bool `json:"connected"`
}

type canvaDesignLinks struct {
	EditURL string `json:"edit_url"`
}

type canvaDesignResponse struct {
	Design struct {
		ID   string           `json:"id"`
		URLs canvaDesignLinks `json:"urls"`
	} `json:"design"`
}

type canvaExportFormatsResponse struct {
	Formats map[string]json.RawMessage `json:"formats"`
}

type canvaExportJobResponse struct {
	Job struct {
		ID     string   `json:"id"`
		Status string   `json:"status"`
		URLs   []string `json:"urls"`
		Error  struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	} `json:"job"`
}

func canvaConfiguration() (canvaAppConfig, error) {
	config := canvaAppConfig{
		ClientID:     strings.TrimSpace(os.Getenv("CANVA_CLIENT_ID")),
		ClientSecret: strings.TrimSpace(os.Getenv("CANVA_CLIENT_SECRET")),
		RedirectURI:  strings.TrimSpace(os.Getenv("CANVA_REDIRECT_URI")),
	}
	rawKey := os.Getenv("CANVA_TOKEN_ENCRYPTION_KEY")
	if len(rawKey) < 32 {
		return canvaAppConfig{}, errCanvaNotConfigured
	}
	key := sha256.Sum256([]byte("rosera-canva-token-v1:" + rawKey))
	config.TokenKey = key[:]
	if config.ClientID == "" || config.ClientSecret == "" || !validCanvaRedirectURI(config.RedirectURI) {
		return canvaAppConfig{}, errCanvaNotConfigured
	}
	return config, nil
}

func validCanvaRedirectURI(raw string) bool {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" ||
		parsed.Path == "" {
		return false
	}
	if parsed.Scheme == "https" && parsed.Host != "" {
		return true
	}
	if parsed.Scheme != "http" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "localhost" || net.ParseIP(host).IsLoopback()
}

func canvaStatusHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		status, err := readCanvaStatus(r.Context(), db)
		if err != nil {
			log.Printf("read Canva connection status: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not read Canva connection status")
			return
		}
		httpx.JSON(w, http.StatusOK, status)
	}
}

func readCanvaStatus(ctx context.Context, db *database.DB) (canvaStatusResponse, error) {
	_, configErr := canvaConfiguration()
	var count int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM canva_connections WHERE id=1`).Scan(&count); err != nil {
		return canvaStatusResponse{}, err
	}
	return canvaStatusResponse{
		Configured: configErr == nil,
		Connected:  configErr == nil && count == 1,
	}, nil
}

func canvaOAuthStartHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		config, err := canvaConfiguration()
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "Canva n’est pas encore configuré sur le serveur.")
			return
		}
		adminHash, ok := adminTokenFingerprint(r)
		if !ok {
			httpx.Error(w, http.StatusUnauthorized, "session administrateur requise")
			return
		}
		state, err := randomCanvaString(32)
		if err != nil {
			log.Printf("generate Canva OAuth state: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not start Canva authorization")
			return
		}
		verifier, err := randomCanvaString(64)
		if err != nil {
			log.Printf("generate Canva PKCE verifier: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not start Canva authorization")
			return
		}
		verifierCiphertext, err := encryptCanvaSecret(config.TokenKey, verifier)
		if err != nil {
			log.Printf("encrypt Canva PKCE verifier: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not start Canva authorization")
			return
		}
		challengeHash := sha256.Sum256([]byte(verifier))
		challenge := base64.RawURLEncoding.EncodeToString(challengeHash[:])
		expiresAt := time.Now().UTC().Add(10 * time.Minute).Format(time.RFC3339)
		_, err = db.ExecContext(r.Context(), `DELETE FROM canva_oauth_states WHERE expires_at<?`,
			time.Now().UTC().Format(time.RFC3339))
		if err == nil {
			_, err = db.ExecContext(r.Context(), `INSERT INTO canva_oauth_states
				(state_hash,code_verifier_ciphertext,admin_token_hash,expires_at,created_at)
				VALUES(?,?,?,?,?)`,
				hashCanvaString(state), verifierCiphertext, adminHash, expiresAt, time.Now().UTC().Format(time.RFC3339))
		}
		if err != nil {
			log.Printf("store Canva OAuth state: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not start Canva authorization")
			return
		}
		authorizationURL, err := url.Parse(canvaOAuthAuthorize)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not start Canva authorization")
			return
		}
		query := authorizationURL.Query()
		query.Set("client_id", config.ClientID)
		query.Set("redirect_uri", config.RedirectURI)
		query.Set("response_type", "code")
		query.Set("scope", canvaScopeList)
		query.Set("state", state)
		query.Set("code_challenge", challenge)
		query.Set("code_challenge_method", "S256")
		authorizationURL.RawQuery = query.Encode()
		httpx.JSON(w, http.StatusOK, canvaOAuthStartResponse{AuthorizationURL: authorizationURL.String()})
	}
}

type canvaOAuthCallbackInput struct {
	Code  string `json:"code"`
	State string `json:"state"`
}

func canvaOAuthCallbackHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		config, err := canvaConfiguration()
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "Canva n’est pas encore configuré sur le serveur.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		var input canvaOAuthCallbackInput
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&input); err != nil || len(input.Code) == 0 || len(input.Code) > 2048 ||
			len(input.State) < 32 || len(input.State) > 128 {
			httpx.Error(w, http.StatusBadRequest, "réponse OAuth Canva invalide")
			return
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			httpx.Error(w, http.StatusBadRequest, "réponse OAuth Canva invalide")
			return
		}
		adminHash, ok := adminTokenFingerprint(r)
		if !ok {
			httpx.Error(w, http.StatusUnauthorized, "session administrateur requise")
			return
		}

		ctx := r.Context()
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			log.Printf("begin Canva OAuth callback: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not complete Canva authorization")
			return
		}
		defer tx.Rollback()
		var verifierCiphertext, expectedAdminHash, expiresAt string
		stateHash := hashCanvaString(input.State)
		err = tx.QueryRowContext(ctx, `SELECT code_verifier_ciphertext,admin_token_hash,expires_at
			FROM canva_oauth_states WHERE state_hash=?`, stateHash).
			Scan(&verifierCiphertext, &expectedAdminHash, &expiresAt)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && (expectedAdminHash != adminHash ||
			expiresAt <= time.Now().UTC().Format(time.RFC3339))) {
			httpx.Error(w, http.StatusForbidden, "état OAuth expiré ou non correspondant à cette session")
			return
		}
		if err != nil {
			log.Printf("read Canva OAuth state: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not complete Canva authorization")
			return
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM canva_oauth_states WHERE state_hash=?`, stateHash); err != nil {
			log.Printf("consume Canva OAuth state: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not complete Canva authorization")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit Canva OAuth state: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not complete Canva authorization")
			return
		}

		verifier, err := decryptCanvaSecret(config.TokenKey, verifierCiphertext)
		if err != nil {
			log.Printf("decrypt Canva PKCE verifier: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not complete Canva authorization")
			return
		}
		token, err := exchangeCanvaAuthorizationCode(ctx, config, input.Code, verifier)
		if err != nil {
			log.Printf("exchange Canva authorization code: %v", err)
			httpx.Error(w, http.StatusBadGateway, "Canva n’a pas pu terminer l’autorisation. Recommencez la connexion.")
			return
		}
		if err := saveCanvaToken(ctx, db, config.TokenKey, token); err != nil {
			log.Printf("save Canva OAuth tokens: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not store Canva authorization")
			return
		}
		httpx.JSON(w, http.StatusOK, canvaStatusResponse{Configured: true, Connected: true})
	}
}

func exchangeCanvaAuthorizationCode(ctx context.Context, config canvaAppConfig, code, verifier string) (canvaOAuthToken, error) {
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {verifier},
		"redirect_uri":  {config.RedirectURI},
	}
	return requestCanvaToken(ctx, config, form)
}

func requestCanvaToken(ctx context.Context, config canvaAppConfig, form url.Values) (canvaOAuthToken, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, canvaOAuthTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return canvaOAuthToken{}, err
	}
	req.SetBasicAuth(config.ClientID, config.ClientSecret)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := canvaHTTPClient.Do(req)
	if err != nil {
		return canvaOAuthToken{}, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return canvaOAuthToken{}, fmt.Errorf("Canva token endpoint returned HTTP %d", response.StatusCode)
	}
	var token canvaOAuthToken
	if err := json.NewDecoder(io.LimitReader(response.Body, 32*1024)).Decode(&token); err != nil {
		return canvaOAuthToken{}, err
	}
	if token.AccessToken == "" || token.ExpiresIn < 1 {
		return canvaOAuthToken{}, errors.New("Canva returned an incomplete token")
	}
	return token, nil
}

func saveCanvaToken(ctx context.Context, db *database.DB, key []byte, token canvaOAuthToken) error {
	if token.RefreshToken == "" {
		return errors.New("Canva did not return a refresh token")
	}
	access, err := encryptCanvaSecret(key, token.AccessToken)
	if err != nil {
		return err
	}
	refresh, err := encryptCanvaSecret(key, token.RefreshToken)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	_, err = db.ExecContext(ctx, `INSERT INTO canva_connections
		(id,access_token_ciphertext,refresh_token_ciphertext,expires_at,updated_at)
		VALUES(1,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET access_token_ciphertext=excluded.access_token_ciphertext,
		refresh_token_ciphertext=excluded.refresh_token_ciphertext,expires_at=excluded.expires_at,
		updated_at=excluded.updated_at`,
		access, refresh, now.Add(time.Duration(token.ExpiresIn)*time.Second).Format(time.RFC3339), now.Format(time.RFC3339))
	return err
}

func canvaAccessToken(ctx context.Context, db *database.DB) (string, error) {
	canvaTokenRefreshMu.Lock()
	defer canvaTokenRefreshMu.Unlock()
	config, err := canvaConfiguration()
	if err != nil {
		return "", err
	}
	var accessCiphertext, refreshCiphertext, expiresAt string
	err = db.QueryRowContext(ctx, `SELECT access_token_ciphertext,refresh_token_ciphertext,expires_at
		FROM canva_connections WHERE id=1`).Scan(&accessCiphertext, &refreshCiphertext, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errCanvaNotConnected
	}
	if err != nil {
		return "", err
	}
	accessToken, err := decryptCanvaSecret(config.TokenKey, accessCiphertext)
	if err != nil {
		return "", err
	}
	expires, err := time.Parse(time.RFC3339, expiresAt)
	if err != nil {
		return "", fmt.Errorf("invalid stored Canva token expiry: %w", err)
	}
	if time.Until(expires) > time.Minute {
		return accessToken, nil
	}

	refreshToken, err := decryptCanvaSecret(config.TokenKey, refreshCiphertext)
	if err != nil {
		return "", err
	}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refreshToken}}
	refreshed, err := requestCanvaToken(ctx, config, form)
	if err != nil {
		return "", fmt.Errorf("%w: %v", errCanvaReconnect, err)
	}
	if refreshed.RefreshToken == "" {
		refreshed.RefreshToken = refreshToken
	}
	if err := saveCanvaToken(ctx, db, config.TokenKey, refreshed); err != nil {
		return "", err
	}
	return refreshed.AccessToken, nil
}

func canvaTokenFingerprint(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func adminTokenFingerprint(r *http.Request) (string, bool) {
	scheme, token, ok := strings.Cut(strings.TrimSpace(r.Header.Get("Authorization")), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") || strings.TrimSpace(token) == "" {
		return "", false
	}
	return canvaTokenFingerprint(strings.TrimSpace(token)), true
}

func hashCanvaString(value string) string {
	sum := sha256.Sum256([]byte(value))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func randomCanvaString(size int) (string, error) {
	value := make([]byte, size)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(value), nil
}

func encryptCanvaSecret(key []byte, value string) (string, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := aead.Seal(nonce, nonce, []byte(value), []byte("rosera-canva-v1"))
	return "canva:v1:" + base64.RawURLEncoding.EncodeToString(sealed), nil
}

func decryptCanvaSecret(key []byte, value string) (string, error) {
	const prefix = "canva:v1:"
	if !strings.HasPrefix(value, prefix) {
		return "", errors.New("unknown encrypted Canva value version")
	}
	sealed, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(value, prefix))
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(sealed) < aead.NonceSize() {
		return "", errors.New("encrypted Canva value is truncated")
	}
	nonce, ciphertext := sealed[:aead.NonceSize()], sealed[aead.NonceSize():]
	plaintext, err := aead.Open(nil, nonce, ciphertext, []byte("rosera-canva-v1"))
	if err != nil {
		return "", fmt.Errorf("decrypt Canva value: %w", err)
	}
	return string(plaintext), nil
}

func canvaDesignHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		record, err := loadEmailTemplate(r.Context(), db.DB, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if err != nil {
			log.Printf("load template for Canva: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email template")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()

		var apiPath string
		if record.CanvaDesignID != "" {
			apiPath = "/designs/" + url.PathEscape(record.CanvaDesignID)
		} else {
			payload, _ := json.Marshal(map[string]any{
				"type":        "type_and_asset",
				"design_type": map[string]string{"type": "preset", "name": "email"},
				"title":       record.Name,
			})
			body, status, err := canvaAPIRequest(ctx, db, http.MethodPost, "/designs", payload)
			if err != nil {
				writeCanvaAPIError(w, status, err)
				return
			}
			var result canvaDesignResponse
			if err := json.Unmarshal(body, &result); err != nil || result.Design.ID == "" ||
				!validCanvaEditURL(result.Design.URLs.EditURL) {
				log.Printf("Canva create-design response was incomplete")
				httpx.Error(w, http.StatusBadGateway, "Canva n’a pas renvoyé un lien d’édition valide")
				return
			}
			if _, err := db.ExecContext(ctx, `UPDATE email_templates SET canva_design_id=?,updated_at=? WHERE id=?`,
				result.Design.ID, time.Now().UTC().Format(time.RFC3339Nano), record.ID); err != nil {
				log.Printf("save Canva design link for %s: %v", record.ID, err)
				httpx.Error(w, http.StatusInternalServerError, "could not save Canva design link")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]string{"designId": result.Design.ID, "editUrl": result.Design.URLs.EditURL})
			return
		}

		body, status, err := canvaAPIRequest(ctx, db, http.MethodGet, apiPath, nil)
		if err != nil {
			writeCanvaAPIError(w, status, err)
			return
		}
		var result canvaDesignResponse
		if err := json.Unmarshal(body, &result); err != nil ||
			!validCanvaEditURL(result.Design.URLs.EditURL) {
			log.Printf("Canva get-design response was incomplete for %s", record.CanvaDesignID)
			httpx.Error(w, http.StatusBadGateway, "Canva n’a pas renvoyé un lien d’édition valide")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]string{
			"designId": record.CanvaDesignID, "editUrl": result.Design.URLs.EditURL,
		})
	}
}

func canvaTemplatePreviewHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		record, err := loadEmailTemplate(r.Context(), db.DB, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if err != nil {
			log.Printf("load Canva email preview: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email preview")
			return
		}
		if record.HTMLContent == "" {
			httpx.Error(w, http.StatusConflict, "aucun export Canva n’a encore été importé")
			return
		}
		rendered, err := renderCanvaPreview(record)
		if err != nil {
			log.Printf("render Canva email preview %q: %v", record.ID, err)
			httpx.Error(w, http.StatusUnprocessableEntity, "le modèle Canva ne peut pas être prévisualisé")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]string{
			"subject": rendered.Objet, "html": rendered.HTML, "text": rendered.Texte,
		})
	}
}

func canvaTemplateImportHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		record, err := loadEmailTemplate(r.Context(), db.DB, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if err != nil {
			log.Printf("load template for Canva import: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email template")
			return
		}
		if record.CanvaDesignID == "" {
			httpx.Error(w, http.StatusConflict, "créez d’abord le design de ce modèle dans Canva")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 55*time.Second)
		defer cancel()
		exportedHTML, err := exportCanvaEmailHTML(ctx, db, record.CanvaDesignID)
		if err != nil {
			log.Printf("export Canva design %s: %v", record.CanvaDesignID, err)
			// Chaque cause mène à un geste différent : se reconnecter, attendre,
			// ou corriger la configuration. Les confondre dans un seul message
			// d'export obligeait à fouiller les journaux.
			switch {
			case errors.Is(err, errCanvaNotConfigured):
				httpx.Error(w, http.StatusServiceUnavailable,
					"Canva n’est pas configuré sur le serveur ; vérifiez les variables CANVA_*")
			case errors.Is(err, errCanvaNotConnected), errors.Is(err, errCanvaReconnect):
				httpx.Error(w, http.StatusPreconditionRequired,
					"Canva a refusé la connexion ; reconnectez le compte depuis l’onglet Canva, "+
						"puis relancez le diagnostic si le problème persiste")
			case errors.Is(err, context.Canceled):
				httpx.Error(w, http.StatusRequestTimeout,
					"l’import a été interrompu avant la fin ; laissez l’onglet ouvert pendant l’export")
			case errors.Is(err, context.DeadlineExceeded):
				httpx.Error(w, http.StatusGatewayTimeout,
					"l’export Canva prend trop de temps ; réessayez dans quelques instants")
			default:
				httpx.Error(w, http.StatusBadGateway,
					"Canva n’a pas pu fournir un export HTML autonome exploitable")
			}
			return
		}
		safeHTML, err := sanitizeCanvaEmailHTML(exportedHTML)
		if err != nil {
			log.Printf("sanitize Canva design %s: %v", record.CanvaDesignID, err)
			// Une maquette non convertible n'est jamais enregistrée à moitié :
			// l'import échoue en nommant ce qu'il faut corriger dans Canva.
			var defaut *canvaLayoutError
			if errors.As(err, &defaut) {
				httpx.Error(w, http.StatusUnprocessableEntity,
					"la maquette Canva ne peut pas être rendue fidèlement dans un e-mail : "+
						strings.Join(defaut.Problemes, " ; ")+". Corrigez ces points dans Canva puis relancez l’import.")
				return
			}
			httpx.Error(w, http.StatusUnprocessableEntity, "l’export contient des ressources externes non prises en charge ; vérifiez les images dans Canva")
			return
		}
		textContent, err := canvaHTMLToText(safeHTML)
		if err != nil || strings.TrimSpace(textContent) == "" {
			log.Printf("extract text from Canva design %s: %v", record.CanvaDesignID, err)
			httpx.Error(w, http.StatusUnprocessableEntity, "l’export Canva ne contient pas de texte d’e-mail exploitable")
			return
		}
		input := emailTemplateInput{
			Name: record.Name, Description: record.Description, Category: record.Category,
			Version: record.Version, Design: *record.Design,
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			log.Printf("begin Canva template import: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not save Canva export")
			return
		}
		defer tx.Rollback()
		updated, err := updateEmailTemplateContent(ctx, tx, record.ID, input,
			record.CanvaDesignID, safeHTML, textContent)
		if errors.Is(err, errEmailTemplateConflict) {
			httpx.Error(w, http.StatusConflict, "le modèle a été modifié pendant l’export ; rechargez-le et réessayez")
			return
		}
		if err != nil {
			log.Printf("save Canva export for %s: %v", record.ID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not save Canva export")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit Canva export for %s: %v", record.ID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not save Canva export")
			return
		}
		httpx.JSON(w, http.StatusOK, updated)
	}
}

func exportCanvaEmailHTML(ctx context.Context, db *database.DB, designID string) (string, error) {
	escapedID := url.PathEscape(designID)
	formatsBody, status, err := canvaAPIRequest(ctx, db, http.MethodGet,
		"/designs/"+escapedID+"/export-formats", nil)
	if err != nil {
		return "", fmt.Errorf("read Canva export formats (HTTP %d): %w", status, err)
	}
	var formats canvaExportFormatsResponse
	if err := json.Unmarshal(formatsBody, &formats); err != nil {
		return "", err
	}
	if _, supported := formats.Formats["html_standalone"]; !supported {
		return "", errors.New("Canva design does not support standalone HTML export")
	}
	payload, _ := json.Marshal(map[string]any{
		"design_id": designID,
		"format":    map[string]string{"type": "html_standalone"},
	})
	jobBody, status, err := canvaAPIRequest(ctx, db, http.MethodPost, "/exports", payload)
	if err != nil {
		return "", fmt.Errorf("create Canva export job (HTTP %d): %w", status, err)
	}
	var job canvaExportJobResponse
	if err := json.Unmarshal(jobBody, &job); err != nil || job.Job.ID == "" {
		return "", errors.New("Canva did not return an export job ID")
	}
	for {
		jobBody, status, err = canvaAPIRequest(ctx, db, http.MethodGet,
			"/exports/"+url.PathEscape(job.Job.ID), nil)
		if err != nil {
			return "", fmt.Errorf("read Canva export job (HTTP %d): %w", status, err)
		}
		if err := json.Unmarshal(jobBody, &job); err != nil {
			return "", err
		}
		switch job.Job.Status {
		case "success":
			if len(job.Job.URLs) != 1 {
				return "", errors.New("Canva email export must contain exactly one HTML file")
			}
			return canvaExportDownloader(ctx, job.Job.URLs[0])
		case "failed":
			return "", fmt.Errorf("Canva export failed: %s", job.Job.Error.Code)
		case "in_progress":
		default:
			return "", fmt.Errorf("unknown Canva export status %q", job.Job.Status)
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return "", ctx.Err()
		case <-timer.C:
		}
	}
}

func canvaAPIRequest(ctx context.Context, db *database.DB, method, path string, payload []byte) ([]byte, int, error) {
	token, err := canvaAccessToken(ctx, db)
	if err != nil {
		return nil, 0, err
	}
	var body io.Reader
	if payload != nil {
		body = bytes.NewReader(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(canvaRESTBaseURL, "/")+path, body)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	response, err := canvaHTTPClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, canvaRequestMaxBytes+1))
	if err != nil {
		return nil, response.StatusCode, err
	}
	if len(responseBody) > canvaRequestMaxBytes {
		return nil, response.StatusCode, errors.New("Canva API response exceeded size limit")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
			return nil, response.StatusCode, errCanvaReconnect
		}
		return nil, response.StatusCode, fmt.Errorf("Canva API returned HTTP %d", response.StatusCode)
	}
	return responseBody, response.StatusCode, nil
}

func writeCanvaAPIError(w http.ResponseWriter, status int, err error) {
	if errors.Is(err, errCanvaNotConfigured) {
		httpx.Error(w, http.StatusServiceUnavailable, "Canva n’est pas encore configuré sur le serveur.")
		return
	}
	if errors.Is(err, errCanvaNotConnected) || errors.Is(err, errCanvaReconnect) {
		httpx.Error(w, http.StatusPreconditionRequired, "reconnectez Canva avant de continuer")
		return
	}
	log.Printf("Canva API request failed: %v", err)
	if status == http.StatusTooManyRequests {
		httpx.Error(w, http.StatusTooManyRequests, "limite d’appels Canva atteinte ; réessayez plus tard")
		return
	}
	httpx.Error(w, http.StatusBadGateway, "Canva n’a pas pu traiter la demande")
}

func validCanvaEditURL(raw string) bool {
	parsed, err := url.Parse(raw)
	return err == nil && parsed.Scheme == "https" &&
		(strings.EqualFold(parsed.Hostname(), "canva.com") || strings.HasSuffix(strings.ToLower(parsed.Hostname()), ".canva.com")) &&
		parsed.User == nil
}

func canvaHostIsPublic(host string) bool {
	if host == "" || strings.EqualFold(host, "localhost") {
		return false
	}
	if ip := net.ParseIP(host); ip != nil {
		return !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() && !ip.IsLinkLocalMulticast()
	}
	return true
}

func newCanvaDownloadTransport() *http.Transport {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DialContext = canvaPublicDialContext
	return transport
}

func canvaPublicDialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	var addresses []net.IPAddr
	if ip := net.ParseIP(host); ip != nil {
		addresses = []net.IPAddr{{IP: ip}}
	} else {
		addresses, err = canvaExportLookupIP(ctx, host)
		if err != nil {
			return nil, err
		}
	}
	if len(addresses) == 0 {
		return nil, errors.New("Canva export hostname has no IP addresses")
	}
	for _, address := range addresses {
		ip := address.IP
		if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() ||
			ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() ||
			ip.IsUnspecified() || isCanvaSharedAddressSpace(ip) {
			return nil, errors.New("Canva export hostname resolves to a non-public IP address")
		}
	}
	var lastErr error
	for _, address := range addresses {
		connection, err := (&net.Dialer{}).DialContext(ctx, network,
			net.JoinHostPort(address.IP.String(), port))
		if err == nil {
			return connection, nil
		}
		lastErr = err
	}
	return nil, lastErr
}

func isCanvaSharedAddressSpace(ip net.IP) bool {
	ipv4 := ip.To4()
	return ipv4 != nil && ipv4[0] == 100 && ipv4[1] >= 64 && ipv4[1] <= 127
}

func downloadCanvaHTML(ctx context.Context, rawURL string) (string, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" ||
		parsed.User != nil || !canvaHostIsPublic(parsed.Hostname()) {
		return "", errors.New("Canva export URL is not safe")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return "", err
	}
	response, err := canvaDownloadHTTPClient.Do(req)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return "", fmt.Errorf("Canva file download returned HTTP %d", response.StatusCode)
	}
	content, err := io.ReadAll(io.LimitReader(response.Body, canvaExportMaxBytes+1))
	if err != nil {
		return "", err
	}
	if len(content) > canvaExportMaxBytes {
		return "", errors.New("Canva HTML export exceeded size limit")
	}
	if bytes.HasPrefix(content, []byte("PK\x03\x04")) {
		return firstHTMLFromZip(content)
	}
	source := strings.TrimSpace(string(content))
	if !strings.Contains(strings.ToLower(source), "<html") {
		return "", errors.New("Canva export is not standalone HTML")
	}
	return source, nil
}

func firstHTMLFromZip(content []byte) (string, error) {
	reader, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return "", err
	}
	var result string
	for _, file := range reader.File {
		if file.FileInfo().IsDir() || !strings.EqualFold(path.Ext(file.Name), ".html") {
			continue
		}
		if result != "" || file.UncompressedSize64 > canvaExportMaxBytes {
			return "", errors.New("Canva bundle must contain exactly one small HTML document")
		}
		stream, err := file.Open()
		if err != nil {
			return "", err
		}
		data, readErr := io.ReadAll(io.LimitReader(stream, canvaExportMaxBytes+1))
		closeErr := stream.Close()
		if readErr != nil {
			return "", readErr
		}
		if closeErr != nil {
			return "", closeErr
		}
		if len(data) > canvaExportMaxBytes {
			return "", errors.New("Canva HTML document exceeded size limit")
		}
		result = string(data)
	}
	if result == "" {
		return "", errors.New("Canva export bundle has no HTML document")
	}
	return result, nil
}

/*
 * canvaEtapesConversion garde chaque état intermédiaire de l'import.
 *
 * Sans ces états, une perte de rendu est indétectable : on ne voit que
 * l'export d'origine et le résultat final, sans savoir laquelle des trois
 * transformations a mangé quoi. Le diagnostic s'en sert pour dire ce qui a
 * disparu et à quelle étape.
 */
type canvaEtapesConversion struct {
	Source    string
	Inline    string
	Normalise string
	Nettoye   string
}

// sanitizeCanvaEmailHTML rend le HTML prêt pour l'e-mail.
func sanitizeCanvaEmailHTML(source string) (string, error) {
	etapes, err := convertirCanvaEmailHTML(source)
	if err != nil {
		return "", err
	}
	return etapes.Nettoye, nil
}

// convertirCanvaEmailHTML fait le même travail en conservant les états
// intermédiaires, pour que le diagnostic puisse les comparer.
func convertirCanvaEmailHTML(source string) (canvaEtapesConversion, error) {
	etapes := canvaEtapesConversion{Source: source}
	protected := canvaTemplateURLsForSanitizer.Replace(canvaBalisesCourrielCanva.Replace(source))
	/*
	 * douceur vide la dernière déclaration d'un attribut `style` qui ne finit
	 * pas par « ; » dès qu'une règle de la feuille vise aussi l'élément :
	 * `style="margin:0;padding:0"` + `body{…}` donne `padding: ;`. Canva n'écrit
	 * jamais ce « ; » final, et sa feuille vise `body`, `table`, `p` et `span` :
	 * fonds, centrages et largeurs maximales tombaient en silence, sans que
	 * l'analyse de fidélité — qui part de l'état après inlining — puisse le voir.
	 */
	protected, err := terminerStylesEnLigne(protected)
	if err != nil {
		return etapes, fmt.Errorf("prepare Canva inline styles: %w", err)
	}
	/*
	 * Les `@media` sont relevées avant l'inlining, tant que les blocs
	 * `<style>` existent : elles ne peuvent pas être repliées dans un attribut
	 * et seraient perdues avec le bloc. Voir canva_media.go.
	 */
	feuilleMedia := extraireMediaCanva(protected)
	videsAvant := declarationsVides(protected)
	inlined, err := inliner.Inline(protected)
	if err != nil {
		return etapes, fmt.Errorf("inline Canva email styles: %w", err)
	}
	etapes.Inline = inlined
	// Garde-fou : si l'inliner vide encore une déclaration, on refuse l'import
	// plutôt que de publier un e-mail dégradé que l'analyse ne verrait pas.
	if perdues := declarationsPerdues(videsAvant, declarationsVides(inlined)); len(perdues) > 0 {
		return etapes, &canvaLayoutError{Problemes: []string{
			"la mise en ligne des styles a vidé " + strings.Join(perdues, ", ") +
				" ; l'import est refusé pour ne pas publier un e-mail différent de la maquette. " +
				"La maquette Canva n'est pas en cause : signalez ce design à l'équipe technique",
		}}
	}

	/*
	 * Les calques de Canva deviennent des tableaux ici, entre l'inlining et le
	 * nettoyage.
	 *
	 * L'ordre n'est pas indifférent. Avant l'inlining, la géométrie est encore
	 * dans la feuille de style et chaque calque n'a qu'une classe. Après le
	 * nettoyage, elle a disparu — `position`, `left` et `top` sont retirés, et
	 * il ne reste plus rien à traduire. C'est dans cet intervalle, et là
	 * seulement, que la maquette est à la fois lisible et intacte.
	 *
	 * Le nettoyage garde le dernier mot : il s'applique au résultat de la
	 * conversion comme il s'appliquait à l'export brut.
	 */
	normalized, err := normalizeCanvaLayout(inlined)
	if err != nil {
		return etapes, err
	}
	/*
	 * Les styles sont validés ici, et non par bluemonday : sa grammaire ignore
	 * les directives `mso-*` d'Outlook et les préfixes vendeur, qu'elle jette
	 * alors en silence. Voir canva_styles.go pour la liste blanche et la
	 * grammaire de valeurs appliquées.
	 */
	normalized, err = assainirStylesDuDocument(normalized)
	if err != nil {
		return etapes, fmt.Errorf("sanitize Canva inline styles: %w", err)
	}
	etapes.Normalise = normalized

	policy := bluemonday.NewPolicy()
	policy.AllowElements(
		"html", "head", "body", "title", "meta", "div", "span", "p", "br", "hr",
		"h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "small",
		"font", "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot",
		"tr", "td", "th", "a", "img", "ul", "ol", "li", "blockquote", "center",
		"sup", "sub",
	)
	policy.AllowAttrs("charset", "name", "content").OnElements("meta")
	policy.AllowAttrs("href").OnElements("a")
	policy.AllowAttrs("src", "alt", "width", "height").OnElements("img")
	policy.AllowAttrs("align", "valign", "role", "width", "height", "cellpadding", "cellspacing", "border").
		OnElements("table", "thead", "tbody", "tfoot", "tr", "td", "th", "div", "p", "img")
	policy.AllowAttrs("span").OnElements("col", "colgroup")
	/*
	 * `bgcolor` et `background` : les attributs d'arrière-plan de l'e-mail.
	 *
	 * Outlook pour Windows ignore une bonne part du CSS mais lit ces deux-là
	 * depuis toujours. Canva les pose sur ses blocs de couleur ; les retirer
	 * rendait les aplats blancs. `background` porte une URL, que bluemonday ne
	 * reconnaît pas comme telle : le motif impose donc https explicitement,
	 * faute de quoi un `javascript:` y passerait.
	 */
	policy.AllowAttrs("bgcolor").Matching(regexp.MustCompile(`^#?[0-9a-zA-Z]{3,24}$`)).
		OnElements("table", "thead", "tbody", "tfoot", "tr", "td", "th", "body")
	policy.AllowAttrs("background").Matching(regexp.MustCompile(`^https://[^\s"'<>]+$`)).
		OnElements("table", "td", "th", "body")
	/*
	 * `class` est conservé pour que les requêtes `@media` réinsérées aient une
	 * cible. Sans lui, le bloc `<style>` ne s'appliquerait à rien et l'e-mail
	 * resterait figé à sa largeur d'ordinateur sur un téléphone. L'attribut ne
	 * porte ni URL ni code ; le motif interdit malgré tout tout caractère qui
	 * n'appartient pas à un nom de classe.
	 */
	policy.AllowAttrs("class").Matching(regexp.MustCompile(`^[-_a-zA-Z0-9 ]+$`)).OnElements(
		"html", "body", "div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6",
		"strong", "b", "em", "i", "u", "small", "font", "table", "caption",
		"colgroup", "col", "thead", "tbody", "tfoot", "tr", "td", "th", "a", "img",
		"ul", "ol", "li", "blockquote", "center", "sup", "sub",
	)

	/*
	 * Le `style` arrive déjà assaini : bluemonday ne vérifie plus que la forme
	 * générale de l'attribut. Lui confier la validation des déclarations
	 * reviendrait à reperdre tout ce que `assainirStylesDuDocument` protège.
	 */
	policy.AllowAttrs("style").Matching(canvaStyleFinal).OnElements(
		"html", "body", "div", "span", "p", "h1", "h2", "h3", "h4", "strong", "b", "em",
		"i", "u", "small", "font", "table", "caption", "colgroup", "col", "thead",
		"tbody", "tfoot", "tr", "td", "th", "a", "img", "ul", "ol", "li",
		"blockquote", "center", "h5", "h6", "sup", "sub",
	)
	policy.AllowURLSchemes("https", "mailto")
	policy.AllowRelativeURLs(false)
	sanitized := canvaTemplateURLsAfterSanitizer.Replace(policy.Sanitize(normalized))
	// Le bloc `<style>` réinséré ne contient que des `@media` validées : c'est
	// ce qui rend l'e-mail lisible sur un téléphone.
	sanitized, err = reinsererMediaCanva(sanitized, feuilleMedia)
	if err != nil {
		return etapes, fmt.Errorf("restore Canva media queries: %w", err)
	}
	etapes.Nettoye = sanitized
	/*
	 * Dernier verrou : le résultat doit être un gabarit Go valide.
	 *
	 * Une balise de fusion inconnue — `{{ quelque_chose }}` — passe tous les
	 * contrôles précédents puis fait échouer le rendu au moment de l'envoi,
	 * c'est-à-dire trop tard. Mieux vaut refuser l'import en la nommant.
	 */
	if err := verifierGabaritCanva(sanitized); err != nil {
		return etapes, err
	}
	if strings.TrimSpace(sanitized) == "" || countHTMLTags(source, "img") != countHTMLTags(sanitized, "img") ||
		!canvaImageSourcesAreSafe(source) {
		return etapes, errors.New("Canva export contains unsupported or unsafe image resources")
	}
	return etapes, nil
}

func canvaImageSourcesAreSafe(source string) bool {
	tokenizer := xhtml.NewTokenizer(strings.NewReader(source))
	for {
		switch tokenizer.Next() {
		case xhtml.ErrorToken:
			return true
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			token := tokenizer.Token()
			if !strings.EqualFold(token.Data, "img") {
				continue
			}
			imageURL := ""
			for _, attribute := range token.Attr {
				if strings.EqualFold(attribute.Key, "src") {
					imageURL = strings.TrimSpace(attribute.Val)
					break
				}
			}
			parsed, err := url.Parse(imageURL)
			if err != nil || parsed.Scheme != "https" || parsed.Host == "" ||
				parsed.User != nil || !canvaHostIsPublic(parsed.Hostname()) {
				return false
			}
		}
	}
}

func countHTMLTags(source, name string) int {
	tokenizer := xhtml.NewTokenizer(strings.NewReader(source))
	count := 0
	for {
		switch tokenizer.Next() {
		case xhtml.ErrorToken:
			return count
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			token := tokenizer.Token()
			if strings.EqualFold(token.Data, name) {
				count++
			}
		}
	}
}

func canvaHTMLToText(source string) (string, error) {
	tokenizer := xhtml.NewTokenizer(strings.NewReader(source))
	var out strings.Builder
	lastWasLineBreak := false
	for {
		switch tokenizer.Next() {
		case xhtml.ErrorToken:
			if err := tokenizer.Err(); err != nil && !errors.Is(err, io.EOF) {
				return "", err
			}
			return strings.TrimSpace(out.String()), nil
		case xhtml.TextToken:
			text := strings.TrimSpace(tokenizer.Token().Data)
			if text != "" {
				if out.Len() > 0 && !lastWasLineBreak {
					out.WriteByte(' ')
				}
				out.WriteString(text)
				lastWasLineBreak = false
			}
		case xhtml.StartTagToken, xhtml.EndTagToken:
			token := tokenizer.Token()
			switch strings.ToLower(token.Data) {
			case "br", "hr", "p", "div", "tr", "h1", "h2", "h3", "h4", "li":
				if out.Len() > 0 && !lastWasLineBreak {
					out.WriteByte('\n')
					lastWasLineBreak = true
				}
			}
		}
	}
}

func renderCanvaPreview(record EmailTemplateRecord) (mailer.Rendu, error) {
	boutique := mailer.BoutiqueDepuisEnv()
	message := mailer.Message{
		Gabarit: record.ID, A: "preview@rosera.test", Nom: "Awa",
		Objet: record.Design.Subject, Transactionnel: true,
		Donnees: mailer.DonneesBienvenue{
			Prenom: "Awa", ActionURL: strings.TrimRight(boutique.SiteURL, "/") + "/compte",
			ActionLabel: "Voir mon espace", Titre: "Bonjour Awa",
			Preheader: "Aperçu de démonstration ROSERA.",
		},
	}
	if record.SourceTemplateID != "" {
		selected, found, err := embeddedEmailTemplate(record.SourceTemplateID)
		if err != nil {
			return mailer.Rendu{}, err
		}
		if !found {
			return mailer.Rendu{}, errors.New("linked embedded email template no longer exists")
		}
		message, err = exempleMessage(selected, boutique)
		if err != nil {
			return mailer.Rendu{}, err
		}
		message.Gabarit = record.SourceTemplateID
		message.Transactionnel = true
	}
	return mailer.Nouveau(nil, boutique, nil, mailer.SecretDepuisEnv()).
		RendreCanva(message, record.HTMLContent, record.TextContent)
}
