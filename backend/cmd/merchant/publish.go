package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type publicProductVariant struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Price    int64  `json:"price"`
	Stock    *int   `json:"stock,omitempty"`
	OldPrice *int64 `json:"oldPrice,omitempty"`
}

type publicProduct struct {
	ID          string                 `json:"id"`
	SKU         string                 `json:"sku"`
	Name        string                 `json:"name"`
	Brand       string                 `json:"brand"`
	Category    string                 `json:"category"`
	Subcategory string                 `json:"subcategory"`
	Type        string                 `json:"type"`
	Price       int64                  `json:"price"`
	OldPrice    *int64                 `json:"oldPrice,omitempty"`
	Rating      float64                `json:"rating"`
	Reviews     int                    `json:"reviews"`
	Stock       *int                   `json:"stock"`
	Active      bool                   `json:"active"`
	Description string                 `json:"description"`
	Images      []string               `json:"images"`
	Variants    []publicProductVariant `json:"variants"`
	Tint        []string               `json:"tint"`
}

func (s *service) publishRevision(r *http.Request, revisionID, actorEmail string) error {
	var revision revisionSummary
	var merchantID string
	err := s.db.QueryRowContext(r.Context(), `SELECT merchant_id FROM merchant_catalog_revisions WHERE id = $1`, revisionID).
		Scan(&merchantID)
	if err == nil {
		revision, err = s.revisionSummary(r.Context(), merchantID, revisionID)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return errors.New("révision introuvable")
	}
	if err != nil {
		return fmt.Errorf("charger la révision: %w", err)
	}
	if revision.Status != "approved" {
		return errors.New("seule une révision approuvée peut être publiée")
	}
	current, err := s.readCatalog(r.Context(), merchantID, revision)
	if err != nil {
		return fmt.Errorf("lire la révision approuvée: %w", err)
	}

	var previousRevisionID sql.NullString
	if err := s.db.QueryRowContext(r.Context(), `SELECT current_published_revision_id
		FROM merchant_catalogs WHERE merchant_id = $1`, merchantID).Scan(&previousRevisionID); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("lire la version publiée: %w", err)
	}
	toPublish := make([]publicProduct, 0, len(current.Items))
	currentPublicIDs := make(map[string]bool, len(current.Items))
	for _, item := range current.Items {
		product, err := s.toPublicProduct(r.Context(), r.Header.Get("Authorization"), merchantID, item)
		if err != nil {
			return fmt.Errorf("préparer le produit %q: %w", item.Name, err)
		}
		currentPublicIDs[item.PublicID] = true
		toPublish = append(toPublish, product)
	}
	if previousRevisionID.Valid {
		previousSummary, err := s.revisionSummary(r.Context(), merchantID, previousRevisionID.String)
		if err != nil {
			return fmt.Errorf("lire la version précédente: %w", err)
		}
		previous, err := s.readCatalog(r.Context(), merchantID, previousSummary)
		if err != nil {
			return fmt.Errorf("lire le catalogue publié: %w", err)
		}
		for _, item := range previous.Items {
			if currentPublicIDs[item.PublicID] {
				continue
			}
			product, err := s.toPublicProduct(r.Context(), r.Header.Get("Authorization"), merchantID, item)
			if err != nil {
				return fmt.Errorf("préparer l'archivage du produit %q: %w", item.Name, err)
			}
			product.Active = false
			toPublish = append(toPublish, product)
		}
	}
	if len(toPublish) == 0 {
		return errors.New("une révision sans produit ne peut pas être publiée")
	}
	if len(toPublish) > 500 {
		return errors.New("la révision dépasse la limite de 500 produits publiables")
	}
	if err := s.pushProducts(r.Context(), r.Header.Get("Authorization"), toPublish); err != nil {
		return fmt.Errorf("publier dans le catalogue ROSERA: %w", err)
	}

	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		return fmt.Errorf("finaliser la publication: %w", err)
	}
	defer tx.Rollback()
	var status string
	if err := tx.QueryRowContext(r.Context(), `SELECT status FROM merchant_catalog_revisions WHERE id = $1 FOR UPDATE`, revisionID).Scan(&status); err != nil {
		return fmt.Errorf("vérifier le statut de publication: %w", err)
	}
	if status != "approved" {
		return errors.New("le statut de la révision a changé pendant la publication")
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE merchant_catalog_revisions
		SET status = 'published', published_at = NOW(), updated_at = NOW() WHERE id = $1`, revisionID); err != nil {
		return fmt.Errorf("marquer la révision publiée: %w", err)
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE merchant_catalogs
		SET current_published_revision_id = $1 WHERE merchant_id = $2`, revisionID, merchantID); err != nil {
		return fmt.Errorf("mettre à jour la version publiée: %w", err)
	}
	if err := userAudit(r.Context(), tx, "admin", actorEmail, "merchant_revision_published", revisionID, nil); err != nil {
		return fmt.Errorf("journaliser la publication: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("valider la publication: %w", err)
	}
	// La mise en ligne est l'aboutissement que le marchand attend : c'est le
	// moment où ses produits deviennent visibles, et il a besoin de le savoir
	// pour vérifier sa vitrine.
	if email, nom, err := s.destinataireMarchand(r.Context(), merchantID); err != nil {
		log.Printf("publication %s: destinataire introuvable: %v", revisionID, err)
	} else {
		s.previenirMarchand(r.Context(), decisionMarchandCourrier{
			Evenement: "publie", RevisionID: revisionID, Email: email, Nom: nom,
			Version: revision.Version, Produits: len(current.Items),
		})
	}
	return nil
}

