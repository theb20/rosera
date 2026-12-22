package main

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/httpx"
)

type merchantVariant struct {
	Name  string `json:"name"`
	Value string `json:"value"`
	SKU   string `json:"sku"`
	Stock int    `json:"stock"`
	Label string `json:"label"`
	Price *int64 `json:"price"`
}

type merchantProduct struct {
	ID               string            `json:"id"`
	PublicID         string            `json:"publicId"`
	SKU              string            `json:"sku"`
	Name             string            `json:"name"`
	Brand            string            `json:"brand"`
	CategoryID       string            `json:"categoryId"`
	SubcategoryID    string            `json:"subcategoryId"`
	TypeID           string            `json:"typeId"`
	Description      string            `json:"description"`
	Price            int64             `json:"price"`
	PromoPrice       *int64            `json:"promoPrice,omitempty"`
	Stock            int               `json:"stock"`
	Variants         []merchantVariant `json:"variants"`
	Images           []string          `json:"images"`
	ValidationStatus string            `json:"validationStatus"`
	UpdatedAt        time.Time         `json:"updatedAt"`
}

type productInput struct {
	SKU           string            `json:"sku"`
	Name          string            `json:"name"`
	Brand         string            `json:"brand"`
	CategoryID    string            `json:"categoryId"`
	SubcategoryID string            `json:"subcategoryId"`
	TypeID        string            `json:"typeId"`
	Description   string            `json:"description"`
	Price         int64             `json:"price"`
	PromoPrice    *int64            `json:"promoPrice"`
	Stock         int               `json:"stock"`
	Variants      []merchantVariant `json:"variants"`
	Images        []string          `json:"images"`
}

type revisionSummary struct {
	ID          string     `json:"id"`
	Version     int        `json:"version"`
	Status      string     `json:"status"`
	ReviewNote  string     `json:"reviewNote"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
	SubmittedAt *time.Time `json:"submittedAt,omitempty"`
	PublishedAt *time.Time `json:"publishedAt,omitempty"`
}

const revisionColumns = `id, version, status, review_note, created_at, updated_at, submitted_at, published_at`

func scanRevision(scan func(dest ...any) error) (revisionSummary, error) {
	var revision revisionSummary
	var submittedAt, publishedAt sql.NullTime
	if err := scan(&revision.ID, &revision.Version, &revision.Status, &revision.ReviewNote,
		&revision.CreatedAt, &revision.UpdatedAt, &submittedAt, &publishedAt); err != nil {
		return revisionSummary{}, err
	}
	if submittedAt.Valid {
		revision.SubmittedAt = &submittedAt.Time
	}
	if publishedAt.Valid {
		revision.PublishedAt = &publishedAt.Time
	}
	return revision, nil
}

type catalogResponse struct {
	Revision revisionSummary   `json:"revision"`
	Items    []merchantProduct `json:"items"`
}

func (s *service) catalogHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger le catalogue marchand")
		return
	}
	response, err := s.readCatalog(r.Context(), merchantID, revision)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire le catalogue marchand")
		return
	}
	httpx.JSON(w, http.StatusOK, response)
}

func (s *service) createDraftHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.newDraft(r.Context(), merchantID)
	if err != nil {
		var conflict draftConflictError
		if errors.As(err, &conflict) {
			httpx.Error(w, http.StatusConflict, conflict.Error())
			return
		}
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer le brouillon")
		return
	}
	response, err := s.readCatalog(r.Context(), merchantID, revision)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire le brouillon")
		return
	}
	httpx.JSON(w, http.StatusCreated, response)
}

type draftConflictError string

func (e draftConflictError) Error() string { return string(e) }

func canCreateDraftFrom(status string) bool {
	switch status {
	case "submitted", "in_review", "pending_approval", "approved", "rejected", "published":
		return true
	default:
		return false
	}
}

func (s *service) ensureDraft(ctx context.Context, merchantID string) (revisionSummary, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return revisionSummary{}, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO merchant_catalogs (merchant_id) VALUES ($1) ON CONFLICT (merchant_id) DO NOTHING`, merchantID); err != nil {
		return revisionSummary{}, err
	}
	var lockedMerchantID string
	if err := tx.QueryRowContext(ctx, `SELECT merchant_id FROM merchant_catalogs WHERE merchant_id = $1 FOR UPDATE`, merchantID).Scan(&lockedMerchantID); err != nil {
		return revisionSummary{}, err
	}

	latest, err := latestRevision(ctx, tx, merchantID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		latest, err = insertRevision(ctx, tx, merchantID, 1)
	case err != nil:
		return revisionSummary{}, err
	case latest.Status == "published" || latest.Status == "rejected":
		latest, err = createRevisionCopy(ctx, tx, merchantID, latest.Version+1, latest.ID)
	}
	if err != nil {
		return revisionSummary{}, err
	}
	if err := tx.Commit(); err != nil {
		return revisionSummary{}, err
	}
	return latest, nil
}

