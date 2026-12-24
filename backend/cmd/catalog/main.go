package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

const productPath = "/v1/catalog/products"
const brandPath = "/v1/catalog/brands"
const stockMovementsPath = "/v1/catalog/stock-movements"
const homeContentPath = "/v1/catalog/home-content"
const cartsPath = "/v1/catalog/carts"
const abandonedCartsPath = "/v1/catalog/abandoned-carts"
const homeNavigationPath = "/v1/catalog/home-navigation"
const adminConfigPath = "/v1/catalog/admin-config/"

var adminConfigKeys = map[string]struct{}{
	"promotions": {}, "loyalty-tiers": {}, "shipping-methods": {}, "payment-methods": {},
	"catalog-categories": {}, "collections": {}, "store-settings": {}, "content-links": {}, "samples": {}, "header-banners": {},
	"stock-low-threshold": {},
}

type productInput struct {
	ID              string         `json:"id"`
	Name            string         `json:"name"`
	Brand           string         `json:"brand"`
	Category        string         `json:"category"`
	Price           int64          `json:"price"`
	OldPrice        *int64         `json:"oldPrice"`
	Rating          *float64       `json:"rating"`
	Reviews         *int           `json:"reviews"`
	Stock           *int           `json:"stock"`
	Active          *bool          `json:"active"`
	Tint            []string       `json:"tint"`
	ParentProductID string         `json:"parentProductId"`
	ShadeLabel      string         `json:"shadeLabel"`
	ShadeColor      string         `json:"shadeColor"`
	Images          []string       `json:"images"`
	Story           []storyInput   `json:"story"`
	Variants        []variantInput `json:"variants"`
	// Prix d'achat en centimes d'euro et taux de marge visé, en pourcentage
	// du prix de vente. Jamais écrits dans payload_json : voir finance.go.
	CostEUR *int64   `json:"costEur"`
	Margin  *float64 `json:"margin"`
}

var errInvalidShadeAssociation = errors.New("invalid shade product association")

type brandInput struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type brandRecord struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	ProductCount int    `json:"productCount"`
}

type storyInput struct {
	Image string `json:"image"`
	Text  string `json:"text"`
}

type variantInput struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Price    int64  `json:"price"`
	Stock    *int   `json:"stock"`
	OldPrice *int64 `json:"oldPrice"`
}

func main() {
	port := env("CATALOG_PORT", "8082")
	db, err := database.Open(filepath.Join(env("DATA_DIR", "./data"), "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	startCartRetention(db)

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("catalog"))
	mux.HandleFunc(productPath+"/bulk", bulkProducts(db))
	mux.HandleFunc(brandPath, brands(db))
	mux.HandleFunc(brandPath+"/", brandByID(db))
	mux.HandleFunc(stockMovementsPath, stockMovements(db))
	mux.HandleFunc(homeContentPath, homeContent(db))
	mux.HandleFunc(homeNavigationPath, homeNavigation(db))
	mux.HandleFunc(adminConfigPath, adminConfig(db))
	mux.HandleFunc(abandonedCartsPath, abandonedCarts(db))
	mux.HandleFunc(cartsPath+"/", saveCart(db))
	// Images du catalogue: téléversement par l'administration, lecture publique.
	mux.HandleFunc(costsPath, costs(db))
	mux.HandleFunc(financeSettingsPath, financeSettings(db))
	mux.HandleFunc(mediaPath, media(db))
	mux.HandleFunc(mediaPath+"/", media(db))
	mux.HandleFunc(reviewsPath, reviewsAdmin(db))
	mux.HandleFunc(reviewsPath+"/", reviewsAdmin(db))
	// Avis sur l'achat : lecture publique pour l'accueil, dépôt par le lien
	// unique de l'invitation, modération réservée à la maison.
	mux.HandleFunc(shopReviewsPath, shopReviews(db))
	mux.HandleFunc(shopReviewsPath+"/", shopReviews(db))
	mux.HandleFunc(productPath+"/bulk-delete", deleteProducts(db))
	mux.HandleFunc(productPath, products(db))
	mux.HandleFunc(productPath+"/", products(db))

	log.Printf("catalog service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(httpx.Gzip(mux))))
}

func adminConfig(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, adminConfigPath)
		if key == "" || strings.Contains(key, "/") {
			httpx.Error(w, http.StatusNotFound, "configuration not found")
			return
		}
		if _, ok := adminConfigKeys[key]; !ok {
			httpx.Error(w, http.StatusNotFound, "configuration not found")
			return
		}

		switch r.Method {
		case http.MethodGet:
			var raw, updatedAt string
			err := db.QueryRowContext(r.Context(), `SELECT payload_json,updated_at FROM site_content WHERE content_key=?`,
				"admin-config:"+key).Scan(&raw, &updatedAt)
			if err == sql.ErrNoRows {
				httpx.JSON(w, http.StatusOK, map[string]any{"value": nil, "updatedAt": nil})
				return
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load configuration")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]any{"value": json.RawMessage(raw), "updatedAt": updatedAt})
		case http.MethodPut:
			if !requireAdmin(w, r) {
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var input struct {
				Value json.RawMessage `json:"value"`
			}
			if err := decoder.Decode(&input); err != nil || len(input.Value) == 0 {
				httpx.Error(w, http.StatusBadRequest, "a JSON object or array value is required")
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); err != io.EOF {
				httpx.Error(w, http.StatusBadRequest, "invalid configuration")
				return
			}
			trimmed := bytes.TrimSpace(input.Value)
			if len(trimmed) == 0 || (trimmed[0] != '{' && trimmed[0] != '[') || !json.Valid(trimmed) {
				httpx.Error(w, http.StatusBadRequest, "configuration must be a JSON object or array")
				return
			}
			now := time.Now().UTC().Format(time.RFC3339Nano)
			if _, err := db.ExecContext(r.Context(), `INSERT INTO site_content(content_key,payload_json,updated_at)
				VALUES(?,?,?) ON CONFLICT(content_key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at`,
				"admin-config:"+key, string(trimmed), now); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save configuration")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]any{"value": json.RawMessage(trimmed), "updatedAt": now})
		case http.MethodDelete:
			if !requireAdmin(w, r) {
				return
			}
			if _, err := db.ExecContext(r.Context(), `DELETE FROM site_content WHERE content_key=?`, "admin-config:"+key); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not reset configuration")
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

type cartLineInput struct {
	ProductID string `json:"productId"`
	VariantID string `json:"variantId"`
	Shade     string `json:"shade"`
	Quantity  int    `json:"qty"`
}

type abandonedCart struct {
	ID        string          `json:"id"`
	Items     []cartLineInput `json:"items"`
	UpdatedAt string          `json:"updatedAt"`
}

func saveCart(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPut) {
			return
		}
		cartID := strings.TrimPrefix(r.URL.Path, cartsPath+"/")
		if !validCartID(cartID) {
			httpx.Error(w, http.StatusBadRequest, "invalid cart id")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input struct {
			Items []cartLineInput `json:"items"`
		}
		if err := decoder.Decode(&input); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid cart")
			return
		}
		var trailing any
		if err := decoder.Decode(&trailing); err != io.EOF {
			httpx.Error(w, http.StatusBadRequest, "invalid cart")
			return
		}
		if err := validateCartItems(input.Items); err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		if len(input.Items) == 0 {
			if _, err := db.ExecContext(r.Context(), `DELETE FROM carts WHERE cart_id=? AND status='active'`, cartID); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not clear cart snapshot")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		items, err := json.Marshal(input.Items)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not encode cart")
			return
		}
		now := time.Now().UTC().Format(time.RFC3339Nano)
		_, err = db.ExecContext(r.Context(), `INSERT INTO carts(cart_id,items_json,status,created_at,updated_at)
			VALUES(?,?,'active',?,?)
			ON CONFLICT(cart_id) DO UPDATE SET items_json=excluded.items_json,updated_at=excluded.updated_at
			WHERE carts.status='active'`, cartID, string(items), now, now)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save cart")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func startCartRetention(db *database.DB) {
	cleanup := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := purgeExpiredCarts(ctx, db); err != nil {
			log.Printf("purge expired cart snapshots: %v", err)
		}
	}
	cleanup()
	go func() {
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			cleanup()
		}
	}()
}

func purgeExpiredCarts(ctx context.Context, db *database.DB) error {
	_, err := db.ExecContext(ctx, `DELETE FROM carts WHERE datetime(updated_at)<datetime('now','-90 days')`)
	return err
}

func validateCartItems(items []cartLineInput) error {
	if len(items) > 100 {
		return fmt.Errorf("a cart may contain at most 100 lines")
	}
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		if strings.TrimSpace(item.ProductID) == "" || len(item.ProductID) > 128 ||
			len(item.VariantID) > 128 || len(item.Shade) > 128 || item.Quantity < 1 || item.Quantity > 10 {
			return fmt.Errorf("each cart line requires a product id and quantity from 1 to 10")
		}
		key := item.ProductID + "\x00" + item.VariantID + "\x00" + item.Shade
		if seen[key] {
			return fmt.Errorf("cart lines must be unique")
		}
		seen[key] = true
	}
	return nil
}

