package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	htmltemplate "html/template"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

var emailColorPattern = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

var emailCategories = map[string]struct{}{
	"Compte": {}, "Commande": {}, "Paiement": {}, "Remboursement": {},
	"Avis produit": {}, "Sécurité du compte": {}, "Marketing": {}, "Personnalisé": {},
}

type EmailDesign struct {
	Subject         string `json:"subject"`
	Preheader       string `json:"preheader"`
	Title           string `json:"title"`
	Body            string `json:"body"`
	ActionLabel     string `json:"actionLabel"`
	ActionURL       string `json:"actionUrl"`
	PrimaryColor    string `json:"primaryColor"`
	BackgroundColor string `json:"backgroundColor"`
}

type EmailTemplateRecord struct {
	ID                     string                   `json:"id"`
	Name                   string                   `json:"name"`
	Description            string                   `json:"description"`
	Category               string                   `json:"category"`
	Trigger                string                   `json:"trigger,omitempty"`
	Recipient              string                   `json:"recipient,omitempty"`
	Subject                string                   `json:"subject"`
	HTMLFile               string                   `json:"htmlFile,omitempty"`
	TextFile               string                   `json:"textFile,omitempty"`
	LayoutFile             string                   `json:"layoutFile,omitempty"`
	AvailableVariables     []mailer.VariableGabarit `json:"availableVariables,omitempty"`
	Source                 string                   `json:"source"`
	Status                 string                   `json:"status"`
	Version                int                      `json:"version,omitempty"`
	PublishedVersion       int                      `json:"publishedVersion,omitempty"`
	Design                 *EmailDesign             `json:"design,omitempty"`
	CreatedAt              string                   `json:"createdAt,omitempty"`
	UpdatedAt              string                   `json:"updatedAt,omitempty"`
	HasCanvaDesign         bool                     `json:"hasCanvaDesign"`
	HasCanvaHTML           bool                     `json:"hasCanvaHTML"`
	SourceTemplateID       string                   `json:"sourceTemplateId,omitempty"`
	IsActive               bool                     `json:"isActive"`
	CanvaTemplateID        string                   `json:"canvaTemplateId,omitempty"`
	CanvaTemplateVersion   int                      `json:"canvaTemplateVersion,omitempty"`
	CanvaPublishedVersion  int                      `json:"canvaPublishedVersion,omitempty"`
	CanvaTemplateStatus    string                   `json:"canvaTemplateStatus,omitempty"`
	CanvaTemplateHasDesign bool                     `json:"canvaTemplateHasDesign"`
	CanvaTemplateHasHTML   bool                     `json:"canvaTemplateHasHTML"`
	CanvaTemplateActive    bool                     `json:"canvaTemplateActive"`
	CanvaDesignID          string                   `json:"-"`
	HTMLContent            string                   `json:"-"`
	TextContent            string                   `json:"-"`
}

type emailTemplateInput struct {
	Name        string      `json:"name"`
	Description string      `json:"description"`
	Category    string      `json:"category"`
	Version     int         `json:"version,omitempty"`
	Design      EmailDesign `json:"design"`
}

type emailTemplateVersion struct {
	ID            string      `json:"id"`
	Version       int         `json:"version"`
	Design        EmailDesign `json:"design"`
	CreatedBy     string      `json:"createdBy"`
	CreatedAt     string      `json:"createdAt"`
	HasCanvaHTML  bool        `json:"hasCanvaHTML"`
	CanvaDesignID string      `json:"-"`
	HTMLContent   string      `json:"-"`
	TextContent   string      `json:"-"`
}

func emailTemplateCreateHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		input, ok := decodeEmailTemplateInput(w, r, false)
		if !ok {
			return
		}
		if message := validateEmailTemplateInput(input); message != "" {
			httpx.Error(w, http.StatusBadRequest, message)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			log.Printf("begin email template create: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not save email template")
			return
		}
		defer tx.Rollback()

		record, err := insertEmailTemplate(r.Context(), tx, input)
		if err != nil {
			log.Printf("create email template: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not save email template")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit email template create: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not save email template")
			return
		}
		httpx.JSON(w, http.StatusCreated, record)
	}
}

func emailTemplateUpdateHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPut) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if !strings.HasPrefix(id, "custom-") {
			httpx.Error(w, http.StatusForbidden, "les modèles intégrés ne sont pas modifiables depuis cet écran")
			return
		}
		input, ok := decodeEmailTemplateInput(w, r, true)
		if !ok {
			return
		}
		if message := validateEmailTemplateInput(input); message != "" {
			httpx.Error(w, http.StatusBadRequest, message)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			log.Printf("begin email template update: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not save email template")
			return
		}
		defer tx.Rollback()

		record, err := updateEmailTemplate(r.Context(), tx, id, input)
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if errors.Is(err, errEmailTemplateConflict) {
			httpx.Error(w, http.StatusConflict, "ce modèle a changé depuis son ouverture ; rechargez-le avant de réessayer")
			return
		}
		if err != nil {
			log.Printf("update email template %s: %v", id, err)
			httpx.Error(w, http.StatusInternalServerError, "could not save email template")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit email template update: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not save email template")
			return
		}
		httpx.JSON(w, http.StatusOK, record)
	}
}

func emailTemplateDeleteHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodDelete) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if !strings.HasPrefix(id, "custom-") {
			httpx.Error(w, http.StatusForbidden, "un modèle intégré ne peut pas être supprimé")
			return
		}
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not delete email template")
			return
		}
		defer tx.Rollback()
		result, err := tx.ExecContext(r.Context(), `DELETE FROM email_templates WHERE id=? AND is_active=0`, id)
		if err != nil {
			log.Printf("delete email template %s: %v", id, err)
			httpx.Error(w, http.StatusInternalServerError, "could not delete email template")
			return
		}
		count, err := result.RowsAffected()
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not confirm email template deletion")
			return
		}
		if count == 0 {
			var active int
			err := tx.QueryRowContext(r.Context(), `SELECT is_active FROM email_templates WHERE id=?`, id).Scan(&active)
			if errors.Is(err, sql.ErrNoRows) {
				httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			} else if err != nil {
				log.Printf("check email template before deletion: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not delete email template")
			} else if active == 1 {
				httpx.Error(w, http.StatusConflict, "désactivez d’abord le remplacement Canva avant de supprimer ce modèle")
			} else {
				httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			}
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not delete email template")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func emailTemplateDuplicateHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		source, err := loadEmailTemplate(r.Context(), db, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		if err != nil {
			log.Printf("load template to duplicate: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
			return
		}
		input := emailTemplateInput{
			Name: "Copie de " + source.Name, Description: source.Description,
			Category: source.Category, Design: *source.Design,
		}
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not duplicate email template")
			return
		}
		defer tx.Rollback()
		record, err := insertEmailTemplate(r.Context(), tx, input)
		if err != nil {
			log.Printf("duplicate email template: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
			return
		}
		if source.HTMLContent != "" {
			if _, err := tx.ExecContext(r.Context(), `UPDATE email_templates SET html_content=?,text_content=? WHERE id=?`,
				source.HTMLContent, source.TextContent, record.ID); err != nil {
				log.Printf("copy Canva HTML to duplicated template: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE email_template_versions
				SET html_content=?,text_content=? WHERE template_id=? AND version=1`,
				source.HTMLContent, source.TextContent, record.ID); err != nil {
				log.Printf("version copied Canva HTML for duplicated template: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
				return
			}
			record, err = loadEmailTemplate(r.Context(), tx, record.ID)
			if err != nil {
				log.Printf("reload duplicated Canva template: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
				return
			}
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit email template duplicate: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not duplicate email template")
			return
		}
		httpx.JSON(w, http.StatusCreated, record)
	}
}

func emailTemplateVersionsHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT id,version,design_json,created_by,created_at,
			canva_design_id,html_content,text_content
			FROM email_template_versions WHERE template_id=? ORDER BY version DESC`, r.PathValue("id"))
		if err != nil {
			log.Printf("list email template versions: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load template history")
			return
		}
		defer rows.Close()
		items := make([]emailTemplateVersion, 0)
		for rows.Next() {
			var item emailTemplateVersion
			var design string
			if err := rows.Scan(&item.ID, &item.Version, &design, &item.CreatedBy, &item.CreatedAt,
				&item.CanvaDesignID, &item.HTMLContent, &item.TextContent); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read template history")
				return
			}
			item.HasCanvaHTML = item.HTMLContent != ""
			if err := json.Unmarshal([]byte(design), &item.Design); err != nil {
				log.Printf("invalid template version %s: %v", item.ID, err)
				httpx.Error(w, http.StatusInternalServerError, "stored template version is invalid")
				return
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read template history")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
	}
}

func emailTemplateRestoreHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		id, versionID := r.PathValue("id"), r.PathValue("versionId")
		if !strings.HasPrefix(id, "custom-") {
			httpx.Error(w, http.StatusForbidden, "seuls les modèles personnalisés peuvent être restaurés")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not restore email template")
			return
		}
		defer tx.Rollback()
		var designJSON string
		var previous emailTemplateVersion
		if err := tx.QueryRowContext(r.Context(), `SELECT design_json FROM email_template_versions
			WHERE id=? AND template_id=?`, versionID, id).Scan(&designJSON); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				httpx.Error(w, http.StatusNotFound, "version introuvable")
			} else {
				log.Printf("read email template version for restore: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not restore email template")
			}
			return
		}
		var design EmailDesign
		if err := json.Unmarshal([]byte(designJSON), &design); err != nil {
			log.Printf("decode email template version for restore: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "stored template version is invalid")
			return
		}
		if err := tx.QueryRowContext(r.Context(), `SELECT canva_design_id,html_content,text_content
			FROM email_template_versions WHERE id=? AND template_id=?`, versionID, id).
			Scan(&previous.CanvaDesignID, &previous.HTMLContent, &previous.TextContent); err != nil {
			log.Printf("read email template version content for restore: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not restore email template")
			return
		}
		var input emailTemplateInput
		var currentVersion int
		if err := tx.QueryRowContext(r.Context(), `SELECT name,description,category,version FROM email_templates WHERE id=?`,
			id).Scan(&input.Name, &input.Description, &input.Category, &currentVersion); err != nil {
			httpx.Error(w, http.StatusNotFound, "modèle personnalisé introuvable")
			return
		}
		input.Version, input.Design = currentVersion, design
		record, err := updateEmailTemplateContent(r.Context(), tx, id, input,
			previous.CanvaDesignID, previous.HTMLContent, previous.TextContent)
		if err != nil {
			log.Printf("restore email template %s: %v", id, err)
			httpx.Error(w, http.StatusInternalServerError, "could not restore email template")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit email template restore: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not restore email template")
			return
		}
		httpx.JSON(w, http.StatusOK, record)
	}
}

func emailTemplatePreviewHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
		var design EmailDesign
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&design); err != nil {
			httpx.Error(w, http.StatusBadRequest, "données de prévisualisation invalides")
			return
		}
		if message := validateEmailDesign(design); message != "" {
			httpx.Error(w, http.StatusBadRequest, message)
			return
		}
		rendered, err := renderCustomEmail(design, mailer.BoutiqueDepuisEnv())
		if err != nil {
			log.Printf("render email template preview: %v", err)
			httpx.Error(w, http.StatusUnprocessableEntity, "le modèle ne peut pas être prévisualisé")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]string{
			"subject": rendered.Objet, "html": rendered.HTML, "text": rendered.Texte,
		})
	}
}

var errEmailTemplateConflict = errors.New("email template version conflict")

func decodeEmailTemplateInput(w http.ResponseWriter, r *http.Request, requireVersion bool) (emailTemplateInput, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input emailTemplateInput
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "données du modèle invalides")
		return input, false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "corps de requête invalide")
		return input, false
	}
	if requireVersion && input.Version < 1 {
		httpx.Error(w, http.StatusBadRequest, "version requise pour éviter d’écraser une modification récente")
		return input, false
	}
	return input, true
}

func validateEmailTemplateInput(input emailTemplateInput) string {
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" || len(input.Name) > 120 {
		return "le nom doit contenir entre 1 et 120 caractères"
	}
	if len(input.Description) > 500 {
		return "la description ne peut pas dépasser 500 caractères"
	}
	if _, ok := emailCategories[input.Category]; !ok {
		return "catégorie de modèle inconnue"
	}
	return validateEmailDesign(input.Design)
}