func (s *service) newDraft(ctx context.Context, merchantID string) (revisionSummary, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return revisionSummary{}, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO merchant_catalogs (merchant_id) VALUES ($1) ON CONFLICT (merchant_id) DO NOTHING`, merchantID); err != nil {
		return revisionSummary{}, err
	}
	var lockedMerchantID string
	if err := tx.QueryRowContext(ctx, `SELECT merchant_id FROM merchant_catalogs WHERE merchant_id = $1 FOR UPDATE`, merchantID).Scan(&lockedMerchantID); err != nil {
		return revisionSummary{}, err
	}
	latest, err := latestRevision(ctx, tx, merchantID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return revisionSummary{}, err
	}
	if err == nil && !canCreateDraftFrom(latest.Status) {
		return revisionSummary{}, draftConflictError("une révision modifiable existe déjà")
	}
	version := 1
	sourceID := ""
	if err == nil {
		version = latest.Version + 1
		sourceID = latest.ID
	}
	created, err := insertRevision(ctx, tx, merchantID, version)
	if err != nil {
		return revisionSummary{}, err
	}
	if sourceID != "" {
		if _, err := tx.ExecContext(ctx, `INSERT INTO merchant_products
			(id, public_id, merchant_id, revision_id, sku, name, brand, category_id, subcategory_id, type_id, description, price, promo_price, stock, variants, images, validation_status, updated_at)
			SELECT gen_random_uuid()::text, public_id, merchant_id, $1, sku, name, brand, category_id, subcategory_id, type_id, description, price, promo_price, stock, variants, images, validation_status, NOW()
			FROM merchant_products WHERE revision_id = $2 AND merchant_id = $3`,
			created.ID, sourceID, merchantID); err != nil {
			return revisionSummary{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return revisionSummary{}, err
	}
	return created, nil
}

func latestRevision(ctx context.Context, tx *sql.Tx, merchantID string) (revisionSummary, error) {
	row := tx.QueryRowContext(ctx, `SELECT `+revisionColumns+`
		FROM merchant_catalog_revisions WHERE merchant_id = $1 ORDER BY version DESC LIMIT 1`, merchantID)
	return scanRevision(row.Scan)
}

// revisionHistoryHandler donne au marchand l'historique complet de ses versions :
// chaque statut, la date de soumission et la note de ROSERA qui motive un refus.
func (s *service) revisionHistoryHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT `+revisionColumns+`
		FROM merchant_catalog_revisions WHERE merchant_id = $1 ORDER BY version DESC LIMIT 50`, identity.ID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger l’historique du catalogue")
		return
	}
	defer rows.Close()
	items := make([]revisionSummary, 0)
	for rows.Next() {
		revision, err := scanRevision(rows.Scan)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de lire l’historique du catalogue")
			return
		}
		items = append(items, revision)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire l’historique du catalogue")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
}

func insertRevision(ctx context.Context, tx *sql.Tx, merchantID string, version int) (revisionSummary, error) {
	revision := revisionSummary{ID: uuid.NewString(), Version: version, Status: "draft"}
	err := tx.QueryRowContext(ctx, `INSERT INTO merchant_catalog_revisions (id, merchant_id, version, status)
		VALUES ($1, $2, $3, 'draft') RETURNING created_at, updated_at`,
		revision.ID, merchantID, version).Scan(&revision.CreatedAt, &revision.UpdatedAt)
	return revision, err
}