func validCartID(id string) bool {
	if len(id) != 36 || id[8] != '-' || id[13] != '-' || id[18] != '-' || id[23] != '-' {
		return false
	}
	for i, char := range id {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			continue
		}
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f') || (char >= 'A' && char <= 'F')) {
			return false
		}
	}
	return true
}

func abandonedCarts(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		limit, offset := 25, 0
		if value := r.URL.Query().Get("limit"); value != "" {
			parsed, err := strconv.Atoi(value)
			if err != nil || parsed < 1 || parsed > 100 {
				httpx.Error(w, http.StatusBadRequest, "limit must be between 1 and 100")
				return
			}
			limit = parsed
		}
		if value := r.URL.Query().Get("offset"); value != "" {
			parsed, err := strconv.Atoi(value)
			if err != nil || parsed < 0 {
				httpx.Error(w, http.StatusBadRequest, "offset must be non-negative")
				return
			}
			offset = parsed
		}
		filter := `status='active' AND json_array_length(items_json)>0 AND datetime(updated_at)<=datetime('now','-24 hours')`
		var total int
		if err := db.QueryRowContext(r.Context(), `SELECT count(*) FROM carts WHERE `+filter).Scan(&total); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count abandoned carts")
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT cart_id,items_json,updated_at FROM carts WHERE `+filter+`
			ORDER BY updated_at DESC LIMIT ? OFFSET ?`, limit, offset)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load abandoned carts")
			return
		}
		defer rows.Close()
		items := make([]abandonedCart, 0)
		for rows.Next() {
			var item abandonedCart
			var raw string
			if err := rows.Scan(&item.ID, &raw, &item.UpdatedAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read abandoned carts")
				return
			}
			if err := json.Unmarshal([]byte(raw), &item.Items); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read abandoned cart details")
				return
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read abandoned carts")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
	}
}

type homeSlide struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Title    string `json:"title"`
	Subtitle string `json:"subtitle"`
	Src      string `json:"src"`
	Alt      string `json:"alt"`
}

func homeContent(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			var raw string
			err := db.QueryRowContext(r.Context(), `SELECT payload_json FROM site_content WHERE content_key='homepage-hero'`).Scan(&raw)
			if err == sql.ErrNoRows {
				httpx.CachedJSON(w, r, http.StatusOK, map[string]any{"items": []homeSlide{}},
					"public, max-age=300, stale-while-revalidate=600")
				return
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load homepage content")
				return
			}
			httpx.CachedJSON(w, r, http.StatusOK, json.RawMessage(raw),
				"public, max-age=300, stale-while-revalidate=600")
		case http.MethodPut:
			if !requireAdmin(w, r) {
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var input struct {
				Items []homeSlide `json:"items"`
			}
			if err := decoder.Decode(&input); err != nil {
				httpx.Error(w, http.StatusBadRequest, "invalid homepage content")
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); err != io.EOF {
				httpx.Error(w, http.StatusBadRequest, "invalid homepage content")
				return
			}
			if err := validateHomeSlides(input.Items); err != nil {
				httpx.Error(w, http.StatusBadRequest, err.Error())
				return
			}
			payload, err := json.Marshal(map[string]any{"items": input.Items})
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not encode homepage content")
				return
			}
			_, err = db.ExecContext(r.Context(), `INSERT INTO site_content(content_key,payload_json,updated_at)
				VALUES('homepage-hero',?,CURRENT_TIMESTAMP)
				ON CONFLICT(content_key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at`, string(payload))
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save homepage content")
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			httpx.JSON(w, http.StatusOK, json.RawMessage(payload))
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func validateHomeSlides(items []homeSlide) error {
	if len(items) > 10 {
		return fmt.Errorf("homepage may have at most 10 slides")
	}
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		if item.ID == "" || len(item.ID) > 64 || strings.TrimSpace(item.ID) != item.ID || seen[item.ID] {
			return fmt.Errorf("each slide requires a unique id")
		}
		seen[item.ID] = true
		if item.Type != "image" || strings.TrimSpace(item.Title) == "" || len(item.Title) > 120 ||
			len(item.Subtitle) > 300 || len(item.Alt) > 200 {
			return fmt.Errorf("each slide requires image type, a title up to 120 characters, subtitle up to 300 and alt text up to 200")
		}
		if strings.TrimSpace(item.Src) != item.Src || len(item.Src) > 500 ||
			!strings.HasPrefix(item.Src, "/imgs/") || strings.ContainsAny(item.Src, `?#\%`) ||
			path.Clean(item.Src) != item.Src || strings.Contains(item.Src, "//") {
			return fmt.Errorf("slide images must use a local /imgs/ path without query strings")
		}
	}
	return nil
}

type homeNavigationItem struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Href  string `json:"href"`
}

func homeNavigation(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			var raw string
			err := db.QueryRowContext(r.Context(), `SELECT payload_json FROM site_content WHERE content_key='homepage-navigation'`).Scan(&raw)
			if err == sql.ErrNoRows {
				httpx.CachedJSON(w, r, http.StatusOK, map[string]any{"items": []homeNavigationItem{}},
					"public, max-age=300, stale-while-revalidate=600")
				return
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load homepage navigation")
				return
			}
			httpx.CachedJSON(w, r, http.StatusOK, json.RawMessage(raw),
				"public, max-age=300, stale-while-revalidate=600")
		case http.MethodPut:
			if !requireAdmin(w, r) {
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var input struct {
				Items []homeNavigationItem `json:"items"`
			}
			if err := decoder.Decode(&input); err != nil {
				httpx.Error(w, http.StatusBadRequest, "invalid homepage navigation")
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); err != io.EOF {
				httpx.Error(w, http.StatusBadRequest, "invalid homepage navigation")
				return
			}
			if err := validateHomeNavigation(input.Items); err != nil {
				httpx.Error(w, http.StatusBadRequest, err.Error())
				return
			}
			payload, err := json.Marshal(map[string]any{"items": input.Items})
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not encode homepage navigation")
				return
			}
			_, err = db.ExecContext(r.Context(), `INSERT INTO site_content(content_key,payload_json,updated_at)
				VALUES('homepage-navigation',?,CURRENT_TIMESTAMP)
				ON CONFLICT(content_key) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at`, string(payload))
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save homepage navigation")
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			httpx.JSON(w, http.StatusOK, json.RawMessage(payload))
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func validateHomeNavigation(items []homeNavigationItem) error {
	if len(items) > 12 {
		return fmt.Errorf("homepage navigation may have at most 12 links")
	}
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		if item.ID == "" || len(item.ID) > 64 || strings.TrimSpace(item.ID) != item.ID || seen[item.ID] {
			return fmt.Errorf("each navigation link requires a unique id")
		}
		seen[item.ID] = true
		if strings.TrimSpace(item.Label) == "" || len(item.Label) > 50 || !validInternalHref(item.Href) {
			return fmt.Errorf("each navigation link requires a label and an internal site path")
		}
	}
	return nil
}

