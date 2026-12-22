package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/httpx"
)

type service struct {
	db          *sql.DB
	catalogURL  string
	mediaDir    string
	httpClient  *http.Client
	loginLimits *loginLimiter
	// Service de notifications et jeton partagé : sans l'un des deux, les
	// décisions ne partent pas par e-mail et le portail reste seul juge.
	notificationsURL string
	serviceToken     string
}

func main() {
	dsn := strings.TrimSpace(os.Getenv("MERCHANT_DATABASE_URL"))
	if dsn == "" {
		log.Fatal("MERCHANT_DATABASE_URL is required")
	}
	authURL := strings.TrimRight(strings.TrimSpace(os.Getenv("AUTH_URL")), "/")
	if authURL == "" {
		log.Fatal("AUTH_URL is required")
	}
	catalogURL := strings.TrimRight(strings.TrimSpace(os.Getenv("CATALOG_API_URL")), "/")
	if catalogURL == "" {
		log.Fatal("CATALOG_API_URL is required")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		log.Fatalf("open merchant database: %v", err)
	}
	defer db.Close()
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(30 * time.Minute)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		log.Fatalf("connect merchant database: %v", err)
	}
	if err := migrateMerchantDB(ctx, db); err != nil {
		log.Fatalf("migrate merchant database: %v", err)
	}

	mediaDir := env("MERCHANT_MEDIA_DIR", "/data/merchant-media")
	if err := os.MkdirAll(mediaDir, 0o750); err != nil {
		log.Fatalf("create merchant media directory: %v", err)
	}
	notificationsURL := strings.TrimRight(strings.TrimSpace(os.Getenv("NOTIFICATIONS_API_URL")), "/")
	serviceToken := strings.TrimSpace(os.Getenv("INTERNAL_SERVICE_TOKEN"))
	if notificationsURL == "" || serviceToken == "" {
		log.Print("NOTIFICATIONS_API_URL ou INTERNAL_SERVICE_TOKEN absent : les marchands ne seront pas prévenus par e-mail")
	}
	app := &service{
		db:               db,
		catalogURL:       catalogURL,
		mediaDir:         filepath.Clean(mediaDir),
		httpClient:       &http.Client{Timeout: 5 * time.Second},
		loginLimits:      newLoginLimiter(),
		notificationsURL: notificationsURL,
		serviceToken:     serviceToken,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("merchant"))
	mux.HandleFunc("POST /v1/merchant/auth/login", app.loginHandler)
	mux.HandleFunc("GET /v1/merchant/auth/me", app.meHandler)
	mux.HandleFunc("POST /v1/merchant/auth/logout", app.logoutHandler)
	mux.HandleFunc("GET /v1/merchant/categories", app.categoriesHandler)
	mux.HandleFunc("GET /v1/merchant/catalog", app.catalogHandler)
	mux.HandleFunc("GET /v1/merchant/catalog/revisions", app.revisionHistoryHandler)
	mux.HandleFunc("POST /v1/merchant/catalog/drafts", app.createDraftHandler)
	mux.HandleFunc("POST /v1/merchant/catalog/submit", app.submitHandler)
	mux.HandleFunc("POST /v1/merchant/catalog/products", app.createProductHandler)
	mux.HandleFunc("POST /v1/merchant/catalog/products/bulk", app.createProductsHandler)
	mux.HandleFunc("PATCH /v1/merchant/catalog/products/bulk", app.bulkUpdateProductsHandler)
	mux.HandleFunc("DELETE /v1/merchant/catalog/products/bulk", app.bulkDeleteProductsHandler)
	mux.HandleFunc("PUT /v1/merchant/catalog/products/{id}", app.updateProductHandler)
	mux.HandleFunc("DELETE /v1/merchant/catalog/products/{id}", app.deleteProductHandler)
	mux.HandleFunc("/v1/merchant/catalog/images", app.imagesHandler)
	mux.HandleFunc("/v1/merchant/catalog/images/{id}", app.imageHandler)
	mux.HandleFunc("GET /v1/admin/merchant-accounts", app.listAccountsHandler)
	mux.HandleFunc("POST /v1/admin/merchant-accounts", app.createAccountHandler)
	mux.HandleFunc("PATCH /v1/admin/merchant-accounts/{id}", app.updateAccountHandler)
	mux.HandleFunc("GET /v1/admin/merchant-catalogs", app.listRevisionsHandler)
	mux.HandleFunc("GET /v1/admin/merchant-catalogs/{id}", app.revisionHandler)
	mux.HandleFunc("POST /v1/admin/merchant-catalogs/{id}/transition", app.transitionRevisionHandler)
	mux.HandleFunc("POST /v1/admin/merchant-catalogs/{id}/publish", app.publishRevisionHandler)

	port := env("MERCHANT_PORT", "8089")
	server := &http.Server{
		Addr:              ":" + port,
		Handler:           httpx.CORS(httpx.Gzip(mux)),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("merchant service listening on :%s", port)
	log.Fatal(server.ListenAndServe())
}

func (s *service) requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	_, ok := authz.Exiger(w, r)
	return ok
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