func createRevisionCopy(ctx context.Context, tx *sql.Tx, merchantID string, version int, sourceID string) (revisionSummary, error) {
	revision, err := insertRevision(ctx, tx, merchantID, version)
	if err != nil {
		return revisionSummary{}, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO merchant_products
		(id, public_id, merchant_id, revision_id, sku, name, brand, category_id, subcategory_id, type_id, description, price, promo_price, stock, variants, images, validation_status, updated_at)
		SELECT gen_random_uuid()::text, public_id, merchant_id, $1, sku, name, brand, category_id, subcategory_id, type_id, description, price, promo_price, stock, variants, images, validation_status, NOW()
		FROM merchant_products WHERE revision_id = $2 AND merchant_id = $3`,
		revision.ID, sourceID, merchantID)
	return revision, err
}

func (s *service) readCatalog(ctx context.Context, merchantID string, revision revisionSummary) (catalogResponse, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, public_id, sku, name, brand, category_id, subcategory_id, type_id, description, price,
		promo_price, stock, variants, images, validation_status, updated_at
		FROM merchant_products WHERE merchant_id = $1 AND revision_id = $2 ORDER BY created_at, id`,
		merchantID, revision.ID)
	if err != nil {
		return catalogResponse{}, err
	}
	defer rows.Close()
	items := make([]merchantProduct, 0)
	for rows.Next() {
		var item merchantProduct
		var promoPrice sql.NullInt64
		var variantsJSON, imagesJSON []byte
		if err := rows.Scan(&item.ID, &item.PublicID, &item.SKU, &item.Name, &item.Brand, &item.CategoryID, &item.SubcategoryID, &item.TypeID,
			&item.Description, &item.Price, &promoPrice, &item.Stock, &variantsJSON, &imagesJSON,
			&item.ValidationStatus, &item.UpdatedAt); err != nil {
			return catalogResponse{}, err
		}
		if promoPrice.Valid {
			item.PromoPrice = &promoPrice.Int64
		}
		if err := json.Unmarshal(variantsJSON, &item.Variants); err != nil {
			return catalogResponse{}, err
		}
		if err := json.Unmarshal(imagesJSON, &item.Images); err != nil {
			return catalogResponse{}, err
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return catalogResponse{}, err
	}
	return catalogResponse{Revision: revision, Items: items}, nil
}

func (s *service) createProducts(w http.ResponseWriter, r *http.Request, merchantID string, revision revisionSummary) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var input struct {
		Items []productInput `json:"items"`
	}
	if err := decodeStrictJSON(r, &input); err != nil || len(input.Items) == 0 || len(input.Items) > 500 {
		httpx.Error(w, http.StatusBadRequest, "fournissez entre 1 et 500 produits valides")
		return
	}
	categories, err := s.loadCategories(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "les catégories ROSERA sont indisponibles")
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de démarrer l'enregistrement")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, merchantID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce catalogue est verrouillé pendant sa validation")
		return
	}
	created := make([]string, 0, len(input.Items))
	for _, product := range input.Items {
		if err := validateProduct(product, categories); err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		id := uuid.NewString()
		if err := saveProduct(r.Context(), tx, merchantID, revision.ID, id, "merchant-"+uuid.NewString(), product, true); err != nil {
			httpx.Error(w, mapConstraintError(err), "impossible d'enregistrer un produit")
			return
		}
		created = append(created, id)
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider les produits")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"createdIds": created})
}

func (s *service) updateProduct(w http.ResponseWriter, r *http.Request, merchantID string, revision revisionSummary, id string) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var input productInput
	if err := decodeStrictJSON(r, &input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "produit invalide")
		return
	}
	categories, err := s.loadCategories(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "les catégories ROSERA sont indisponibles")
		return
	}
	if err := validateProduct(input, categories); err != nil {
		httpx.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de démarrer l'enregistrement")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, merchantID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce catalogue est verrouillé pendant sa validation")
		return
	}
	if err := saveProduct(r.Context(), tx, merchantID, revision.ID, id, "", input, false); err != nil {
		httpx.Error(w, mapConstraintError(err), "impossible de modifier le produit")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider le produit")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"id": id})
}

func (s *service) deleteProduct(w http.ResponseWriter, r *http.Request, merchantID string, revision revisionSummary, id string) {
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de supprimer le produit")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, merchantID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce catalogue est verrouillé pendant sa validation")
		return
	}
	result, err := tx.ExecContext(r.Context(), `DELETE FROM merchant_products
		WHERE id = $1 AND merchant_id = $2 AND revision_id = $3`, id, merchantID, revision.ID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de supprimer le produit")
		return
	}
	rowsAffected, err := result.RowsAffected()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier la suppression")
		return
	}
	if rowsAffected == 0 {
		httpx.Error(w, http.StatusNotFound, "produit marchand introuvable")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la suppression")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *service) createProductHandler(w http.ResponseWriter, r *http.Request) {
	s.createProductsHandler(w, r)
}