func validInternalHref(href string) bool {
	if len(href) == 0 || len(href) > 200 || !strings.HasPrefix(href, "/") ||
		strings.HasPrefix(href, "//") || strings.ContainsAny(href, `\\#%`) {
		return false
	}
	for _, char := range href {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') || strings.ContainsRune("/?&=_-", char) {
			continue
		}
		return false
	}
	route := strings.SplitN(href, "?", 2)[0]
	return path.Clean(route) == route
}

func products(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimSuffix(r.URL.Path, "/")
		if path != productPath {
			parts := strings.Split(strings.TrimPrefix(path, productPath+"/"), "/")
			if len(parts) == 2 && parts[1] == "stock" {
				adjustProductStock(db, w, r, parts[0])
				return
			}
			if len(parts) == 2 && parts[1] == "reviews" {
				productReviews(db, w, r, parts[0])
				return
			}
			// Dépôt des photos d'un avis. Séparé du dépôt de l'avis parce
			// qu'une image voyage en multipart et le texte en JSON : les
			// mêler obligerait à lire tout le formulaire avant de savoir
			// si l'acheteuse a seulement le droit d'écrire.
			if len(parts) == 2 && parts[1] == "review-photos" {
				reviewPhotoUpload(db, w, r, parts[0])
				return
			}
			// « utile » sur un avis précis : /{produit}/reviews/{avis}/utile
			if len(parts) == 4 && parts[1] == "reviews" && parts[3] == "utile" {
				voteReviewHelpful(db, w, r, parts[0], parts[2])
				return
			}
			if len(parts) != 1 || parts[0] == "" {
				httpx.Error(w, http.StatusNotFound, "product not found")
				return
			}
			productByID(db, w, r, parts[0])
			return
		}

		switch r.Method {
		case http.MethodGet:
			cacheable := r.URL.Query().Get("all") != "true"
			cacheKey := ""
			cacheGeneration := uint64(0)
			if cacheable {
				cacheKey = productListCacheKey(r)
				unlock := productResponses.lockKey(db, cacheKey)
				defer unlock()
				if cached, ok := productResponses.get(db, cacheKey); ok {
					httpx.CachedResponse(w, r, http.StatusOK, cached.body, cached.etag, productListCacheControl)
					return
				}
				cacheGeneration = productResponses.generation(db)
			}
			includeInactive := r.URL.Query().Get("all") == "true"
			if includeInactive && !requireAdmin(w, r) {
				return
			}
			fields, err := parseProductFields(r.URL.Query().Get("fields"))
			if err != nil {
				httpx.Error(w, http.StatusBadRequest, err.Error())
				return
			}
			page, limit, paginated, err := parseProductPagination(r)
			if err != nil {
				httpx.Error(w, http.StatusBadRequest, err.Error())
				return
			}
			view := r.URL.Query().Get("view")
			if view != "" && view != "home" {
				httpx.Error(w, http.StatusBadRequest, "invalid product view")
				return
			}
			if view == "home" && r.URL.Query().Get("page") != "" {
				httpx.Error(w, http.StatusBadRequest, "homepage product view cannot use a page")
				return
			}
			if view == "home" && includeInactive {
				httpx.Error(w, http.StatusBadRequest, "homepage product view cannot include inactive products")
				return
			}
			homepageLimit := 32
			if view == "home" && paginated {
				homepageLimit = limit
			}

			where := " WHERE active = 1"
			if includeInactive {
				where = ""
			}
			paginateQuery := paginated && view != "home"
			var total int
			if err := db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM products`+where).Scan(&total); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not count products")
				return
			}
			query := `SELECT payload_json FROM products` + where + ` ORDER BY name COLLATE NOCASE,id COLLATE NOCASE`
			if paginateQuery {
				query += ` LIMIT ? OFFSET ?`
			}
			var rows *sql.Rows
			if paginateQuery {
				rows, err = db.QueryContext(r.Context(), query, limit, (page-1)*limit)
			} else {
				rows, err = db.QueryContext(r.Context(), query)
			}
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load products")
				return
			}
			defer rows.Close()
			items := make([]json.RawMessage, 0)
			for rows.Next() {
				var raw string
				if err := rows.Scan(&raw); err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not read products")
					return
				}
				items = append(items, json.RawMessage(raw))
			}
			if err := rows.Err(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read products")
				return
			}
			if view == "home" {
				items, err = selectHomepageProducts(items)
				if err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not select homepage products")
					return
				}
				total = len(items)
				if len(items) > homepageLimit {
					items = items[:homepageLimit]
				}
			}
			if len(fields) > 0 {
				for index, item := range items {
					items[index], err = projectProductFields(item, fields)
					if err != nil {
						httpx.Error(w, http.StatusInternalServerError, "could not project product fields")
						return
					}
				}
			}
			response := map[string]any{"items": items, "total": total}
			if paginated {
				response["page"] = page
				response["limit"] = limit
				response["hasMore"] = page*limit < total
			}
			body, err := json.Marshal(response)
			if err != nil {
				log.Printf("encode product list response: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not encode response")
				return
			}
			etag := httpx.ResponseETag(body)
			cacheControl := productListCacheControl
			if includeInactive {
				cacheControl = "no-store"
			} else if cacheable {
				productResponses.setIfGeneration(db, cacheKey, body, etag, cacheGeneration)
			}
			httpx.CachedResponse(w, r, http.StatusOK, body, etag, cacheControl)
		case http.MethodPost:
			if !requireAdmin(w, r) {
				return
			}
			raw, input, err := decodeProduct(w, r)
			if err != nil {
				httpx.Error(w, http.StatusBadRequest, err.Error())
				return
			}
			if err := insertProduct(r.Context(), db, raw, input); err != nil {
				if errors.Is(err, errInvalidShadeAssociation) {
					httpx.Error(w, http.StatusBadRequest, err.Error())
					return
				}
				if strings.Contains(err.Error(), "UNIQUE constraint failed") {
					httpx.Error(w, http.StatusConflict, "product id already exists")
					return
				}
				log.Printf("create product: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "could not save product")
				return
			}
			invalidateProductListCache(db)
			httpx.JSON(w, http.StatusCreated, raw)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

var productFieldNames = map[string]struct{}{
	"id": {}, "slug": {}, "name": {}, "brand": {}, "category": {}, "subcategory": {}, "type": {},
	"price": {}, "oldPrice": {}, "rating": {}, "reviews": {}, "description": {}, "seoTitle": {},
	"seoDescription": {}, "parentProductId": {}, "shadeLabel": {}, "shadeColor": {}, "shades": {},
	"volume": {}, "images": {}, "thumbnail": {}, "highlights": {}, "ingredients": {}, "usage": {},
	"story": {}, "variants": {}, "stock": {}, "engravable": {}, "noPromo": {}, "isNew": {},
	"isBestSeller": {}, "tint": {}, "collection": {},
}

func parseProductFields(value string) (map[string]struct{}, error) {
	if value == "" {
		return nil, nil
	}
	fields := make(map[string]struct{})
	for _, field := range strings.Split(value, ",") {
		field = strings.TrimSpace(field)
		if _, ok := productFieldNames[field]; !ok {
			return nil, fmt.Errorf("unknown product field %q", field)
		}
		fields[field] = struct{}{}
	}
	return fields, nil
}

func parseProductPagination(r *http.Request) (page, limit int, paginated bool, err error) {
	query := r.URL.Query()
	pageValue, limitValue := query.Get("page"), query.Get("limit")
	if pageValue == "" && limitValue == "" {
		return 0, 0, false, nil
	}
	page, limit = 1, 24
	if pageValue != "" {
		page, err = strconv.Atoi(pageValue)
		if err != nil || page < 1 || page > 1_000_000 {
			return 0, 0, false, fmt.Errorf("page must be between 1 and 1000000")
		}
	}
	if limitValue != "" {
		limit, err = strconv.Atoi(limitValue)
		if err != nil || limit < 1 || limit > 100 {
			return 0, 0, false, fmt.Errorf("limit must be between 1 and 100")
		}
	}
	return page, limit, true, nil
}

func selectHomepageProducts(items []json.RawMessage) ([]json.RawMessage, error) {
	const maxRailItems = 8
	type productSummary struct {
		ID              string `json:"id"`
		Category        string `json:"category"`
		ParentProductID string `json:"parentProductId"`
		IsBestSeller    bool   `json:"isBestSeller"`
	}
	summaries := make([]productSummary, len(items))
	productIDs := make(map[string]struct{}, len(items))
	for index, item := range items {
		if err := json.Unmarshal(item, &summaries[index]); err != nil {
			return nil, err
		}
		if summaries[index].ID == "" {
			return nil, errors.New("product is missing an id")
		}
		productIDs[summaries[index].ID] = struct{}{}
	}

	selected := make(map[string]struct{})
	generalCount := 0
	bestSellerCount := 0
	for _, product := range summaries {
		_, hasParent := productIDs[product.ParentProductID]
		isShadeChild := product.ParentProductID != "" && hasParent
		if !isShadeChild && generalCount < maxRailItems {
			selected[product.ID] = struct{}{}
			generalCount++
		}
		if !isShadeChild && product.IsBestSeller && bestSellerCount < maxRailItems {
			selected[product.ID] = struct{}{}
			bestSellerCount++
		}
		if product.Category == "maquillage" {
			selected[product.ID] = struct{}{}
		}
	}

	homepage := make([]json.RawMessage, 0, len(selected))
	for index, item := range items {
		if _, ok := selected[summaries[index].ID]; ok {
			homepage = append(homepage, item)
		}
	}
	return homepage, nil
}

func projectProductFields(item json.RawMessage, fields map[string]struct{}) (json.RawMessage, error) {
	var product map[string]json.RawMessage
	if err := json.Unmarshal(item, &product); err != nil {
		return nil, err
	}
	projected := make(map[string]json.RawMessage, len(fields))
	for field := range fields {
		switch field {
		case "thumbnail":
			var images []json.RawMessage
			if err := json.Unmarshal(product["images"], &images); err != nil && len(product["images"]) > 0 {
				return nil, err
			}
			if len(images) > 0 {
				projected[field] = images[0]
			}
		case "slug":
			value, ok := product[field]
			if !ok {
				value = product["id"]
			}
			if len(value) > 0 {
				projected[field] = value
			}
		default:
			if value, ok := product[field]; ok {
				projected[field] = value
			}
		}
	}
	result, err := json.Marshal(projected)
	return result, err
}

type stockAdjustmentInput struct {
	Stock     *int   `json:"stock"`
	VariantID string `json:"variantId"`
	Reason    string `json:"reason"`
}

type stockMovement struct {
	ID          string  `json:"id"`
	ProductID   string  `json:"productId"`
	ProductName string  `json:"productName"`
	VariantID   *string `json:"variantId"`
	Quantity    int     `json:"quantity"`
	Reason      string  `json:"reason"`
	OrderID     *string `json:"orderId"`
	CreatedAt   string  `json:"createdAt"`
	UnitCost    *int64  `json:"unitCost"`
	Currency    string  `json:"currency"`
}

func adjustProductStock(db *database.DB, w http.ResponseWriter, r *http.Request, productID string) {
	if !httpx.Method(w, r, http.MethodPatch) {
		return
	}
	if !requireAdmin(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input stockAdjustmentInput
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid stock adjustment")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid stock adjustment")
		return
	}
	if input.Stock == nil || *input.Stock < 0 || *input.Stock > 1_000_000_000 {
		httpx.Error(w, http.StatusBadRequest, "a stock value between 0 and 1000000000 is required")
		return
	}
	if strings.TrimSpace(input.Reason) == "" || len(input.Reason) > 250 {
		httpx.Error(w, http.StatusBadRequest, "a reason of at most 250 characters is required")
		return
	}
	input.Reason = strings.TrimSpace(input.Reason)
	if len(input.VariantID) > 128 {
		httpx.Error(w, http.StatusBadRequest, "invalid variant id")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not start stock adjustment")
		return
	}
	defer tx.Rollback()

	var productPayload string
	var parentStock sql.NullInt64
	if err := tx.QueryRowContext(r.Context(), `SELECT stock,payload_json FROM products WHERE id=?`, productID).
		Scan(&parentStock, &productPayload); err != nil {
		if err == sql.ErrNoRows {
			httpx.Error(w, http.StatusNotFound, "product not found")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "could not load product stock")
		}
		return
	}

	var previous sql.NullInt64
	delta := 0
	var response json.RawMessage
	if input.VariantID == "" {
		previous = parentStock
		if previous.Valid {
			delta = *input.Stock - int(previous.Int64)
		} else {
			delta = *input.Stock
		}
		updatedPayload, err := payloadWithStock(productPayload, *input.Stock)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update product stock data")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
			*input.Stock, updatedPayload, productID); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save product stock")
			return
		}
		response = json.RawMessage(updatedPayload)
	} else {
		var variantPayload string
		if err := tx.QueryRowContext(r.Context(), `SELECT stock,payload_json FROM product_variants WHERE product_id=? AND id=?`,
			productID, input.VariantID).Scan(&previous, &variantPayload); err != nil {
			if err == sql.ErrNoRows {
				httpx.Error(w, http.StatusNotFound, "product variant not found")
			} else {
				httpx.Error(w, http.StatusInternalServerError, "could not load variant stock")
			}
			return
		}
		if previous.Valid {
			delta = *input.Stock - int(previous.Int64)
		} else {
			delta = *input.Stock
		}
		updatedVariantPayload, err := payloadWithStock(variantPayload, *input.Stock)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update variant stock data")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE product_variants SET stock=?,payload_json=? WHERE product_id=? AND id=?`,
			*input.Stock, updatedVariantPayload, productID, input.VariantID); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save variant stock")
			return
		}
		updatedPayload, err := productPayloadWithVariantStock(productPayload, input.VariantID, *input.Stock)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update product variant data")
			return
		}
		var count, tracked int
		var aggregate int
		if err := tx.QueryRowContext(r.Context(), `SELECT count(*),count(stock),COALESCE(sum(stock),0) FROM product_variants WHERE product_id=?`,
			productID).Scan(&count, &tracked, &aggregate); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not calculate product stock")
			return
		}
		if count > 0 && count == tracked {
			updatedPayload, err = payloadWithStock(updatedPayload, aggregate)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product stock data")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
				aggregate, updatedPayload, productID); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save product stock")
				return
			}
		} else if parentStock.Valid {
			parentDelta := delta
			if !previous.Valid {
				parentDelta = 0
			}
			nextParentStock := parentStock.Int64 + int64(parentDelta)
			if nextParentStock < 0 || nextParentStock > 1_000_000_000 {
				httpx.Error(w, http.StatusConflict, "variant adjustment would make total product stock invalid")
				return
			}
			updatedPayload, err = payloadWithStock(updatedPayload, int(nextParentStock))
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product stock data")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
				nextParentStock, updatedPayload, productID); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save product stock")
				return
			}
		} else if _, err := tx.ExecContext(r.Context(), `UPDATE products SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
			updatedPayload, productID); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save product data")
			return
		}
		response = json.RawMessage(updatedPayload)
	}

	if delta != 0 {
		movementID, err := stockMovementID()
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not create stock history record")
			return
		}
		variantID := any(nil)
		if input.VariantID != "" {
			variantID = input.VariantID
		}
		if _, err := tx.ExecContext(r.Context(), `INSERT INTO stock_movements(id,product_id,variant_id,quantity,reason)
			VALUES(?,?,?,?,?)`, movementID, productID, variantID, delta, input.Reason); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save stock history")
			return
		}
	}
	auditID, err := stockMovementID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create activity log record")
		return
	}
	var previousValue any
	if previous.Valid {
		previousValue = previous.Int64
	}
	auditPayload, err := json.Marshal(map[string]any{
		"variantId": input.VariantID,
		"previous":  previousValue,
		"stock":     *input.Stock,
		"reason":    input.Reason,
	})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode activity log record")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,'admin','stock-adjusted','stock',?,?)`, auditID, productID, string(auditPayload)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save activity log record")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not commit stock adjustment")
		return
	}
	invalidateProductListCache(db)
	httpx.JSON(w, http.StatusOK, response)
}