func validateEmailDesign(design EmailDesign) string {
	if strings.TrimSpace(design.Subject) == "" || len(design.Subject) > 160 ||
		strings.ContainsAny(design.Subject, "\r\n") {
		return "l’objet doit contenir entre 1 et 160 caractères, sur une seule ligne"
	}
	if len(design.Preheader) > 200 || len(design.Title) == 0 || len(design.Title) > 120 ||
		len(design.Body) == 0 || len(design.Body) > 8000 || len(design.ActionLabel) > 80 {
		return "vérifiez les longueurs du pré-en-tête, titre, texte et bouton"
	}
	if (design.ActionLabel == "") != (design.ActionURL == "") {
		return "le texte du bouton et son adresse doivent être renseignés ensemble"
	}
	if design.ActionURL != "" && !emailURLAllowed(design.ActionURL) {
		return "le lien doit être une adresse HTTPS ou un chemin interne sûr"
	}
	if design.PrimaryColor != "" && !emailColorPattern.MatchString(design.PrimaryColor) {
		return "couleur principale invalide (format attendu : #RRGGBB)"
	}
	if design.BackgroundColor != "" && !emailColorPattern.MatchString(design.BackgroundColor) {
		return "couleur de fond invalide (format attendu : #RRGGBB)"
	}
	return ""
}