func (s *service) createProductsHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon modifiable")
		return
	}
	s.createProducts(w, r, merchantID, revision)
}

func (s *service) updateProductHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPut) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon modifiable")
		return
	}
	s.updateProduct(w, r, merchantID, revision, r.PathValue("id"))
}

func (s *service) deleteProductHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodDelete) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon modifiable")
		return
	}
	s.deleteProduct(w, r, merchantID, revision, r.PathValue("id"))
}

func (s *service) bulkUpdateHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPatch) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon modifiable")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	var input struct {
		IDs        []string `json:"ids"`
		Price      *int64   `json:"price"`
		PromoPrice *int64   `json:"promoPrice"`
		Stock      *int     `json:"stock"`
	}
	if err := decodeStrictJSON(r, &input); err != nil || len(input.IDs) == 0 || len(input.IDs) > 500 ||
		(input.Price == nil && input.PromoPrice == nil && input.Stock == nil) ||
		(input.Price != nil && *input.Price <= 0) || (input.PromoPrice != nil && *input.PromoPrice <= 0) ||
		(input.Stock != nil && *input.Stock < 0) {
		httpx.Error(w, http.StatusBadRequest, "modification groupée invalide")
		return
	}
	seen := make(map[string]struct{}, len(input.IDs))
	for _, id := range input.IDs {
		if strings.TrimSpace(id) != id || id == "" || len(id) > 64 {
			httpx.Error(w, http.StatusBadRequest, "identifiant de produit invalide")
			return
		}
		if _, exists := seen[id]; exists {
			httpx.Error(w, http.StatusBadRequest, "identifiants de produits dupliqués")
			return
		}
		seen[id] = struct{}{}
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de démarrer la modification groupée")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, merchantID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce catalogue est verrouillé pendant sa validation")
		return
	}
	updated := 0
	for _, id := range input.IDs {
		var currentPrice int64
		var currentPromo sql.NullInt64
		if err := tx.QueryRowContext(r.Context(), `SELECT price, promo_price FROM merchant_products
			WHERE id = $1 AND merchant_id = $2 AND revision_id = $3`, id, merchantID, revision.ID).
			Scan(&currentPrice, &currentPromo); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				httpx.Error(w, http.StatusNotFound, "un ou plusieurs produits sont introuvables dans ce brouillon")
			} else {
				httpx.Error(w, http.StatusInternalServerError, "impossible de lire le prix des produits")
			}
			return
		}
		nextPrice := currentPrice
		if input.Price != nil {
			nextPrice = *input.Price
		}
		if currentPromo.Valid && currentPromo.Int64 >= nextPrice {
			httpx.Error(w, http.StatusBadRequest, "le prix groupé doit rester supérieur au prix promotionnel existant")
			return
		}
		if input.PromoPrice != nil && *input.PromoPrice >= nextPrice {
			httpx.Error(w, http.StatusBadRequest, "le prix promotionnel doit rester inférieur au prix de vente")
			return
		}
		result, err := tx.ExecContext(r.Context(), `UPDATE merchant_products SET
			price = COALESCE($1, price), promo_price = COALESCE($2, promo_price), stock = COALESCE($3, stock), updated_at = NOW()
			WHERE id = $4 AND merchant_id = $5 AND revision_id = $6`,
			input.Price, input.PromoPrice, input.Stock, id, merchantID, revision.ID)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de modifier les produits")
			return
		}
		count, err := result.RowsAffected()
		if err != nil || count != 1 {
			httpx.Error(w, http.StatusNotFound, "un ou plusieurs produits sont introuvables dans ce brouillon")
			return
		}
		updated += int(count)
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider les modifications")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]int{"updated": updated})
}