func stockMovements(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		limit, offset := 25, 0
		if value := r.URL.Query().Get("limit"); value != "" {
			parsed, err := strconv.Atoi(value)
			if err != nil || parsed < 1 || parsed > 100 {
				httpx.Error(w, http.StatusBadRequest, "limit must be between 1 and 100")
				return
			}
			limit = parsed
		}
		if value := r.URL.Query().Get("offset"); value != "" {
			parsed, err := strconv.Atoi(value)
			if err != nil || parsed < 0 {
				httpx.Error(w, http.StatusBadRequest, "offset must be non-negative")
				return
			}
			offset = parsed
		}
		productID := strings.TrimSpace(r.URL.Query().Get("productId"))
		where, args := "", []any{}
		if productID != "" {
			where = " WHERE m.product_id=?"
			args = append(args, productID)
		}
		var total int
		if err := db.QueryRowContext(r.Context(), `SELECT count(*) FROM stock_movements m`+where, args...).Scan(&total); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count stock history")
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT m.id,m.product_id,p.name,m.variant_id,m.quantity,m.reason,m.order_id,m.created_at,m.unit_cost,m.currency
			FROM stock_movements m JOIN products p ON p.id=m.product_id`+where+` ORDER BY m.created_at DESC,m.rowid DESC LIMIT ? OFFSET ?`,
			append(args, limit, offset)...)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load stock history")
			return
		}
		defer rows.Close()
		items := make([]stockMovement, 0)
		for rows.Next() {
			var item stockMovement
			var unitCost sql.NullInt64
			if err := rows.Scan(&item.ID, &item.ProductID, &item.ProductName, &item.VariantID, &item.Quantity,
				&item.Reason, &item.OrderID, &item.CreatedAt, &unitCost, &item.Currency); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read stock history")
				return
			}
			if unitCost.Valid {
				item.UnitCost = &unitCost.Int64
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read stock history")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
	}
}

func payloadWithStock(raw string, stock int) (string, error) {
	var payload map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &payload); err != nil || payload == nil {
		return "", fmt.Errorf("invalid product payload")
	}
	encodedStock, err := json.Marshal(stock)
	if err != nil {
		return "", err
	}
	payload["stock"] = encodedStock
	encoded, err := json.Marshal(payload)
	return string(encoded), err
}

func productPayloadWithVariantStock(raw, variantID string, stock int) (string, error) {
	var payload map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &payload); err != nil || payload == nil {
		return "", fmt.Errorf("invalid product payload")
	}
	var variants []map[string]json.RawMessage
	if err := json.Unmarshal(payload["variants"], &variants); err != nil {
		return "", fmt.Errorf("invalid product variants")
	}
	found := false
	for _, variant := range variants {
		var id string
		if err := json.Unmarshal(variant["id"], &id); err != nil {
			return "", fmt.Errorf("invalid product variant id")
		}
		if id == variantID {
			encodedStock, err := json.Marshal(stock)
			if err != nil {
				return "", err
			}
			variant["stock"] = encodedStock
			found = true
			break
		}
	}
	if !found {
		return "", fmt.Errorf("variant not present in product payload")
	}
	encodedVariants, err := json.Marshal(variants)
	if err != nil {
		return "", err
	}
	payload["variants"] = encodedVariants
	encoded, err := json.Marshal(payload)
	return string(encoded), err
}

func stockMovementID() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(id[:]), nil
}

func bulkProducts(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid request body")
			return
		}
		// Deux formes acceptées: un tableau seul (création, comme avant), ou un
		// objet qui porte le mode. L'ancienne forme reste valable pour ne pas
		// casser ce qui l'utilise déjà.
		var enveloppe struct {
			Mode     string            `json:"mode"`
			Products []json.RawMessage `json:"products"`
		}
		var documents []json.RawMessage
		if err := json.Unmarshal(raw, &documents); err != nil {
			if err := json.Unmarshal(raw, &enveloppe); err != nil {
				httpx.Error(w, http.StatusBadRequest, "expected a list of products")
				return
			}
			documents = enveloppe.Products
		}
		if len(documents) == 0 || len(documents) > 500 {
			httpx.Error(w, http.StatusBadRequest, "expected between 1 and 500 products")
			return
		}
		if enveloppe.Mode != "" && enveloppe.Mode != "creer" && enveloppe.Mode != "remplacer" {
			httpx.Error(w, http.StatusBadRequest, "mode must be creer or remplacer")
			return
		}
		remplacer := enveloppe.Mode == "remplacer"

		inputs := make([]productInput, len(documents))
		ids := make(map[string]bool, len(documents))
		for i, document := range documents {
			normalized, input, err := parseProduct(document)
			if err != nil {
				httpx.Error(w, http.StatusBadRequest, fmt.Sprintf("product %d: %s", i+1, err))
				return
			}
			if ids[input.ID] {
				httpx.Error(w, http.StatusBadRequest, fmt.Sprintf("duplicate product id: %s", input.ID))
				return
			}
			ids[input.ID] = true
			documents[i] = normalized
			inputs[i] = input
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not start product import")
			return
		}
		defer tx.Rollback()
		for _, shadeProducts := range []bool{false, true} {
			for i := range documents {
				if (inputs[i].ParentProductID != "") != shadeProducts {
					continue
				}
				ecrire := insertProductTx
				if remplacer {
					ecrire = upsertProductTx
				}
				if err := ecrire(r.Context(), tx, documents[i], inputs[i]); err != nil {
					if errors.Is(err, errInvalidShadeAssociation) {
						httpx.Error(w, http.StatusBadRequest, err.Error())
						return
					}
					if strings.Contains(err.Error(), "UNIQUE constraint failed") {
						httpx.Error(w, http.StatusConflict, "a product id already exists")
						return
					}
					log.Printf("bulk create products: %v", err)
					httpx.Error(w, http.StatusInternalServerError, "could not save product import")
					return
				}
			}
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not commit product import")
			return
		}
		invalidateProductListCache(db)
		httpx.JSON(w, http.StatusCreated, map[string]any{"items": documents, "total": len(documents)})
	}
}

func deleteProducts(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input struct {
			IDs []string `json:"ids"`
		}
		if err := decoder.Decode(&input); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid product deletion request")
			return
		}
		var trailing any
		if err := decoder.Decode(&trailing); err != io.EOF {
			httpx.Error(w, http.StatusBadRequest, "invalid product deletion request")
			return
		}
		if len(input.IDs) == 0 || len(input.IDs) > 500 {
			httpx.Error(w, http.StatusBadRequest, "select between 1 and 500 products")
			return
		}

		selected := make(map[string]bool, len(input.IDs))
		for _, id := range input.IDs {
			if id == "" || len(id) > 128 || strings.TrimSpace(id) != id || selected[id] {
				httpx.Error(w, http.StatusBadRequest, "product ids must be unique, non-empty values of at most 128 characters")
				return
			}
			selected[id] = true
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not start product deletion")
			return
		}
		defer tx.Rollback()

		type productToDelete struct {
			id   string
			name string
		}
		productsToDelete := make([]productToDelete, 0, len(input.IDs))
		var productsWithOrders []string
		for _, id := range input.IDs {
			var product productToDelete
			product.id = id
			if err := tx.QueryRowContext(r.Context(), `SELECT name FROM products WHERE id=?`, id).Scan(&product.name); err != nil {
				if err == sql.ErrNoRows {
					httpx.Error(w, http.StatusNotFound, "one or more selected products no longer exist")
				} else {
					httpx.Error(w, http.StatusInternalServerError, "could not check selected products")
				}
				return
			}
			var orderLines int
			if err := tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM order_items WHERE product_id=?`, id).Scan(&orderLines); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not check product order history")
				return
			}
			if orderLines > 0 {
				productsWithOrders = append(productsWithOrders, product.name)
			}
			productsToDelete = append(productsToDelete, product)
		}
		rows, err := tx.QueryContext(r.Context(), `SELECT id,payload_json FROM products`)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not check product shade associations")
			return
		}
		var orphanedShades []string
		for rows.Next() {
			var childID, raw string
			if err := rows.Scan(&childID, &raw); err != nil {
				rows.Close()
				httpx.Error(w, http.StatusInternalServerError, "could not read product shade associations")
				return
			}
			var child struct {
				ParentProductID string `json:"parentProductId"`
			}
			if err := json.Unmarshal([]byte(raw), &child); err != nil {
				rows.Close()
				httpx.Error(w, http.StatusInternalServerError, "could not read product shade associations")
				return
			}
			if selected[child.ParentProductID] && !selected[childID] {
				orphanedShades = append(orphanedShades, childID)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			httpx.Error(w, http.StatusInternalServerError, "could not read product shade associations")
			return
		}
		rows.Close()
		if len(orphanedShades) > 0 {
			httpx.Error(w, http.StatusConflict,
				"Suppression impossible : des fiches de teinte sont rattachées à ce produit. Supprimez-les ou rattachez-les à un autre produit d’abord.")
			return
		}
		if len(productsWithOrders) > 0 {
			httpx.Error(w, http.StatusConflict,
				"Suppression impossible : des commandes historiques sont liées à "+strings.Join(productsWithOrders, ", ")+". Archivez ces produits pour conserver les ventes.")
			return
		}

		if err := removeProductsFromActiveCarts(r.Context(), tx, selected); err != nil {
			log.Printf("remove deleted products from active carts: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not update active carts")
			return
		}
		for _, product := range productsToDelete {
			if _, err := tx.ExecContext(r.Context(), `DELETE FROM stock_movements WHERE product_id=?`, product.id); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not remove product stock history")
				return
			}
			auditID, err := stockMovementID()
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not create product deletion audit record")
				return
			}
			payload, err := json.Marshal(map[string]string{"name": product.name})
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not encode product deletion audit record")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
				VALUES(?,'admin','product-deleted','product',?,?)`, auditID, product.id, string(payload)); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save product deletion audit record")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `DELETE FROM products WHERE id=?`, product.id); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not delete product and related data")
				return
			}
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not commit product deletion")
			return
		}
		invalidateProductListCache(db)
		httpx.JSON(w, http.StatusOK, map[string]int{"deleted": len(productsToDelete)})
	}
}

func removeProductsFromActiveCarts(ctx context.Context, tx *sql.Tx, productIDs map[string]bool) error {
	rows, err := tx.QueryContext(ctx, `SELECT cart_id,items_json FROM carts WHERE status='active'`)
	if err != nil {
		return err
	}
	type cartSnapshot struct {
		id    string
		items []cartLineInput
	}
	carts := make([]cartSnapshot, 0)
	for rows.Next() {
		var cart cartSnapshot
		var raw string
		if err := rows.Scan(&cart.id, &raw); err != nil {
			rows.Close()
			return err
		}
		if err := json.Unmarshal([]byte(raw), &cart.items); err != nil {
			rows.Close()
			return err
		}
		carts = append(carts, cart)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}

	for _, cart := range carts {
		filtered := cart.items[:0]
		changed := false
		for _, item := range cart.items {
			if productIDs[item.ProductID] {
				changed = true
				continue
			}
			filtered = append(filtered, item)
		}
		if !changed {
			continue
		}
		raw, err := json.Marshal(filtered)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE carts SET items_json=? WHERE cart_id=? AND status='active'`, string(raw), cart.id); err != nil {
			return err
		}
	}
	return nil
}