func (s *service) revisionSummary(ctx context.Context, merchantID, revisionID string) (revisionSummary, error) {
	row := s.db.QueryRowContext(ctx, `SELECT `+revisionColumns+`
		FROM merchant_catalog_revisions WHERE id = $1 AND merchant_id = $2`, revisionID, merchantID)
	return scanRevision(row.Scan)
}

func (s *service) toPublicProduct(ctx context.Context, adminAuthorization, merchantID string, item merchantProduct) (publicProduct, error) {
	images := make([]string, 0, len(item.Images))
	for _, imageID := range item.Images {
		publicURL, err := s.ensurePublicImage(ctx, adminAuthorization, merchantID, imageID)
		if err != nil {
			return publicProduct{}, err
		}
		images = append(images, publicURL)
	}
	price := item.Price
	var oldPrice *int64
	if item.PromoPrice != nil {
		oldPrice = &price
		price = *item.PromoPrice
	}
	stock := item.Stock
	variants := make([]publicProductVariant, 0, len(item.Variants))
	for _, variant := range item.Variants {
		label := strings.TrimSpace(variant.Label)
		if label == "" {
			label = strings.TrimSpace(strings.Join([]string{variant.Name, variant.Value}, " "))
		}
		if label == "" {
			return publicProduct{}, errors.New("une variante doit avoir un libellé")
		}
		variantPrice := item.Price
		if variant.Price != nil {
			variantPrice = *variant.Price
		}
		if variantPrice <= 0 {
			return publicProduct{}, errors.New("le prix d'une variante est invalide")
		}
		variants = append(variants, publicProductVariant{
			ID:    "variant-" + item.PublicID + "-" + fmt.Sprint(len(variants)+1),
			Label: label, Price: variantPrice, Stock: intPointer(variant.Stock),
		})
	}
	return publicProduct{
		ID: item.PublicID, SKU: item.SKU, Name: item.Name, Brand: item.Brand, Category: item.CategoryID,
		Subcategory: item.SubcategoryID, Type: item.TypeID, Price: price, OldPrice: oldPrice,
		Rating: 0, Reviews: 0, Stock: &stock, Active: true, Description: item.Description,
		Images: images, Variants: variants, Tint: []string{"#f5e9e6", "#fff8f6"},
	}, nil
}

func intPointer(value int) *int { return &value }

func (s *service) ensurePublicImage(ctx context.Context, adminAuthorization, merchantID, imageID string) (string, error) {
	var storageKey, contentType, publicURL string
	err := s.db.QueryRowContext(ctx, `SELECT storage_key, content_type, public_url
		FROM merchant_images WHERE id = $1 AND merchant_id = $2`, imageID, merchantID).
		Scan(&storageKey, &contentType, &publicURL)
	if err != nil {
		return "", errors.New("image marchande introuvable")
	}
	if publicURL != "" {
		return publicURL, nil
	}
	if filepath.Base(storageKey) != storageKey {
		return "", errors.New("chemin d'image marchande invalide")
	}
	file, err := os.Open(filepath.Join(s.mediaDir, storageKey))
	if err != nil {
		return "", errors.New("fichier image marchand absent")
	}
	defer file.Close()

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("fichiers", filepath.Base(storageKey))
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(part, file); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.catalogURL+"/v1/catalog/media", body)
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", adminAuthorization)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	client := &http.Client{Timeout: 45 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("l'API média a répondu HTTP %d", response.StatusCode)
	}
	var result struct {
		Items []struct {
			URL string `json:"url"`
		} `json:"items"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&result); err != nil {
		return "", err
	}
	if len(result.Items) != 1 || !strings.HasPrefix(result.Items[0].URL, "/v1/catalog/media/") {
		return "", errors.New("réponse invalide du service d'images")
	}
	publicURL = result.Items[0].URL
	if _, err := s.db.ExecContext(ctx, `UPDATE merchant_images SET public_url = $1 WHERE id = $2 AND merchant_id = $3`,
		publicURL, imageID, merchantID); err != nil {
		return "", err
	}
	return publicURL, nil
}

func (s *service) pushProducts(ctx context.Context, adminAuthorization string, products []publicProduct) error {
	body, err := json.Marshal(map[string]any{"mode": "remplacer", "products": products})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.catalogURL+"/v1/catalog/products/bulk", bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", adminAuthorization)
	request.Header.Set("Content-Type", "application/json")
	response, err := s.httpClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusCreated {
		detail, _ := io.ReadAll(io.LimitReader(response.Body, 2048))
		return fmt.Errorf("l'API catalogue a répondu HTTP %d: %s", response.StatusCode, strings.TrimSpace(string(detail)))
	}
	return nil
}