func (s *service) submitHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	merchantID := identity.ID
	revision, err := s.ensureDraft(r.Context(), merchantID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon à soumettre")
		return
	}
	categories, err := s.loadCategories(r.Context())
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "les catégories ROSERA sont indisponibles")
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de soumettre le brouillon")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, merchantID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce brouillon a déjà été soumis")
		return
	}
	rows, err := tx.QueryContext(r.Context(), `SELECT sku, name, category_id, subcategory_id, type_id
		FROM merchant_products WHERE merchant_id = $1 AND revision_id = $2`, merchantID, revision.ID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier le brouillon")
		return
	}
	count := 0
	for rows.Next() {
		var p productInput
		if err := rows.Scan(&p.SKU, &p.Name, &p.CategoryID, &p.SubcategoryID, &p.TypeID); err != nil {
			rows.Close()
			httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier le brouillon")
			return
		}
		if err := validateCategorySelection(categories, p.CategoryID, p.SubcategoryID, p.TypeID); err != nil {
			rows.Close()
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		count++
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier le brouillon")
		return
	}
	rows.Close()
	if count == 0 {
		httpx.Error(w, http.StatusBadRequest, "ajoutez au moins un produit avant de soumettre")
		return
	}
	result, err := tx.ExecContext(r.Context(), `UPDATE merchant_catalog_revisions SET status = 'submitted', submitted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND merchant_id = $2 AND status = 'draft'`, revision.ID, merchantID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de soumettre le brouillon")
		return
	}
	updated, err := result.RowsAffected()
	if err != nil || updated != 1 {
		httpx.Error(w, http.StatusConflict, "le brouillon a déjà été soumis")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO merchant_audit_events
		(id, actor_type, actor_id, action, resource_id, details)
		VALUES ($1, 'merchant', $2, 'revision_submitted', $3, jsonb_build_object('version', $4::integer))`,
		uuid.NewString(), merchantID, revision.ID, revision.Version); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de journaliser la soumission")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la soumission")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"id": revision.ID, "status": "submitted"})
}

func lockDraft(ctx context.Context, tx *sql.Tx, merchantID, revisionID string) error {
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM merchant_catalog_revisions
		WHERE id = $1 AND merchant_id = $2 FOR UPDATE`, revisionID, merchantID).Scan(&status); err != nil {
		return err
	}
	if status != "draft" {
		return draftConflictError("catalogue non modifiable")
	}
	return nil
}

func decodeStrictJSON(r *http.Request, destination any) error {
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(destination); err != nil {
		return err
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		return errors.New("request must contain one JSON value")
	}
	return nil
}

func validateProduct(input productInput, categories []categoryDefinition) error {
	input.SKU = strings.TrimSpace(input.SKU)
	input.Name = strings.TrimSpace(input.Name)
	if input.SKU == "" || len(input.SKU) > 100 {
		return errors.New("la référence SKU est obligatoire (100 caractères maximum)")
	}
	if input.Name == "" || len(input.Name) > 200 {
		return errors.New("le nom est obligatoire (200 caractères maximum)")
	}
	if len(input.Brand) > 120 {
		return errors.New("la marque dépasse 120 caractères")
	}
	if len(input.Description) > 10000 {
		return errors.New("la description dépasse 10 000 caractères")
	}
	if input.Price <= 0 || (input.PromoPrice != nil && (*input.PromoPrice <= 0 || *input.PromoPrice >= input.Price)) {
		return errors.New("les prix du produit sont invalides")
	}
	if input.CategoryID != strings.TrimSpace(input.CategoryID) ||
		input.SubcategoryID != strings.TrimSpace(input.SubcategoryID) ||
		input.TypeID != strings.TrimSpace(input.TypeID) {
		return errors.New("les identifiants de catégorie ne doivent pas contenir d'espaces")
	}
	if input.Stock < 0 || len(input.Variants) > 100 || len(input.Images) > 4 {
		return errors.New("stock, variantes ou images invalides")
	}
	if err := validateCategorySelection(categories, input.CategoryID, input.SubcategoryID, input.TypeID); err != nil {
		return err
	}
	for _, variant := range input.Variants {
		label := strings.TrimSpace(variant.Label)
		name, value := strings.TrimSpace(variant.Name), strings.TrimSpace(variant.Value)
		if (label == "" && (name == "" || value == "")) || variant.Stock < 0 ||
			len(variant.Name) > 100 || len(variant.Value) > 100 || len(variant.Label) > 200 || len(variant.SKU) > 100 {
			return errors.New("une variante est invalide")
		}
		if variant.Price != nil && *variant.Price <= 0 {
			return errors.New("le prix d'une variante est invalide")
		}
	}
	return nil
}