func brands(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		switch r.Method {
		case http.MethodGet:
			rows, err := db.QueryContext(r.Context(), `SELECT b.id,b.name,COUNT(p.id)
				FROM brands b LEFT JOIN products p ON p.brand_id=b.id
				GROUP BY b.id,b.name ORDER BY b.name COLLATE NOCASE`)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load brands")
				return
			}
			defer rows.Close()
			items := make([]brandRecord, 0)
			for rows.Next() {
				var item brandRecord
				if err := rows.Scan(&item.ID, &item.Name, &item.ProductCount); err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not read brands")
					return
				}
				items = append(items, item)
			}
			if err := rows.Err(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read brands")
				return
			}
			httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
		case http.MethodPost:
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var input brandInput
			if err := decoder.Decode(&input); err != nil {
				httpx.Error(w, http.StatusBadRequest, "invalid brand")
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); err != io.EOF {
				httpx.Error(w, http.StatusBadRequest, "invalid brand")
				return
			}
			input.ID = strings.TrimSpace(input.ID)
			input.Name = strings.TrimSpace(input.Name)
			if !validBrandID(input.ID) || input.Name == "" || len(input.Name) > 160 {
				httpx.Error(w, http.StatusBadRequest, "brand id and name are required")
				return
			}
			var exists int
			err := db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM brands
				WHERE id=? OR name=? COLLATE NOCASE`, input.ID, input.Name).Scan(&exists)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not validate brand")
				return
			}
			if exists > 0 {
				httpx.Error(w, http.StatusConflict, "brand id or name already exists")
				return
			}
			if _, err := db.ExecContext(r.Context(), `INSERT INTO brands(id,name) VALUES(?,?)`, input.ID, input.Name); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not create brand")
				return
			}
			httpx.JSON(w, http.StatusCreated, brandRecord{ID: input.ID, Name: input.Name})
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func brandByID(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		id := strings.TrimPrefix(strings.TrimSuffix(r.URL.Path, "/"), brandPath+"/")
		if !validBrandID(id) {
			httpx.Error(w, http.StatusNotFound, "brand not found")
			return
		}
		switch r.Method {
		case http.MethodPut:
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var input struct {
				Name string `json:"name"`
			}
			if err := decoder.Decode(&input); err != nil {
				httpx.Error(w, http.StatusBadRequest, "invalid brand")
				return
			}
			var trailing any
			if err := decoder.Decode(&trailing); err != io.EOF {
				httpx.Error(w, http.StatusBadRequest, "invalid brand")
				return
			}
			input.Name = strings.TrimSpace(input.Name)
			if input.Name == "" || len(input.Name) > 160 {
				httpx.Error(w, http.StatusBadRequest, "brand name is required")
				return
			}
			tx, err := db.BeginTx(r.Context(), nil)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update brand")
				return
			}
			defer tx.Rollback()
			var currentName string
			if err := tx.QueryRowContext(r.Context(), `SELECT name FROM brands WHERE id=?`, id).Scan(&currentName); err == sql.ErrNoRows {
				httpx.Error(w, http.StatusNotFound, "brand not found")
				return
			} else if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not load brand")
				return
			}
			var conflicts int
			if err := tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM brands
				WHERE name=? COLLATE NOCASE AND id<>?`, input.Name, id).Scan(&conflicts); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not validate brand")
				return
			}
			if conflicts > 0 {
				httpx.Error(w, http.StatusConflict, "brand name already exists")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE brands SET name=? WHERE id=?`, input.Name, id); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update brand")
				return
			}
			rows, err := tx.QueryContext(r.Context(), `SELECT id,payload_json FROM products WHERE brand_id=?`, id)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product brand names")
				return
			}
			type productPayload struct {
				id  string
				raw string
			}
			products := make([]productPayload, 0)
			for rows.Next() {
				var product productPayload
				if err := rows.Scan(&product.id, &product.raw); err != nil {
					rows.Close()
					httpx.Error(w, http.StatusInternalServerError, "could not read products for brand")
					return
				}
				products = append(products, product)
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				httpx.Error(w, http.StatusInternalServerError, "could not read products for brand")
				return
			}
			if err := rows.Close(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read products for brand")
				return
			}
			for _, product := range products {
				fields := make(map[string]json.RawMessage)
				if err := json.Unmarshal([]byte(product.raw), &fields); err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not decode product for brand")
					return
				}
				brandJSON, err := json.Marshal(input.Name)
				if err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not encode brand name")
					return
				}
				fields["brand"] = brandJSON
				payload, err := json.Marshal(fields)
				if err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not encode product brand")
					return
				}
				if _, err := tx.ExecContext(r.Context(), `UPDATE products SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`, string(payload), product.id); err != nil {
					httpx.Error(w, http.StatusInternalServerError, "could not update product brand names")
					return
				}
			}
			if err := tx.Commit(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save brand update")
				return
			}
			invalidateProductListCache(db)
			httpx.JSON(w, http.StatusOK, brandRecord{ID: id, Name: input.Name, ProductCount: len(products)})
		case http.MethodDelete:
			tx, err := db.BeginTx(r.Context(), nil)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not delete brand")
				return
			}
			defer tx.Rollback()
			var productCount int
			if err := tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM products WHERE brand_id=?`, id).Scan(&productCount); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not check brand usage")
				return
			}
			if productCount > 0 {
				httpx.Error(w, http.StatusConflict, "brand is assigned to products; reassign them before deleting")
				return
			}
			result, err := tx.ExecContext(r.Context(), `DELETE FROM brands WHERE id=?`, id)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not delete brand")
				return
			}
			if count, _ := result.RowsAffected(); count == 0 {
				httpx.Error(w, http.StatusNotFound, "brand not found")
				return
			}
			if err := tx.Commit(); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not save brand deletion")
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	}
}