func emailURLAllowed(raw string) bool {
	if strings.ContainsAny(raw, "\r\n") {
		return false
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil {
		return false
	}
	if parsed.IsAbs() {
		return parsed.Scheme == "https" && parsed.Host != ""
	}
	return strings.HasPrefix(parsed.Path, "/") && !strings.HasPrefix(parsed.Path, "//")
}

func loadEmailTemplate(ctx context.Context, db interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, id string) (EmailTemplateRecord, error) {
	var record EmailTemplateRecord
	var designJSON string
	var active int
	var publishedVersion int
	err := db.QueryRowContext(ctx, `SELECT id,name,description,category,design_json,version,status,created_at,updated_at,
		canva_design_id,html_content,text_content,source_template_id,is_active,published_version
		FROM email_templates WHERE id=?`, id).Scan(
		&record.ID, &record.Name, &record.Description, &record.Category, &designJSON,
		&record.Version, &record.Status, &record.CreatedAt, &record.UpdatedAt,
		&record.CanvaDesignID, &record.HTMLContent, &record.TextContent,
		&record.SourceTemplateID, &active, &publishedVersion)
	if err != nil {
		return EmailTemplateRecord{}, err
	}
	if err := json.Unmarshal([]byte(designJSON), &record.Design); err != nil {
		return EmailTemplateRecord{}, fmt.Errorf("decode email template: %w", err)
	}
	record.Source = "custom"
	record.Subject = record.Design.Subject
	record.HasCanvaDesign = record.CanvaDesignID != ""
	record.HasCanvaHTML = record.HTMLContent != ""
	record.IsActive = active == 1
	record.PublishedVersion = publishedVersion
	return record, nil
}

func listEmailTemplates(ctx context.Context, db *database.DB) ([]EmailTemplateRecord, error) {
	rows, err := db.QueryContext(ctx, `SELECT id,name,description,category,design_json,version,status,created_at,updated_at,
		canva_design_id,html_content,text_content,source_template_id,is_active,published_version
		FROM email_templates ORDER BY updated_at DESC,id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]EmailTemplateRecord, 0)
	for rows.Next() {
		var item EmailTemplateRecord
		var designJSON string
		var active int
		var publishedVersion int
		if err := rows.Scan(&item.ID, &item.Name, &item.Description, &item.Category, &designJSON,
			&item.Version, &item.Status, &item.CreatedAt, &item.UpdatedAt,
			&item.CanvaDesignID, &item.HTMLContent, &item.TextContent,
			&item.SourceTemplateID, &active, &publishedVersion); err != nil {
			return nil, err
		}
		item.IsActive = active == 1
		item.PublishedVersion = publishedVersion
		if err := json.Unmarshal([]byte(designJSON), &item.Design); err != nil {
			return nil, fmt.Errorf("decode email template %s: %w", item.ID, err)
		}
		item.Source = "custom"
		item.Subject = item.Design.Subject
		item.HasCanvaDesign = item.CanvaDesignID != ""
		item.HasCanvaHTML = item.HTMLContent != ""
		items = append(items, item)
	}
	return items, rows.Err()
}

func insertEmailTemplate(ctx context.Context, tx *sql.Tx, input emailTemplateInput) (EmailTemplateRecord, error) {
	designJSON, err := json.Marshal(input.Design)
	if err != nil {
		return EmailTemplateRecord{}, err
	}
	id := "custom-" + uuid.NewString()
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := tx.ExecContext(ctx, `INSERT INTO email_templates
		(id,name,description,category,design_json,version,status,created_at,updated_at)
		VALUES(?,?,?,?,?,1,'brouillon',?,?)`,
		id, strings.TrimSpace(input.Name), strings.TrimSpace(input.Description), input.Category, string(designJSON), now, now); err != nil {
		return EmailTemplateRecord{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO email_template_versions
		(id,template_id,version,design_json,created_by,created_at) VALUES(?,?,1,?,'admin',?)`,
		uuid.NewString(), id, string(designJSON), now); err != nil {
		return EmailTemplateRecord{}, err
	}
	return loadEmailTemplate(ctx, tx, id)
}

func updateEmailTemplate(ctx context.Context, tx *sql.Tx, id string, input emailTemplateInput) (EmailTemplateRecord, error) {
	var canvaDesignID string
	if err := tx.QueryRowContext(ctx, `SELECT canva_design_id FROM email_templates WHERE id=?`, id).Scan(&canvaDesignID); err != nil {
		return EmailTemplateRecord{}, err
	}
	return updateEmailTemplateContent(ctx, tx, id, input, canvaDesignID, "", "")
}

func updateEmailTemplateContent(ctx context.Context, tx *sql.Tx, id string, input emailTemplateInput,
	canvaDesignID, htmlContent, textContent string) (EmailTemplateRecord, error) {
	var currentVersion int
	if err := tx.QueryRowContext(ctx, `SELECT version FROM email_templates WHERE id=?`, id).Scan(&currentVersion); err != nil {
		return EmailTemplateRecord{}, err
	}
	if currentVersion != input.Version {
		return EmailTemplateRecord{}, errEmailTemplateConflict
	}
	nextVersion := currentVersion + 1
	designJSON, err := json.Marshal(input.Design)
	if err != nil {
		return EmailTemplateRecord{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	result, err := tx.ExecContext(ctx, `UPDATE email_templates SET name=?,description=?,category=?,
		design_json=?,version=?,updated_at=?,canva_design_id=?,html_content=?,text_content=? WHERE id=? AND version=?`,
		strings.TrimSpace(input.Name), strings.TrimSpace(input.Description), input.Category,
		string(designJSON), nextVersion, now, canvaDesignID, htmlContent, textContent, id, currentVersion)
	if err != nil {
		return EmailTemplateRecord{}, err
	}
	if changed, err := result.RowsAffected(); err != nil {
		return EmailTemplateRecord{}, err
	} else if changed != 1 {
		return EmailTemplateRecord{}, errEmailTemplateConflict
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO email_template_versions
		(id,template_id,version,design_json,created_by,created_at,canva_design_id,html_content,text_content)
		VALUES(?,?,?,?,?,?,?,?,?)`,
		uuid.NewString(), id, nextVersion, string(designJSON), "admin", now, canvaDesignID, htmlContent, textContent); err != nil {
		return EmailTemplateRecord{}, err
	}
	return loadEmailTemplate(ctx, tx, id)
}

type emailRenderData struct {
	ShopName        string
	FirstName       string
	Subject         string
	Preheader       string
	Title           string
	Body            string
	ActionLabel     string
	ActionURL       string
	PrimaryColor    string
	BackgroundColor string
}

const customEmailHTML = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{{.Subject}}</title></head>
<body style="margin:0;padding:24px;background:{{.BackgroundColor}};font-family:Arial,Helvetica,sans-serif;color:#211b1b;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">{{.Preheader}}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;">
<tr><td style="padding:28px 32px;text-align:center;color:#fff;background:{{.PrimaryColor}};font-weight:bold;letter-spacing:3px;">{{.ShopName}}</td></tr>
<tr><td style="padding:36px 32px;"><p style="margin:0 0 12px;color:#6b5b5b;">Bonjour {{.FirstName}},</p>
<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;">{{.Title}}</h1>
<p style="margin:0;line-height:1.7;white-space:pre-line;">{{.Body}}</p>
{{if .ActionURL}}<p style="margin:28px 0 0;"><a href="{{.ActionURL}}" style="display:inline-block;padding:13px 22px;background:{{.PrimaryColor}};color:#fff;text-decoration:none;">{{.ActionLabel}}</a></p>{{end}}
</td></tr><tr><td style="padding:20px 32px;border-top:1px solid #eee;text-align:center;color:#777;font-size:12px;">{{.ShopName}} · E-mail de la boutique</td></tr>
</table></td></tr></table></body></html>`

func renderCustomEmail(design EmailDesign, boutique mailer.Boutique) (mailer.Rendu, error) {
	if design.PrimaryColor == "" {
		design.PrimaryColor = "#430608"
	}
	if design.BackgroundColor == "" {
		design.BackgroundColor = "#FCE4E3"
	}
	data := emailRenderData{
		ShopName: boutique.Nom, FirstName: "Awa",
		Subject: replaceEmailVariables(design.Subject, boutique), Preheader: replaceEmailVariables(design.Preheader, boutique),
		Title: replaceEmailVariables(design.Title, boutique), Body: replaceEmailVariables(design.Body, boutique),
		ActionLabel: replaceEmailVariables(design.ActionLabel, boutique), ActionURL: design.ActionURL,
		PrimaryColor: design.PrimaryColor, BackgroundColor: design.BackgroundColor,
	}
	tmpl, err := htmltemplate.New("custom-email").Parse(customEmailHTML)
	if err != nil {
		return mailer.Rendu{}, fmt.Errorf("parse custom email frame: %w", err)
	}
	var html bytes.Buffer
	if err := tmpl.Execute(&html, data); err != nil {
		return mailer.Rendu{}, fmt.Errorf("render custom email HTML: %w", err)
	}

	text := strings.TrimSpace(data.ShopName + "\n\nBonjour " + data.FirstName + ",\n\n" +
		data.Title + "\n\n" + data.Body)
	if data.ActionURL != "" {
		text += "\n\n" + data.ActionLabel + " : " + data.ActionURL
	}
	return mailer.Rendu{Objet: data.Subject, HTML: html.String(), Texte: text + "\n"}, nil
}

func replaceEmailVariables(value string, boutique mailer.Boutique) string {
	replacer := strings.NewReplacer(
		"{{.ShopName}}", boutique.Nom,
		"{{.FirstName}}", "Awa",
		"{{.SiteURL}}", strings.TrimRight(boutique.SiteURL, "/"),
		"{{.ContactEmail}}", boutique.ContactEmail,
	)
	return replacer.Replace(value)
}
