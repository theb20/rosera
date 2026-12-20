package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

func attachCanvaOverrides(ctx context.Context, db *database.DB, records []EmailTemplateRecord) error {
	byID := make(map[string]*EmailTemplateRecord, len(records))
	for i := range records {
		if records[i].Source == "embedded" {
			byID[records[i].ID] = &records[i]
		}
	}
	rows, err := db.QueryContext(ctx, `SELECT source_template_id,id,version,status,canva_design_id,
		html_content,is_active,published_version
		FROM email_templates
		WHERE source_template_id<>'' AND status<>'archive'
		ORDER BY is_active DESC,updated_at DESC,id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	attached := make(map[string]bool)
	for rows.Next() {
		var sourceID, templateID, status, designID, htmlContent string
		var version, active, publishedVersion int
		if err := rows.Scan(&sourceID, &templateID, &version, &status, &designID,
			&htmlContent, &active, &publishedVersion); err != nil {
			return err
		}
		record := byID[sourceID]
		if record == nil || attached[sourceID] {
			continue
		}
		record.CanvaTemplateID = templateID
		record.CanvaTemplateVersion = version
		record.CanvaPublishedVersion = publishedVersion
		record.CanvaTemplateStatus = status
		record.CanvaTemplateHasDesign = designID != ""
		record.CanvaTemplateHasHTML = strings.TrimSpace(htmlContent) != ""
		record.CanvaTemplateActive = active == 1
		attached[sourceID] = true
	}
	return rows.Err()
}

func embeddedCanvaCopyHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		sourceID := strings.TrimSpace(r.PathValue("id"))
		source, ok, err := embeddedEmailTemplate(sourceID)
		if err != nil {
			log.Printf("load embedded email template for Canva copy: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load embedded email template")
			return
		}
		if !ok {
			httpx.Error(w, http.StatusNotFound, "modèle intégré introuvable")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not create Canva email draft")
			return
		}
		defer tx.Rollback()

		var existingID string
		err = tx.QueryRowContext(r.Context(), `SELECT id FROM email_templates
			WHERE source_template_id=? AND status<>'archive'
			ORDER BY is_active DESC,updated_at DESC,id LIMIT 1`, sourceID).Scan(&existingID)
		if err == nil {
			record, loadErr := loadEmailTemplate(r.Context(), tx, existingID)
			if loadErr != nil {
				log.Printf("load existing Canva copy %q: %v", existingID, loadErr)
				httpx.Error(w, http.StatusInternalServerError, "could not load Canva email draft")
				return
			}
			if err := tx.Commit(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load Canva email draft")
				return
			}
			httpx.JSON(w, http.StatusOK, record)
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			log.Printf("find existing Canva copy for %q: %v", sourceID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not load Canva email draft")
			return
		}

		record, err := insertEmailTemplate(r.Context(), tx, emailTemplateInput{
			Name:        "Canva - " + source.ID,
			Description: "Brouillon Canva du modèle intégré " + source.ID,
			Category:    source.Categorie,
			Design: EmailDesign{
				Subject: source.Objet, Preheader: source.Objet, Title: source.ID,
				Body: "Recréez la mise en page du modèle intégré dans Canva.",
			},
		})
		if err != nil {
			log.Printf("create Canva copy for %q: %v", sourceID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not create Canva email draft")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE email_templates SET source_template_id=?
			WHERE id=? AND source_template_id=''`, sourceID, record.ID); err != nil {
			log.Printf("link Canva copy %q to embedded template %q: %v", record.ID, sourceID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not link Canva email draft")
			return
		}
		record, err = loadEmailTemplate(r.Context(), tx, record.ID)
		if err != nil {
			log.Printf("read new Canva copy %q: %v", record.ID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not read Canva email draft")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save Canva email draft")
			return
		}
		httpx.JSON(w, http.StatusCreated, record)
	}
}

func embeddedEmailTemplate(id string) (mailer.GabaritCatalogue, bool, error) {
	items, err := mailer.CatalogueGabarits()
	if err != nil {
		return mailer.GabaritCatalogue{}, false, err
	}
	for _, item := range items {
		if item.ID == id {
			return item, true, nil
		}
	}
	return mailer.GabaritCatalogue{}, false, nil
}

func publishCanvaOverrideHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		ctx := r.Context()
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "could not publish Canva email template")
			return
		}
		defer tx.Rollback()
		record, err := loadEmailTemplate(ctx, tx, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "brouillon Canva introuvable")
			return
		}
		if err != nil {
			log.Printf("load Canva template to publish: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load Canva email draft")
			return
		}
		source, isEmbedded, err := embeddedEmailTemplate(record.SourceTemplateID)
		if err != nil {
			log.Printf("validate linked embedded template %q: %v", record.SourceTemplateID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not validate embedded email template")
			return
		}
		if record.SourceTemplateID == "" || !isEmbedded || record.Status != "brouillon" ||
			strings.TrimSpace(record.HTMLContent) == "" || strings.TrimSpace(record.TextContent) == "" {
			httpx.Error(w, http.StatusConflict, "importez un export Canva complet lié à un modèle intégré avant publication")
			return
		}
		message, err := exempleMessage(source, mailer.BoutiqueDepuisEnv())
		if err == nil {
			message.Gabarit = record.SourceTemplateID
			message.Transactionnel = true
			_, err = mailer.Nouveau(nil, mailer.BoutiqueDepuisEnv(), nil, mailer.SecretDepuisEnv()).
				RendreCanva(message, record.HTMLContent, record.TextContent)
		}
		if err != nil {
			log.Printf("validate Canva override %q before publishing: %v", record.ID, err)
			httpx.Error(w, http.StatusUnprocessableEntity, "le brouillon Canva contient une variable invalide ou un rendu impossible")
			return
		}
		if _, err := tx.ExecContext(ctx, `UPDATE email_templates SET is_active=0,updated_at=?
			WHERE source_template_id=? AND id<>? AND is_active=1`,
			time.Now().UTC().Format(time.RFC3339Nano), record.SourceTemplateID, record.ID); err != nil {
			log.Printf("deactivate previous Canva override for %q: %v", record.SourceTemplateID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not replace active Canva email template")
			return
		}
		result, err := tx.ExecContext(ctx, `UPDATE email_templates SET is_active=1,published_version=?,updated_at=?
			WHERE id=? AND source_template_id=? AND status='brouillon' AND version=?
			AND html_content<>'' AND text_content<>''`,
			record.Version, time.Now().UTC().Format(time.RFC3339Nano), record.ID, record.SourceTemplateID, record.Version)
		if err != nil {
			log.Printf("publish Canva override %q: %v", record.ID, err)
			httpx.Error(w, http.StatusInternalServerError, "could not publish Canva email template")
			return
		}
		if changed, err := result.RowsAffected(); err != nil || changed != 1 {
			httpx.Error(w, http.StatusConflict, "le brouillon a changé ; rechargez-le avant de publier")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not publish Canva email template")
			return
		}
		record.IsActive = true
		record.PublishedVersion = record.Version
		httpx.JSON(w, http.StatusOK, record)
	}
}

func unpublishCanvaOverrideHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		ctx := r.Context()
		result, err := db.ExecContext(ctx, `UPDATE email_templates SET is_active=0,updated_at=?
			WHERE id=? AND source_template_id<>'' AND status='brouillon'`,
			time.Now().UTC().Format(time.RFC3339Nano), r.PathValue("id"))
		if err != nil {
			log.Printf("deactivate Canva email override %q: %v", r.PathValue("id"), err)
			httpx.Error(w, http.StatusInternalServerError, "could not deactivate Canva email template")
			return
		}
		changed, err := result.RowsAffected()
		if err != nil {
			log.Printf("check Canva email override deactivation: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not deactivate Canva email template")
			return
		}
		if changed != 1 {
			httpx.Error(w, http.StatusNotFound, "modèle Canva lié introuvable")
			return
		}
		record, err := loadEmailTemplate(ctx, db, r.PathValue("id"))
		if err != nil {
			log.Printf("read deactivated Canva email template: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not read Canva email template")
			return
		}
		httpx.JSON(w, http.StatusOK, record)
	}
}