func isMerchantImageID(id string) bool {
	if len(id) != 32 {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil
}

func saveProduct(ctx context.Context, tx *sql.Tx, merchantID, revisionID, id, publicID string, input productInput, create bool) error {
	input.SKU = strings.TrimSpace(input.SKU)
	input.Name = strings.TrimSpace(input.Name)
	if input.Variants == nil {
		input.Variants = []merchantVariant{}
	}
	if input.Images == nil {
		input.Images = []string{}
	}
	variants, err := json.Marshal(input.Variants)
	if err != nil {
		return err
	}
	images, err := json.Marshal(input.Images)
	if err != nil {
		return err
	}
	for _, imageID := range input.Images {
		if !isMerchantImageID(imageID) {
			return errors.New("les images doivent référencer des fichiers marchands importés")
		}
		var owned bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM merchant_images WHERE id = $1 AND merchant_id = $2)`,
			imageID, merchantID).Scan(&owned); err != nil {
			return err
		}
		if !owned {
			return errors.New("une image n'appartient pas à ce compte marchand")
		}
	}
	if create {
		_, err = tx.ExecContext(ctx, `INSERT INTO merchant_products
			(id, public_id, merchant_id, revision_id, sku, name, brand, category_id, subcategory_id, type_id, description, price, promo_price, stock, variants, images, validation_status)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb, 'draft')`,
			id, publicID, merchantID, revisionID, input.SKU, input.Name, input.Brand, input.CategoryID, input.SubcategoryID, input.TypeID,
			input.Description, input.Price, input.PromoPrice, input.Stock, string(variants), string(images))
		return err
	}
	result, err := tx.ExecContext(ctx, `UPDATE merchant_products SET
		sku = $1, name = $2, brand = $3, category_id = $4, subcategory_id = $5, type_id = $6, description = $7,
		price = $8, promo_price = $9, stock = $10, variants = $11::jsonb, images = $12::jsonb,
		validation_status = 'draft', updated_at = NOW()
		WHERE id = $13 AND merchant_id = $14 AND revision_id = $15`,
		input.SKU, input.Name, input.Brand, input.CategoryID, input.SubcategoryID, input.TypeID, input.Description,
		input.Price, input.PromoPrice, input.Stock, string(variants), string(images), id, merchantID, revisionID)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count != 1 {
		return sql.ErrNoRows
	}
	return nil
}

func mapConstraintError(err error) int {
	if errors.Is(err, sql.ErrNoRows) {
		return http.StatusNotFound
	}
	if strings.Contains(strings.ToLower(err.Error()), "unique") {
		return http.StatusConflict
	}
	if strings.Contains(err.Error(), "image") {
		return http.StatusBadRequest
	}
	return http.StatusInternalServerError
}

func (s *service) bulkUpdateProductsHandler(w http.ResponseWriter, r *http.Request) {
	s.bulkUpdateHandler(w, r)
}

func (s *service) bulkDeleteProductsHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodDelete) {
		return
	}
	identity, ok := s.merchantFromRequest(r)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "authentification marchande requise")
		return
	}
	revision, err := s.ensureDraft(r.Context(), identity.ID)
	if err != nil || revision.Status != "draft" {
		httpx.Error(w, http.StatusConflict, "aucun brouillon modifiable")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	var input struct {
		IDs []string `json:"ids"`
	}
	if err := decodeStrictJSON(r, &input); err != nil || len(input.IDs) == 0 || len(input.IDs) > 500 {
		httpx.Error(w, http.StatusBadRequest, "sélection de produits invalide")
		return
	}
	selected := make(map[string]struct{}, len(input.IDs))
	for _, id := range input.IDs {
		if strings.TrimSpace(id) != id || id == "" || len(id) > 64 {
			httpx.Error(w, http.StatusBadRequest, "identifiant de produit invalide")
			return
		}
		if _, exists := selected[id]; exists {
			httpx.Error(w, http.StatusBadRequest, "identifiants de produits dupliqués")
			return
		}
		selected[id] = struct{}{}
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de démarrer la suppression")
		return
	}
	defer tx.Rollback()
	if err := lockDraft(r.Context(), tx, identity.ID, revision.ID); err != nil {
		httpx.Error(w, http.StatusConflict, "ce catalogue est verrouillé pendant sa validation")
		return
	}
	for id := range selected {
		result, err := tx.ExecContext(r.Context(), `DELETE FROM merchant_products
			WHERE id = $1 AND merchant_id = $2 AND revision_id = $3`, id, identity.ID, revision.ID)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de supprimer les produits")
			return
		}
		count, err := result.RowsAffected()
		if err != nil || count != 1 {
			httpx.Error(w, http.StatusNotFound, "un ou plusieurs produits sont introuvables dans ce brouillon")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la suppression")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]int{"deleted": len(selected)})
}
