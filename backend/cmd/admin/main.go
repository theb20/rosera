package main

import (
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

type AuditEvent struct {
	ID         string          `json:"id"`
	Action     string          `json:"action"`
	Actor      string          `json:"actor"`
	Resource   string          `json:"resource"`
	ResourceID string          `json:"resourceId"`
	Data       json.RawMessage `json:"data"`
	CreatedAt  time.Time       `json:"createdAt"`
}

func main() {
	port := env("ADMIN_PORT", "8086")
	db, err := database.Open(filepath.Join(env("DATA_DIR", "./data"), "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("admin"))
	mux.HandleFunc("GET /v1/admin/dashboard", dashboardHandler(db))
	mux.HandleFunc("GET /v1/admin/integrations", integrationsHandler(db))
	mux.HandleFunc("GET /v1/admin/email-templates", emailTemplatesHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates", emailTemplateCreateHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/preview", emailTemplatePreviewHandler())
	mux.HandleFunc("GET /v1/admin/canva/status", canvaStatusHandler(db))
	mux.HandleFunc("POST /v1/admin/canva/oauth/start", canvaOAuthStartHandler(db))
	mux.HandleFunc("POST /v1/admin/canva/oauth/callback", canvaOAuthCallbackHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/canva/design", canvaDesignHandler(db))
	mux.HandleFunc("GET /v1/admin/email-templates/{id}/canva/preview", canvaTemplatePreviewHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/canva/import", canvaTemplateImportHandler(db))
	mux.HandleFunc("GET /v1/admin/email-templates/{id}/canva/diagnostic", canvaDiagnosticHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/canva/customize", embeddedCanvaCopyHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/canva/publish", publishCanvaOverrideHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/canva/unpublish", unpublishCanvaOverrideHandler(db))
	mux.HandleFunc("PUT /v1/admin/email-templates/{id}", emailTemplateUpdateHandler(db))
	mux.HandleFunc("DELETE /v1/admin/email-templates/{id}", emailTemplateDeleteHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/duplicate", emailTemplateDuplicateHandler(db))
	mux.HandleFunc("GET /v1/admin/email-templates/{id}/versions", emailTemplateVersionsHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/versions/{versionId}/restore", emailTemplateRestoreHandler(db))
	mux.HandleFunc("POST /v1/admin/email-templates/{id}/test", emailTemplateTestHandler(db))
	mux.HandleFunc("GET /v1/admin/email-tests/{id}", emailTestStatusHandler(db))
	mux.HandleFunc("/v1/admin/audit", auditHandler(db))
	mux.HandleFunc("GET /v1/admin/finances", financeHandler(db))
	mux.HandleFunc("GET /v1/admin/avis-demandes", fileAvisHandler(db))
	mux.HandleFunc("POST /v1/admin/avis-demandes/diagnostic", avisDiagnosticHandler())
	mux.HandleFunc("POST /v1/admin/avis-demandes/{id}/reessayer", avisRelancerHandler(db))
	// SMS. Toutes ces routes exigent la section « sms » et une session
	// administrateur; aucune n'a d'équivalent public. Voir cmd/admin/sms.go.
	mux.HandleFunc("GET /v1/admin/sms/status", smsStatusHandler())
	mux.HandleFunc("GET /v1/admin/sms/stats", smsStatsHandler(db))
	mux.HandleFunc("GET /v1/admin/sms/messages", smsMessagesHandler(db))
	// Le chemin fixe avant le paramètre: sinon « messages » serait lu comme
	// un identifiant de message.
	mux.HandleFunc("GET /v1/admin/sms/messages/{id}", smsMessageHandler(db))
	mux.HandleFunc("POST /v1/admin/sms/send", smsSendHandler(db))
	mux.HandleFunc("POST /v1/admin/sms/test", smsTestHandler(db))
	mux.HandleFunc("GET /v1/admin/utilisateurs", comptesHandler(db))
	mux.HandleFunc("POST /v1/admin/utilisateurs", compteCreerHandler(db))
	mux.HandleFunc("PATCH /v1/admin/utilisateurs/{id}", compteModifierHandler(db))
	mux.HandleFunc("POST /v1/admin/utilisateurs/{id}/mot-de-passe", compteMotDePasseHandler(db))
	mux.HandleFunc("/v1/admin/reports/orders.csv", ordersCSV(db))
	mux.HandleFunc("/v1/admin/reports/operations.csv", operationsCSV(db))

	log.Printf("admin service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func auditHandler(db *database.DB) http.HandlerFunc {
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
		search := strings.TrimSpace(r.URL.Query().Get("q"))
		filter := `(?='' OR instr(lower(action),lower(?))>0 OR instr(lower(actor),lower(?))>0
			OR instr(lower(resource),lower(?))>0 OR instr(lower(resource_id),lower(?))>0
			OR instr(lower(payload_json),lower(?))>0)`
		var total int
		if err := db.QueryRowContext(r.Context(), `SELECT count(*) FROM audit_events WHERE `+filter,
			search, search, search, search, search, search).Scan(&total); err != nil {
			log.Printf("count audit events: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load activity log")
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT id,action,actor,resource,resource_id,payload_json,created_at
			FROM audit_events WHERE `+filter+` ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
			search, search, search, search, search, search, limit, offset)
		if err != nil {
			log.Printf("list audit events: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load activity log")
			return
		}
		defer rows.Close()
		items := make([]AuditEvent, 0)
		for rows.Next() {
			var item AuditEvent
			var data, createdAt string
			if err := rows.Scan(&item.ID, &item.Action, &item.Actor, &item.Resource, &item.ResourceID, &data, &createdAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read activity log")
				return
			}
			item.Data = json.RawMessage(data)
			item.CreatedAt, err = parseAuditTime(createdAt)
			if err != nil {
				log.Printf("invalid stored audit date: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "stored activity log date is invalid")
				return
			}
			items = append(items, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read activity log")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "limit": limit, "offset": offset})
	}
}

func ordersCSV(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		rows, err := db.QueryContext(r.Context(), `SELECT o.number,o.status,o.currency,o.total,o.placed_at,
			i.product_name,i.variant_id,i.quantity,i.unit_price
			FROM orders o LEFT JOIN order_items i ON i.order_id=o.id
			ORDER BY o.placed_at DESC,o.number,i.id`)
		if err != nil {
			log.Printf("export order report: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not export order report")
			return
		}
		defer rows.Close()

		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="rosera-orders.csv"`)
		writer := csv.NewWriter(w)
		if err := writer.Write([]string{"Numero commande", "Statut", "Devise", "Total commande", "Date", "Produit", "Variante", "Quantite", "Prix unitaire", "Total ligne"}); err != nil {
			log.Printf("write order report header: %v", err)
			return
		}
		for rows.Next() {
			var number, status, currency, placedAt string
			var total int64
			var product, variant sql.NullString
			var quantity, unitPrice sql.NullInt64
			if err := rows.Scan(&number, &status, &currency, &total, &placedAt, &product, &variant, &quantity, &unitPrice); err != nil {
				log.Printf("read order report row: %v", err)
				return
			}
			fields := []string{
				safeCSVField(number), safeCSVField(status), safeCSVField(currency), strconv.FormatInt(total, 10), placedAt,
				"", "", "", "", "",
			}
			if product.Valid {
				fields[5] = safeCSVField(product.String)
			}
			if variant.Valid {
				fields[6] = safeCSVField(variant.String)
			}
			if quantity.Valid {
				fields[7] = strconv.FormatInt(quantity.Int64, 10)
			}
			if unitPrice.Valid {
				fields[8] = strconv.FormatInt(unitPrice.Int64, 10)
				if quantity.Valid {
					fields[9] = new(big.Int).Mul(big.NewInt(quantity.Int64), big.NewInt(unitPrice.Int64)).String()
				}
			}
			if err := writer.Write(fields); err != nil {
				log.Printf("write order report row: %v", err)
				return
			}
		}
		if err := rows.Err(); err != nil {
			log.Printf("read order report: %v", err)
			return
		}
		writer.Flush()
		if err := writer.Error(); err != nil {
			log.Printf("flush order report: %v", err)
		}
	}
}

func operationsCSV(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		resource := r.URL.Query().Get("resource")
		switch resource {
		case "tickets", "returns", "campaigns", "suppliers", "purchase-orders", "expenses":
		default:
			httpx.Error(w, http.StatusBadRequest, "unsupported operations report")
			return
		}
		var rows *sql.Rows
		var err error
		if resource == "expenses" {
			rows, err = db.QueryContext(r.Context(), `SELECT id,description,status,created_at,updated_at,json_object(
				'category',category,'amount',amount,'currency',currency,'occurredAt',occurred_at,
				'supplier',supplier,'invoiceReference',invoice_reference)
				FROM expenses ORDER BY occurred_at DESC,id`)
		} else {
			rows, err = db.QueryContext(r.Context(), `SELECT id,subject,status,created_at,updated_at,data_json
				FROM operations_records WHERE resource=? ORDER BY created_at DESC,id`, resource)
		}
		if err != nil {
			log.Printf("export %s report: %v", resource, err)
			httpx.Error(w, http.StatusInternalServerError, "could not export operations report")
			return
		}
		defer rows.Close()

		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="rosera-%s.csv"`, resource))
		writer := csv.NewWriter(w)
		if err := writer.Write([]string{"ID", "Sujet", "Statut", "Créé le", "Modifié le", "Données"}); err != nil {
			log.Printf("write operations report header: %v", err)
			return
		}
		for rows.Next() {
			var id, subject, status, createdAt, updatedAt, data string
			if err := rows.Scan(&id, &subject, &status, &createdAt, &updatedAt, &data); err != nil {
				log.Printf("read %s report row: %v", resource, err)
				return
			}
			if err := writer.Write([]string{
				safeCSVField(id), safeCSVField(subject), safeCSVField(status),
				createdAt, updatedAt, safeCSVField(data),
			}); err != nil {
				log.Printf("write %s report row: %v", resource, err)
				return
			}
		}
		if err := rows.Err(); err != nil {
			log.Printf("read %s report: %v", resource, err)
			return
		}
		writer.Flush()
		if err := writer.Error(); err != nil {
			log.Printf("flush %s report: %v", resource, err)
		}
	}
}

func safeCSVField(value string) string {
	if value == "" {
		return value
	}
	switch value[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + value
	default:
		return value
	}
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	_, ok := authz.Exiger(w, r)
	return ok
}

func parseAuditTime(value string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02 15:04:05"} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid audit timestamp %q", value)
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