func validBrandID(id string) bool {
	if id == "" || len(id) > 128 || strings.TrimSpace(id) != id {
		return false
	}
	for _, char := range id {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') || char == '-' || char == '_' {
			continue
		}
		return false
	}
	return true
}

func productByID(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	switch r.Method {
	case http.MethodGet:
		var raw string
		err := db.QueryRowContext(r.Context(), `SELECT payload_json FROM products WHERE id = ? AND active = 1`, id).Scan(&raw)
		if err == sql.ErrNoRows {
			httpx.Error(w, http.StatusNotFound, "product not found")
			return
		}
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load product")
			return
		}
		httpx.CachedJSON(w, r, http.StatusOK, json.RawMessage(raw),
			"public, max-age=60, stale-while-revalidate=300")
	case http.MethodPut:
		if !requireAdmin(w, r) {
			return
		}
		raw, input, err := decodeProduct(w, r)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		if input.ID != id {
			httpx.Error(w, http.StatusBadRequest, "product id cannot be changed")
			return
		}
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not start product update")
			return
		}
		defer tx.Rollback()
		if err := validateShadeParentTx(r.Context(), tx, input); err != nil {
			if errors.Is(err, errInvalidShadeAssociation) {
				httpx.Error(w, http.StatusBadRequest, err.Error())
			} else {
				httpx.Error(w, http.StatusInternalServerError, "could not check parent product association")
			}
			return
		}
		var brandID, categoryID any
		if strings.TrimSpace(input.Brand) != "" {
			brandID, err = ensureBrand(r.Context(), tx, strings.TrimSpace(input.Brand))
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product brand")
				return
			}
		}
		if strings.TrimSpace(input.Category) != "" {
			categoryID = input.Category
			if _, err := tx.ExecContext(r.Context(), `INSERT INTO categories(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING`, input.Category, input.Category); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product category")
				return
			}
		}
		result, err := tx.ExecContext(r.Context(), `UPDATE products SET name=?, brand_id=?, category_id=?, price=?, stock=?, active=?, payload_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
			input.Name, brandID, categoryID, input.Price, input.Stock, activeValue(input), string(raw), id)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update product")
			return
		}
		if n, _ := result.RowsAffected(); n == 0 {
			httpx.Error(w, http.StatusNotFound, "product not found")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM product_variants WHERE product_id=?`, id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update product variants")
			return
		}
		for _, variant := range input.Variants {
			rawVariant, err := json.Marshal(variant)
			if err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not encode product variant")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `INSERT INTO product_variants(id,product_id,label,price,stock,payload_json) VALUES(?,?,?,?,?,?)`,
				variant.ID, id, variant.Label, variant.Price, variant.Stock, string(rawVariant)); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update product variants")
				return
			}
		}
		if err := enregistrerCout(r.Context(), tx, id, input); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update product cost")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save product update")
			return
		}
		invalidateProductListCache(db)
		httpx.JSON(w, http.StatusOK, raw)
	case http.MethodDelete:
		if !requireAdmin(w, r) {
			return
		}
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not start product archive")
			return
		}
		defer tx.Rollback()

		var raw string
		if err := tx.QueryRowContext(r.Context(), `SELECT payload_json FROM products WHERE id=?`, id).Scan(&raw); err != nil {
			if err == sql.ErrNoRows {
				httpx.Error(w, http.StatusNotFound, "product not found")
			} else {
				httpx.Error(w, http.StatusInternalServerError, "could not load product")
			}
			return
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal([]byte(raw), &fields); err != nil {
			log.Printf("decode product for archive: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not archive product")
			return
		}
		fields["active"] = json.RawMessage("false")
		updated, err := json.Marshal(fields)
		if err != nil {
			log.Printf("encode product archive: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not archive product")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE products SET active=0, payload_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`, string(updated), id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not archive product")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not save product archive")
			return
		}
		invalidateProductListCache(db)
		w.WriteHeader(http.StatusNoContent)
	default:
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func decodeProduct(w http.ResponseWriter, r *http.Request) (json.RawMessage, productInput, error) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, productInput{}, fmt.Errorf("invalid request body")
	}
	return parseProduct(raw)
}

func parseProduct(raw []byte) (json.RawMessage, productInput, error) {
	var input productInput
	if err := json.Unmarshal(raw, &input); err != nil {
		return nil, productInput{}, fmt.Errorf("invalid product JSON")
	}
	if strings.TrimSpace(input.ID) == "" || strings.TrimSpace(input.Name) == "" {
		return nil, productInput{}, fmt.Errorf("id and name are required")
	}
	if input.Price < 0 || (input.OldPrice != nil && *input.OldPrice < 0) || (input.Stock != nil && *input.Stock < 0) {
		return nil, productInput{}, fmt.Errorf("price and stock must be non-negative")
	}
	if (input.Rating != nil && (*input.Rating < 0 || *input.Rating > 5)) || (input.Reviews != nil && *input.Reviews < 0) {
		return nil, productInput{}, fmt.Errorf("rating must be between 0 and 5 and reviews must be non-negative")
	}
	if input.Tint != nil && len(input.Tint) != 2 {
		return nil, productInput{}, fmt.Errorf("exactly two product tint colors are required")
	}
	if len(input.Images) > 4 {
		return nil, productInput{}, fmt.Errorf("a product cannot have more than four images")
	}
	if input.CostEUR != nil && *input.CostEUR < 0 {
		return nil, productInput{}, fmt.Errorf("purchase price must be non-negative")
	}
	if input.Margin != nil && (*input.Margin < 0 || *input.Margin >= 100) {
		return nil, productInput{}, fmt.Errorf("margin must be between 0 and 100 percent")
	}
	for _, block := range input.Story {
		if strings.TrimSpace(block.Image) == "" || strings.TrimSpace(block.Text) == "" {
			return nil, productInput{}, fmt.Errorf("each story block requires an image and text")
		}
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return nil, productInput{}, fmt.Errorf("product must be a JSON object")
	}
	price, hasPrice := fields["price"]
	if !hasPrice || bytes.Equal(bytes.TrimSpace(price), []byte("null")) {
		return nil, productInput{}, fmt.Errorf("price is required")
	}
	if input.ID != strings.TrimSpace(input.ID) {
		return nil, productInput{}, fmt.Errorf("id must not have surrounding whitespace")
	}
	if input.ParentProductID != "" {
		if input.ParentProductID != strings.TrimSpace(input.ParentProductID) ||
			input.ParentProductID == input.ID || input.ShadeLabel == "" || strings.TrimSpace(input.ShadeLabel) != input.ShadeLabel ||
			len(input.ShadeLabel) > 80 || !validShadeColor(input.ShadeColor) {
			return nil, productInput{}, fmt.Errorf("a shade product requires a different parent product id, a shade name and a HEX color")
		}
	} else if input.ShadeLabel != "" || input.ShadeColor != "" {
		return nil, productInput{}, fmt.Errorf("shade name and color require a parent product id")
	}
	if input.Active == nil {
		fields["active"] = json.RawMessage("true")
		input.Active = new(bool)
		*input.Active = true
		normalized, err := json.Marshal(fields)
		if err != nil {
			return nil, productInput{}, fmt.Errorf("invalid product data")
		}
		raw = normalized
	}
	if err := validateVariants(input.Variants); err != nil {
		return nil, productInput{}, err
	}
	// Le prix d'achat sort ici du payload, une fois pour toutes : tout ce qui
	// est écrit dans products.payload_json passe par cette fonction, et la
	// boutique lit ce payload tel quel.
	propre, err := sansFinance(json.RawMessage(raw))
	if err != nil {
		return nil, productInput{}, fmt.Errorf("invalid product data")
	}
	return propre, input, nil
}

func validShadeColor(value string) bool {
	if len(value) != 7 || value[0] != '#' {
		return false
	}
	for _, char := range value[1:] {
		if !strings.ContainsRune("0123456789abcdefABCDEF", char) {
			return false
		}
	}
	return true
}

func validateVariants(variants []variantInput) error {
	seen := map[string]bool{}
	for _, v := range variants {
		if v.ID == "" || v.Label == "" || v.Price < 0 || (v.OldPrice != nil && *v.OldPrice < 0) || (v.Stock != nil && *v.Stock < 0) {
			return fmt.Errorf("each variant requires an id, label and non-negative prices and stock")
		}
		if seen[v.ID] {
			return fmt.Errorf("variant ids must be unique")
		}
		seen[v.ID] = true
	}
	return nil
}

func insertProduct(ctx context.Context, db *database.DB, raw json.RawMessage, input productInput) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := insertProductTx(ctx, tx, raw, input); err != nil {
		return err
	}
	return tx.Commit()
}

func insertProductTx(ctx context.Context, tx *sql.Tx, raw json.RawMessage, input productInput) error {
	raw, err := sansFinance(raw)
	if err != nil {
		return err
	}
	if err := validateShadeParentTx(ctx, tx, input); err != nil {
		return err
	}
	var brandID, categoryID any
	if strings.TrimSpace(input.Brand) != "" {
		id, err := ensureBrand(ctx, tx, strings.TrimSpace(input.Brand))
		if err != nil {
			return err
		}
		brandID = id
	}
	if strings.TrimSpace(input.Category) != "" {
		categoryID = input.Category
		if _, err := tx.ExecContext(ctx, `INSERT INTO categories(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING`, input.Category, input.Category); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO products(id,name,brand_id,category_id,price,stock,active,payload_json) VALUES(?,?,?,?,?,?,?,?)`,
		input.ID, input.Name, brandID, categoryID, input.Price, input.Stock, activeValue(input), string(raw)); err != nil {
		return err
	}
	for _, variant := range input.Variants {
		rawVariant, err := json.Marshal(variant)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_variants(id,product_id,label,price,stock,payload_json) VALUES(?,?,?,?,?,?)`,
			variant.ID, input.ID, variant.Label, variant.Price, variant.Stock, string(rawVariant)); err != nil {
			return err
		}
	}
	return enregistrerCout(ctx, tx, input.ID, input)
}

// upsertProductTx crée le produit, ou le remplace s'il existe déjà.
//
// C'est ce qui rend l'import utilisable deux fois: exporter le catalogue, le
// corriger dans un tableur, le réimporter. Sans cela, toute reprise obligeait
// à supprimer d'abord — et à perdre ce qui n'était pas dans le fichier.
//
// Le remplacement est entier et assumé: le document envoyé devient le produit.
// Un champ absent du fichier efface donc l'ancienne valeur. L'inverse — ne
// toucher qu'aux champs présents — rendrait impossible de vider un champ, et
// ferait dépendre le résultat de l'historique plutôt que du fichier.
func upsertProductTx(ctx context.Context, tx *sql.Tx, raw json.RawMessage, input productInput) error {
	var existe int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM products WHERE id=?`, input.ID).Scan(&existe); err != nil {
		return err
	}
	if existe == 0 {
		return insertProductTx(ctx, tx, raw, input)
	}

	if err := validateShadeParentTx(ctx, tx, input); err != nil {
		return err
	}
	raw, err := sansFinance(raw)
	if err != nil {
		return err
	}
	var brandID, categoryID any
	if strings.TrimSpace(input.Brand) != "" {
		id, err := ensureBrand(ctx, tx, strings.TrimSpace(input.Brand))
		if err != nil {
			return err
		}
		brandID = id
	}
	if strings.TrimSpace(input.Category) != "" {
		categoryID = input.Category
		if _, err := tx.ExecContext(ctx, `INSERT INTO categories(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING`, input.Category, input.Category); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE products SET name=?,brand_id=?,category_id=?,price=?,stock=?,active=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
		input.Name, brandID, categoryID, input.Price, input.Stock, activeValue(input), string(raw), input.ID); err != nil {
		return err
	}
	// Les contenances sont réécrites en bloc: une variante retirée du fichier
	// doit disparaître, sans quoi le catalogue garderait des tailles qui ne se
	// vendent plus.
	if _, err := tx.ExecContext(ctx, `DELETE FROM product_variants WHERE product_id=?`, input.ID); err != nil {
		return err
	}
	for _, variant := range input.Variants {
		rawVariant, err := json.Marshal(variant)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO product_variants(id,product_id,label,price,stock,payload_json) VALUES(?,?,?,?,?,?)`,
			variant.ID, input.ID, variant.Label, variant.Price, variant.Stock, string(rawVariant)); err != nil {
			return err
		}
	}
	return enregistrerCout(ctx, tx, input.ID, input)
}

func validateShadeParentTx(ctx context.Context, tx *sql.Tx, input productInput) error {
	if input.ParentProductID == "" {
		return nil
	}
	var raw string
	if err := tx.QueryRowContext(ctx, `SELECT payload_json FROM products WHERE id=?`, input.ParentProductID).Scan(&raw); err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("%w: parent product %q does not exist", errInvalidShadeAssociation, input.ParentProductID)
		}
		return err
	}
	var parent struct {
		ParentProductID string `json:"parentProductId"`
	}
	if err := json.Unmarshal([]byte(raw), &parent); err != nil {
		return fmt.Errorf("could not read parent product association: %w", err)
	}
	if parent.ParentProductID != "" {
		return fmt.Errorf("%w: shade products must be attached to a parent product, not another shade", errInvalidShadeAssociation)
	}
	return nil
}

func ensureBrand(ctx context.Context, tx *sql.Tx, name string) (string, error) {
	var id string
	err := tx.QueryRowContext(ctx, `SELECT id FROM brands WHERE name=? COLLATE NOCASE`, name).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != sql.ErrNoRows {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO brands(id,name) VALUES(?,?) ON CONFLICT(name) DO NOTHING`, name, name); err != nil {
		return "", err
	}
	if err := tx.QueryRowContext(ctx, `SELECT id FROM brands WHERE name=? COLLATE NOCASE`, name).Scan(&id); err != nil {
		return "", err
	}
	return id, nil
}

func activeValue(input productInput) int {
	if input.Active != nil && !*input.Active {
		return 0
	}
	return 1
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	_, ok := authz.Exiger(w, r)
	return ok
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
