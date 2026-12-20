package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

const operationsPrefix = "/v1/operations/"
const supportTicketPath = "/v1/support/tickets"

const (
	supportSubmissionWindow = 15 * time.Minute
	supportSubmissionLimit  = 5
)

var operationResources = map[string]struct{}{
	"tickets": {}, "returns": {}, "campaigns": {}, "suppliers": {}, "purchase-orders": {}, "expenses": {},
}

var operationStatuses = map[string]map[string]struct{}{
	"tickets": {
		"nouveau": {}, "en-cours": {}, "resolu": {}, "clos": {},
	},
	"returns": {
		"nouveau": {}, "analyse": {}, "retour-autorise": {}, "colis-recu": {}, "litige": {}, "refuse": {},
	},
	"campaigns": {
		"brouillon": {}, "en-preparation": {}, "archive": {},
	},
	"suppliers": {
		"actif": {}, "inactif": {},
	},
	"purchase-orders": {
		"brouillon": {}, "transmis": {}, "confirme": {}, "partiellement-recu": {}, "recu": {}, "annule": {},
	},
	"expenses": {"enregistre": {}, "annule": {}},
}

var errStockLimit = errors.New("stock exceeds supported limit")

var defaultOperationStatus = map[string]string{
	"tickets": "nouveau", "returns": "nouveau", "campaigns": "brouillon",
	"suppliers": "actif", "purchase-orders": "brouillon", "expenses": "enregistre",
}

type Record struct {
	ID        string          `json:"id"`
	Status    string          `json:"status"`
	Subject   string          `json:"subject"`
	Data      json.RawMessage `json:"data"`
	CreatedAt time.Time       `json:"createdAt"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

type recordInput struct {
	Status  string          `json:"status"`
	Subject string          `json:"subject"`
	Data    json.RawMessage `json:"data"`
}

type supportSubmissionLimiter struct {
	mu      sync.Mutex
	windows map[string]supportSubmissionState
}

type supportSubmissionState struct {
	start time.Time
	count int
}

func main() {
	port := env("OPERATIONS_PORT", "8085")
	dataDir := env("DATA_DIR", "./data")
	db, err := database.Open(filepath.Join(dataDir, "rosera.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := importLegacyRecords(db, dataDir); err != nil {
		log.Fatalf("import legacy operation records: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("operations"))
	mux.HandleFunc("/", operationsHandler(db))

	log.Printf("operations service listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func operationsHandler(db *database.DB) http.HandlerFunc {
	limiter := &supportSubmissionLimiter{windows: make(map[string]supportSubmissionState)}
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == supportTicketPath {
			submitSupportTicket(db, limiter, w, r)
			return
		}
		if !strings.HasPrefix(r.URL.Path, operationsPrefix) {
			httpx.Error(w, http.StatusNotFound, "not found")
			return
		}
		parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, operationsPrefix), "/"), "/")
		if len(parts) < 1 || len(parts) > 3 {
			httpx.Error(w, http.StatusNotFound, "resource not found")
			return
		}
		resource := parts[0]
		if _, ok := operationResources[resource]; !ok {
			httpx.Error(w, http.StatusNotFound, "resource not found")
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		if len(parts) == 3 {
			if resource == "returns" && parts[1] != "" {
				switch parts[2] {
				case "history":
					if !httpx.Method(w, r, http.MethodGet) {
						return
					}
					listReturnHistory(db, parts[1], w, r)
					return
				case "notes":
					if !httpx.Method(w, r, http.MethodPost) {
						return
					}
					addReturnNote(db, parts[1], w, r)
					return
				}
			}
			if resource != "purchase-orders" || parts[1] == "" || parts[2] != "receive" {
				httpx.Error(w, http.StatusNotFound, "resource not found")
				return
			}
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			receivePurchaseOrder(db, parts[1], w, r)
			return
		}

		if resource == "expenses" {
			expensesHandler(db, parts, w, r)
			return
		}

		if len(parts) == 1 {
			switch r.Method {
			case http.MethodGet:
				listRecords(db, resource, w, r)
			case http.MethodPost:
				createRecord(db, resource, w, r)
			default:
				httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			}
			return
		}

		if parts[1] == "" {
			httpx.Error(w, http.StatusNotFound, "record not found")
			return
		}
		if r.Method != http.MethodPatch {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		updateRecord(db, resource, parts[1], w, r)
	}
}

func submitSupportTicket(db *database.DB, limiter *supportSubmissionLimiter, w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) {
		return
	}
	if !limiter.allow(supportClientIP(r), time.Now()) {
		w.Header().Set("Retry-After", strconv.Itoa(int(supportSubmissionWindow.Seconds())))
		httpx.Error(w, http.StatusTooManyRequests, "too many support requests")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 12<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input struct {
		Name        string `json:"name"`
		Email       string `json:"email"`
		OrderNumber string `json:"orderNumber"`
		Subject     string `json:"subject"`
		Message     string `json:"message"`
	}
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid support request")
		return
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		httpx.Error(w, http.StatusBadRequest, "invalid support request")
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.TrimSpace(input.Email)
	input.OrderNumber = strings.TrimSpace(input.OrderNumber)
	input.Subject = strings.TrimSpace(input.Subject)
	input.Message = strings.TrimSpace(input.Message)
	address, err := mail.ParseAddress(input.Email)
	if input.Name == "" || len(input.Name) > 100 || err != nil || address.Address != input.Email ||
		input.Subject == "" || len(input.Subject) > 200 ||
		input.Message == "" || len(input.Message) > 5000 || len(input.OrderNumber) > 50 {
		httpx.Error(w, http.StatusBadRequest, "name, valid email, subject and message are required")
		return
	}
	now := time.Now().UTC()
	id, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create support request")
		return
	}
	messageID, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create support message")
		return
	}
	message := map[string]any{
		"id": messageID, "sender": "client", "body": input.Message, "createdAt": now,
	}
	payload, err := json.Marshal(map[string]any{
		"description": "", "customerName": input.Name, "email": input.Email,
		"orderNumber": input.OrderNumber, "messages": []any{message},
	})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode support request")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start support request")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO operations_records
		(resource,id,status,subject,data_json,created_at,updated_at) VALUES('tickets',?,'nouveau',?,?,?,?)`,
		id, input.Subject, string(payload), now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("save public support ticket: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save support request")
		return
	}
	auditID, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create support audit entry")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO audit_events
		(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES(?,'client','ticket-created','ticket',?,'{}',?)`,
		auditID, id, now.Format(time.RFC3339Nano)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record support request")
		return
	}
	notificationID, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create support notification")
		return
	}
	notificationData, err := json.Marshal(map[string]string{"ticketId": id})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode support notification")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO notifications
		(id,channel,recipient,subject,body,data_json,created_at)
		VALUES(?,'interne','',?,'Une nouvelle demande client est à traiter.',?,?)`,
		notificationID, "Nouvelle demande client : "+input.Subject, string(notificationData), now.Format(time.RFC3339Nano)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not notify the support team")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save support request")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"id": id, "status": "nouveau", "createdAt": now})
}

func (l *supportSubmissionLimiter) allow(ip string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.windows) > 10_000 {
		for key, window := range l.windows {
			if now.Sub(window.start) >= supportSubmissionWindow {
				delete(l.windows, key)
			}
		}
	}
	window := l.windows[ip]
	if window.start.IsZero() || now.Sub(window.start) >= supportSubmissionWindow {
		window = supportSubmissionState{start: now}
	}
	if window.count >= supportSubmissionLimit {
		l.windows[ip] = window
		return false
	}
	window.count++
	l.windows[ip] = window
	return true
}

func supportClientIP(r *http.Request) string {
	forwarded := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
	if len(forwarded) > 0 {
		candidate := strings.TrimSpace(forwarded[len(forwarded)-1])
		if ip := net.ParseIP(candidate); ip != nil {
			return ip.String()
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}

func listRecords(db *database.DB, resource string, w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := pageParameters(r)
	if !ok {
		httpx.Error(w, http.StatusBadRequest, "invalid pagination parameters")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	status := ""
	if resource == "returns" {
		status = strings.TrimSpace(r.URL.Query().Get("status"))
		if len(status) > 40 || (status != "" && !validStatus(resource, status)) {
			httpx.Error(w, http.StatusBadRequest, "invalid return status filter")
			return
		}
	}
	var total int
	if err := db.QueryRowContext(r.Context(), `SELECT count(*) FROM operations_records
		WHERE resource=? AND (?='' OR status=?) AND
		(?='' OR instr(lower(subject),lower(?))>0 OR instr(lower(data_json),lower(?))>0)`,
		resource, status, status, search, search, search).Scan(&total); err != nil {
		log.Printf("count operation records: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load records")
		return
	}
	rows, err := db.QueryContext(r.Context(), `SELECT id,status,subject,data_json,created_at,updated_at
		FROM operations_records WHERE resource=?
		AND (?='' OR status=?)
		AND (?='' OR instr(lower(subject),lower(?))>0 OR instr(lower(data_json),lower(?))>0)
		ORDER BY created_at DESC,id LIMIT ? OFFSET ?`,
		resource, status, status, search, search, search, limit, offset)
	if err != nil {
		log.Printf("list operation records: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load records")
		return
	}
	defer rows.Close()
	items := make([]Record, 0)
	for rows.Next() {
		var item Record
		var data, createdAt, updatedAt string
		if err := rows.Scan(&item.ID, &item.Status, &item.Subject, &data, &createdAt, &updatedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read records")
			return
		}
		item.Data = json.RawMessage(data)
		if item.CreatedAt, err = time.Parse(time.RFC3339Nano, createdAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored record has invalid creation date")
			return
		}
		if item.UpdatedAt, err = time.Parse(time.RFC3339Nano, updatedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored record has invalid update date")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read records")
		return
	}
	if err := rows.Close(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close record list")
		return
	}
	response := map[string]any{
		"items": items, "total": total, "limit": limit, "offset": offset,
	}
	if resource == "returns" {
		counts := make(map[string]int, len(operationStatuses["returns"]))
		for returnStatus := range operationStatuses["returns"] {
			counts[returnStatus] = 0
		}
		countRows, err := db.QueryContext(r.Context(), `SELECT status,count(*) FROM operations_records
			WHERE resource='returns' GROUP BY status`)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count return requests")
			return
		}
		for countRows.Next() {
			var returnStatus string
			var count int
			if err := countRows.Scan(&returnStatus, &count); err != nil {
				countRows.Close()
				httpx.Error(w, http.StatusInternalServerError, "could not read return request counts")
				return
			}
			counts[returnStatus] = count
		}
		if err := countRows.Err(); err != nil {
			countRows.Close()
			httpx.Error(w, http.StatusInternalServerError, "could not read return request counts")
			return
		}
		if err := countRows.Close(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read return request counts")
			return
		}
		response["statusCounts"] = counts
	}
	httpx.JSON(w, http.StatusOK, response)
}

func createRecord(db *database.DB, resource string, w http.ResponseWriter, r *http.Request) {
	input, ok := decodeRecordInput(w, r)
	if !ok {
		return
	}
	if resource == "purchase-orders" {
		var valid bool
		input.Data, valid = normalizePurchaseOrderData(input.Data)
		if !valid {
			httpx.Error(w, http.StatusBadRequest, "purchase order currency must be XOF or EUR")
			return
		}
	}
	if input.Status == "" {
		input.Status = defaultOperationStatus[resource]
	}
	if !validRecordInput(resource, input) || (resource == "purchase-orders" &&
		(input.Status == "partiellement-recu" || input.Status == "recu" || !validPurchaseOrderItems(input.Data, false))) {
		httpx.Error(w, http.StatusBadRequest, "subject, status and valid JSON data are required")
		return
	}
	if resource == "purchase-orders" && !validPurchaseOrderSupplier(r.Context(), db, input.Data, true) {
		httpx.Error(w, http.StatusBadRequest, "purchase orders require an active supplier")
		return
	}
	if resource == "purchase-orders" && !purchaseOrderProductsExist(r.Context(), db, input.Data) {
		httpx.Error(w, http.StatusBadRequest, "purchase order must reference existing products and variants")
		return
	}
	id, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create record identifier")
		return
	}
	now := time.Now().UTC()
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start record transaction")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO operations_records
		(resource,id,status,subject,data_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`,
		resource, id, input.Status, input.Subject, string(input.Data),
		now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("create operation record: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save record")
		return
	}
	if err := recordOperationAudit(r.Context(), tx, "operation-created", resource, id, input.Subject, input.Status); err != nil {
		log.Printf("audit operation creation: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not record operation activity")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save record")
		return
	}
	httpx.JSON(w, http.StatusCreated, Record{
		ID: id, Status: input.Status, Subject: input.Subject, Data: input.Data, CreatedAt: now, UpdatedAt: now,
	})
}

func updateRecord(db *database.DB, resource, id string, w http.ResponseWriter, r *http.Request) {
	input, ok := decodeRecordInput(w, r)
	if !ok {
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start record transaction")
		return
	}
	defer tx.Rollback()
	var previousStatus, previousData string
	if err := tx.QueryRowContext(r.Context(), `SELECT status,data_json FROM operations_records WHERE resource=? AND id=?`,
		resource, id).Scan(&previousStatus, &previousData); errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "record not found")
		return
	} else if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read record")
		return
	}
	if resource == "purchase-orders" {
		var valid bool
		input.Data, valid = normalizePurchaseOrderData(input.Data)
		if !valid {
			httpx.Error(w, http.StatusBadRequest, "purchase order currency must be XOF or EUR")
			return
		}
	}
	if !validRecordContent(input) || (input.Status != previousStatus && !validStatus(resource, input.Status)) ||
		(resource == "purchase-orders" && (input.Status == "partiellement-recu" || input.Status == "recu") &&
			input.Status != previousStatus) ||
		(resource == "purchase-orders" && (previousStatus == "partiellement-recu" || previousStatus == "recu") &&
			(input.Status != previousStatus || !samePurchaseOrderDetails([]byte(previousData), input.Data))) ||
		(resource == "purchase-orders" && !validPurchaseOrderItems(input.Data, previousStatus == "partiellement-recu" || previousStatus == "recu")) {
		httpx.Error(w, http.StatusBadRequest, "subject, status and valid JSON data are required")
		return
	}
	if resource == "returns" && !validReturnTransition(previousStatus, input.Status) {
		httpx.Error(w, http.StatusConflict, "invalid return status transition")
		return
	}
	if resource == "purchase-orders" && !validPurchaseOrderSupplier(r.Context(), db, input.Data, false) {
		httpx.Error(w, http.StatusBadRequest, "purchase order must reference an existing supplier")
		return
	}
	if resource == "purchase-orders" && !purchaseOrderProductsExist(r.Context(), db, input.Data) {
		httpx.Error(w, http.StatusBadRequest, "purchase order must reference existing products and variants")
		return
	}
	now := time.Now().UTC()
	result, err := tx.ExecContext(r.Context(), `UPDATE operations_records SET status=?,subject=?,data_json=?,updated_at=?
		WHERE resource=? AND id=?`,
		input.Status, input.Subject, string(input.Data), now.Format(time.RFC3339Nano), resource, id)
	if err != nil {
		log.Printf("update operation record: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not update record")
		return
	}
	changed, err := result.RowsAffected()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update record")
		return
	}
	if changed == 0 {
		httpx.Error(w, http.StatusNotFound, "record not found")
		return
	}
	var createdAt string
	if err := tx.QueryRowContext(r.Context(), `SELECT created_at FROM operations_records WHERE resource=? AND id=?`,
		resource, id).Scan(&createdAt); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read updated record")
		return
	}
	created, err := time.Parse(time.RFC3339Nano, createdAt)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "stored record has invalid creation date")
		return
	}
	if err := recordOperationAudit(r.Context(), tx, "operation-updated", resource, id, input.Subject, input.Status); err != nil {
		log.Printf("audit operation update: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not record operation activity")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update record")
		return
	}
	httpx.JSON(w, http.StatusOK, Record{
		ID: id, Status: input.Status, Subject: input.Subject, Data: input.Data, CreatedAt: created, UpdatedAt: now,
	})
}

func recordOperationAudit(ctx context.Context, tx *sql.Tx, action, resource, resourceID, subject, status string) error {
	auditID, err := newRecordID()
	if err != nil {
		return fmt.Errorf("create audit identifier: %w", err)
	}
	payload, err := json.Marshal(map[string]string{"subject": subject, "status": status})
	if err != nil {
		return fmt.Errorf("encode audit details: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,'admin',?,?,?,?)`, auditID, action, resource, resourceID, string(payload)); err != nil {
		return fmt.Errorf("insert audit event: %w", err)
	}
	return nil
}

type returnInternalNote struct {
	ID        string    `json:"id"`
	Author    string    `json:"author"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

type returnHistoryEvent struct {
	ID        string          `json:"id"`
	Actor     string          `json:"actor"`
	Action    string          `json:"action"`
	Payload   json.RawMessage `json:"payload"`
	CreatedAt time.Time       `json:"createdAt"`
}

func addReturnNote(db *database.DB, id string, w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input struct {
		Body string `json:"body"`
	}
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid return note")
		return
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "return note must contain one JSON object")
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	if input.Body == "" || len(input.Body) > 2000 {
		httpx.Error(w, http.StatusBadRequest, "return note must contain 1 to 2000 characters")
		return
	}

	var exists int
	if err := db.QueryRowContext(r.Context(), `SELECT 1 FROM operations_records WHERE resource='returns' AND id=?`, id).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "return request not found")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "could not load return request")
		}
		return
	}
	noteID, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create return note")
		return
	}
	note := returnInternalNote{ID: noteID, Author: "Équipe ROSERA", Body: input.Body, CreatedAt: time.Now().UTC()}
	payload, err := json.Marshal(map[string]string{"body": note.Body})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode return note")
		return
	}
	if _, err := db.ExecContext(r.Context(), `INSERT INTO audit_events
		(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES(?,'admin','return-note-added','returns',?,?,?)`,
		note.ID, id, string(payload), note.CreatedAt.Format(time.RFC3339Nano)); err != nil {
		log.Printf("save internal return note: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save return note")
		return
	}
	httpx.JSON(w, http.StatusCreated, note)
}

func listReturnHistory(db *database.DB, id string, w http.ResponseWriter, r *http.Request) {
	var exists int
	if err := db.QueryRowContext(r.Context(), `SELECT 1 FROM operations_records WHERE resource='returns' AND id=?`, id).Scan(&exists); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "return request not found")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "could not load return request")
		}
		return
	}
	rows, err := db.QueryContext(r.Context(), `SELECT id,actor,action,payload_json,created_at FROM audit_events
		WHERE resource_id=? AND resource IN ('return','returns')
		ORDER BY datetime(created_at),id`, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load return history")
		return
	}
	defer rows.Close()
	items := make([]returnHistoryEvent, 0)
	for rows.Next() {
		var item returnHistoryEvent
		var payload, createdAt string
		if err := rows.Scan(&item.ID, &item.Actor, &item.Action, &payload, &createdAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read return history")
			return
		}
		item.Payload = json.RawMessage(payload)
		item.CreatedAt, err = parseOperationDate(createdAt)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "return history contains an invalid date")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read return history")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
}

func validReturnTransition(current, next string) bool {
	if current == next {
		return true
	}
	switch current {
	case "nouveau":
		return next == "analyse" || next == "refuse"
	case "analyse":
		return next == "retour-autorise" || next == "litige" || next == "refuse"
	case "retour-autorise":
		return next == "colis-recu" || next == "litige" || next == "refuse"
	case "colis-recu":
		return next == "litige" || next == "refuse"
	case "litige":
		return next == "retour-autorise" || next == "colis-recu" || next == "refuse"
	default:
		return false
	}
}

func parseOperationDate(value string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02 15:04:05"} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid operation date %q", value)
}

type purchaseOrderItem struct {
	ProductID string `json:"productId"`
	VariantID string `json:"variantId,omitempty"`
	Quantity  int    `json:"quantity"`
	Received  int    `json:"received"`
	UnitCost  *int64 `json:"unitCost,omitempty"`
}

type receivedPurchaseOrderItem struct {
	ProductID string `json:"productId"`
	VariantID string `json:"variantId,omitempty"`
	Quantity  int    `json:"quantity"`
}

func normalizePurchaseOrderData(raw json.RawMessage) (json.RawMessage, bool) {
	var data map[string]json.RawMessage
	if err := json.Unmarshal(raw, &data); err != nil || data == nil {
		return nil, false
	}
	currency := "XOF"
	if value, exists := data["currency"]; exists {
		if err := json.Unmarshal(value, &currency); err != nil {
			return nil, false
		}
		currency = strings.ToUpper(strings.TrimSpace(currency))
	}
	if currency != "XOF" && currency != "EUR" {
		return nil, false
	}
	encodedCurrency, err := json.Marshal(currency)
	if err != nil {
		return nil, false
	}
	data["currency"] = encodedCurrency
	normalized, err := json.Marshal(data)
	return normalized, err == nil
}

func validPurchaseOrderItems(raw json.RawMessage, allowReceived bool) bool {
	var data map[string]json.RawMessage
	if err := json.Unmarshal(raw, &data); err != nil || data == nil {
		return false
	}
	var items []purchaseOrderItem
	if err := json.Unmarshal(data["items"], &items); err != nil || len(items) == 0 || len(items) > 100 {
		return false
	}
	seen := make(map[string]struct{}, len(items))
	for _, item := range items {
		if strings.TrimSpace(item.ProductID) == "" || len(item.ProductID) > 128 || len(item.VariantID) > 128 ||
			item.Quantity < 1 || item.Quantity > 1_000_000_000 || item.Received < 0 ||
			item.Received > item.Quantity || (!allowReceived && item.Received != 0) ||
			item.UnitCost != nil && (*item.UnitCost < 0 || *item.UnitCost > 1_000_000_000_000) {
			return false
		}
		key := item.ProductID + "\x00" + item.VariantID
		if _, exists := seen[key]; exists {
			return false
		}
		seen[key] = struct{}{}
	}
	return true
}

func samePurchaseOrderDetails(previous, next []byte) bool {
	read := func(raw []byte) ([]purchaseOrderItem, bool) {
		var data map[string]json.RawMessage
		if err := json.Unmarshal(raw, &data); err != nil || data == nil {
			return nil, false
		}
		var items []purchaseOrderItem
		if err := json.Unmarshal(data["items"], &items); err != nil {
			return nil, false
		}
		return items, true
	}
	oldItems, ok := read(previous)
	if !ok {
		return false
	}
	newItems, ok := read(next)
	if !ok || len(oldItems) != len(newItems) {
		return false
	}
	var oldData, newData map[string]json.RawMessage
	if json.Unmarshal(previous, &oldData) != nil || json.Unmarshal(next, &newData) != nil {
		return false
	}
	var oldSupplier, newSupplier string
	if json.Unmarshal(oldData["supplierId"], &oldSupplier) != nil ||
		json.Unmarshal(newData["supplierId"], &newSupplier) != nil || oldSupplier != newSupplier {
		return false
	}
	oldCurrency, oldValid := normalizePurchaseOrderData(previous)
	newCurrency, newValid := normalizePurchaseOrderData(next)
	if !oldValid || !newValid {
		return false
	}
	var oldOrderData, newOrderData map[string]json.RawMessage
	if json.Unmarshal(oldCurrency, &oldOrderData) != nil || json.Unmarshal(newCurrency, &newOrderData) != nil ||
		string(oldOrderData["currency"]) != string(newOrderData["currency"]) {
		return false
	}
	for index := range oldItems {
		oldItem, newItem := oldItems[index], newItems[index]
		if oldItem.ProductID != newItem.ProductID || oldItem.VariantID != newItem.VariantID ||
			oldItem.Quantity != newItem.Quantity || oldItem.Received != newItem.Received ||
			!sameOptionalCost(oldItem.UnitCost, newItem.UnitCost) {
			return false
		}
	}
	return true
}

func sameOptionalCost(left, right *int64) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return *left == *right
}

func validPurchaseOrderSupplier(ctx context.Context, db *database.DB, raw json.RawMessage, requireActive bool) bool {
	var data map[string]json.RawMessage
	if json.Unmarshal(raw, &data) != nil || data == nil {
		return false
	}
	var supplierID string
	if json.Unmarshal(data["supplierId"], &supplierID) != nil || strings.TrimSpace(supplierID) == "" {
		return false
	}
	var status string
	if err := db.QueryRowContext(ctx, `SELECT status FROM operations_records WHERE resource='suppliers' AND id=?`,
		supplierID).Scan(&status); err != nil {
		return false
	}
	return !requireActive || status == "actif"
}

func purchaseOrderProductsExist(ctx context.Context, db *database.DB, raw json.RawMessage) bool {
	var data map[string]json.RawMessage
	if json.Unmarshal(raw, &data) != nil || data == nil {
		return false
	}
	var items []purchaseOrderItem
	if json.Unmarshal(data["items"], &items) != nil || len(items) == 0 {
		return false
	}
	for _, item := range items {
		var count int
		var err error
		if item.VariantID == "" {
			err = db.QueryRowContext(ctx, `SELECT count(*) FROM products WHERE id=?`, item.ProductID).Scan(&count)
		} else {
			err = db.QueryRowContext(ctx, `SELECT count(*) FROM product_variants WHERE product_id=? AND id=?`,
				item.ProductID, item.VariantID).Scan(&count)
		}
		if err != nil || count != 1 {
			return false
		}
	}
	return true
}

func receivePurchaseOrder(db *database.DB, id string, w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var request struct {
		Items []receivedPurchaseOrderItem `json:"items"`
	}
	if err := decoder.Decode(&request); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid receipt JSON")
		return
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "request must contain one JSON object")
		return
	}
	if len(request.Items) == 0 || len(request.Items) > 100 {
		httpx.Error(w, http.StatusBadRequest, "receipt must contain between 1 and 100 items")
		return
	}
	receivedByKey := make(map[string]int, len(request.Items))
	for _, item := range request.Items {
		if strings.TrimSpace(item.ProductID) == "" || item.Quantity < 1 || item.Quantity > 1_000_000_000 ||
			len(item.ProductID) > 128 || len(item.VariantID) > 128 {
			httpx.Error(w, http.StatusBadRequest, "each receipt item requires a product and a positive quantity")
			return
		}
		key := item.ProductID + "\x00" + item.VariantID
		if _, exists := receivedByKey[key]; exists {
			httpx.Error(w, http.StatusBadRequest, "receipt contains duplicate product variants")
			return
		}
		receivedByKey[key] = item.Quantity
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not start purchase receipt")
		return
	}
	defer tx.Rollback()

	var status, subject, rawData, createdAt string
	if err := tx.QueryRowContext(r.Context(), `SELECT status,subject,data_json,created_at FROM operations_records
		WHERE resource='purchase-orders' AND id=?`, id).Scan(&status, &subject, &rawData, &createdAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "purchase order not found")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "could not load purchase order")
		}
		return
	}
	if status != "transmis" && status != "confirme" && status != "partiellement-recu" {
		httpx.Error(w, http.StatusConflict, "purchase order is not ready to receive")
		return
	}

	var data map[string]json.RawMessage
	if err := json.Unmarshal([]byte(rawData), &data); err != nil || data == nil {
		httpx.Error(w, http.StatusInternalServerError, "purchase order data is invalid")
		return
	}
	var items []purchaseOrderItem
	if err := json.Unmarshal(data["items"], &items); err != nil || len(items) == 0 {
		httpx.Error(w, http.StatusBadRequest, "purchase order has no valid item list")
		return
	}
	currency := "XOF"
	if value, exists := data["currency"]; exists {
		if err := json.Unmarshal(value, &currency); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "purchase order currency is invalid")
			return
		}
		currency = strings.ToUpper(strings.TrimSpace(currency))
	}
	if currency != "XOF" && currency != "EUR" {
		httpx.Error(w, http.StatusInternalServerError, "purchase order currency is invalid")
		return
	}
	itemIndexes := make(map[string]int, len(items))
	for index, item := range items {
		if strings.TrimSpace(item.ProductID) == "" || item.Quantity < 1 || item.Received < 0 ||
			item.Received > item.Quantity {
			httpx.Error(w, http.StatusBadRequest, "purchase order contains invalid item quantities")
			return
		}
		key := item.ProductID + "\x00" + item.VariantID
		if _, exists := itemIndexes[key]; exists {
			httpx.Error(w, http.StatusBadRequest, "purchase order contains duplicate product variants")
			return
		}
		itemIndexes[key] = index
	}
	for key, quantity := range receivedByKey {
		index, exists := itemIndexes[key]
		if !exists || quantity > items[index].Quantity-items[index].Received {
			httpx.Error(w, http.StatusBadRequest, "receipt quantity exceeds the remaining purchase quantity")
			return
		}
	}
	for key, quantity := range receivedByKey {
		index := itemIndexes[key]
		item := items[index]
		if err := addReceivedStock(r.Context(), tx, id, item.ProductID, item.VariantID, quantity, item.UnitCost, currency); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				httpx.Error(w, http.StatusNotFound, "receipt product or variant not found")
			} else if errors.Is(err, errStockLimit) {
				httpx.Error(w, http.StatusConflict, "received quantity would exceed the supported stock limit")
			} else {
				log.Printf("apply purchase receipt %s: %v", id, err)
				httpx.Error(w, http.StatusInternalServerError, "could not update received stock")
			}
			return
		}
		items[index].Received += quantity
	}
	allReceived := true
	for _, item := range items {
		if item.Received != item.Quantity {
			allReceived = false
			break
		}
	}
	nextStatus := "partiellement-recu"
	if allReceived {
		nextStatus = "recu"
	}
	encodedItems, err := json.Marshal(items)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode received items")
		return
	}
	data["items"] = encodedItems
	encodedData, err := json.Marshal(data)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode purchase order")
		return
	}
	now := time.Now().UTC()
	if _, err := tx.ExecContext(r.Context(), `UPDATE operations_records SET status=?,data_json=?,updated_at=?
		WHERE resource='purchase-orders' AND id=?`, nextStatus, string(encodedData), now.Format(time.RFC3339Nano), id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update purchase order")
		return
	}
	auditID, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create activity log record")
		return
	}
	auditData, err := json.Marshal(map[string]any{"items": request.Items})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not encode activity log record")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,'admin','purchase-order-received','purchase-order',?,?)`, auditID, id, string(auditData)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save activity log record")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not commit purchase receipt")
		return
	}
	created, err := time.Parse(time.RFC3339Nano, createdAt)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "stored purchase order has an invalid creation date")
		return
	}
	httpx.JSON(w, http.StatusOK, Record{
		ID: id, Status: nextStatus, Subject: subject, Data: encodedData, CreatedAt: created, UpdatedAt: now,
	})
}

func addReceivedStock(ctx context.Context, tx *sql.Tx, purchaseOrderID, productID, variantID string, quantity int, unitCost *int64, currency string) error {
	var current sql.NullInt64
	var productPayload string
	if err := tx.QueryRowContext(ctx, `SELECT stock,payload_json FROM products WHERE id=?`, productID).
		Scan(&current, &productPayload); err != nil {
		return err
	}
	if variantID == "" {
		old := int64(0)
		if current.Valid {
			old = current.Int64
		}
		next := old + int64(quantity)
		if next > 1_000_000_000 {
			return errStockLimit
		}
		nextPayload, err := payloadWithStock(productPayload, int(next))
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
			next, nextPayload, productID); err != nil {
			return err
		}
	} else {
		var variantStock sql.NullInt64
		var variantPayload string
		if err := tx.QueryRowContext(ctx, `SELECT stock,payload_json FROM product_variants WHERE product_id=? AND id=?`,
			productID, variantID).Scan(&variantStock, &variantPayload); err != nil {
			return err
		}
		old := int64(0)
		if variantStock.Valid {
			old = variantStock.Int64
		}
		next := old + int64(quantity)
		if next > 1_000_000_000 {
			return errStockLimit
		}
		variantJSON, err := payloadWithStock(variantPayload, int(next))
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE product_variants SET stock=?,payload_json=? WHERE product_id=? AND id=?`,
			next, variantJSON, productID, variantID); err != nil {
			return err
		}
		productJSON, err := productPayloadWithVariantStock(productPayload, variantID, int(next))
		if err != nil {
			return err
		}
		var count, tracked int
		var aggregate int64
		if err := tx.QueryRowContext(ctx, `SELECT count(*),count(stock),COALESCE(sum(stock),0)
			FROM product_variants WHERE product_id=?`, productID).Scan(&count, &tracked, &aggregate); err != nil {
			return err
		}
		if count > 0 && count == tracked {
			if aggregate > 1_000_000_000 {
				return errStockLimit
			}
			productJSON, err = payloadWithStock(productJSON, int(aggregate))
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
				aggregate, productJSON, productID)
		} else if current.Valid {
			nextParentStock := current.Int64 + int64(quantity)
			if nextParentStock > 1_000_000_000 {
				return errStockLimit
			}
			productJSON, err = payloadWithStock(productJSON, int(nextParentStock))
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE products SET stock=?,payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
				nextParentStock, productJSON, productID)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE products SET payload_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
				productJSON, productID)
		}
		if err != nil {
			return err
		}
	}
	movementID, err := newRecordID()
	if err != nil {
		return err
	}
	variantValue := any(nil)
	if variantID != "" {
		variantValue = variantID
	}
	costValue := any(nil)
	if unitCost != nil {
		costValue = *unitCost
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO stock_movements(id,product_id,variant_id,quantity,reason,unit_cost,currency)
		VALUES(?,?,?,?,?,?,?)`, movementID, productID, variantValue, quantity, "purchase-order:"+purchaseOrderID, costValue, currency)
	return err
}

func payloadWithStock(raw string, stock int) (string, error) {
	var payload map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &payload); err != nil || payload == nil {
		return "", fmt.Errorf("invalid stock payload")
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

func decodeRecordInput(w http.ResponseWriter, r *http.Request) (recordInput, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input recordInput
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid JSON")
		return recordInput{}, false
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "request must contain one JSON object")
		return recordInput{}, false
	}
	input.Subject = strings.TrimSpace(input.Subject)
	input.Status = strings.TrimSpace(input.Status)
	if len(input.Data) == 0 {
		input.Data = json.RawMessage(`{}`)
	}
	return input, true
}

func validRecordInput(resource string, input recordInput) bool {
	return validRecordContent(input) && validStatus(resource, input.Status)
}

func validRecordContent(input recordInput) bool {
	return input.Subject != "" && len(input.Subject) <= 200 &&
		input.Status != "" && len(input.Status) <= 40 && validJSONObject(input.Data)
}

func validStatus(resource, status string) bool {
	_, statusExists := operationStatuses[resource][status]
	return statusExists
}

func validJSONObject(raw json.RawMessage) bool {
	if !json.Valid(raw) {
		return false
	}
	var object map[string]json.RawMessage
	return json.Unmarshal(raw, &object) == nil && object != nil
}

func pageParameters(r *http.Request) (int, int, bool) {
	limit := 100
	offset := 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 200 {
			return 0, 0, false
		}
		limit = value
	}
	if raw := r.URL.Query().Get("offset"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 {
			return 0, 0, false
		}
		offset = value
	}
	if len(r.URL.Query().Get("q")) > 200 {
		return 0, 0, false
	}
	return limit, offset, true
}

type Expense struct {
	ID               string    `json:"id"`
	Category         string    `json:"category"`
	Description      string    `json:"description"`
	Amount           int64     `json:"amount"`
	Currency         string    `json:"currency"`
	OccurredAt       time.Time `json:"occurredAt"`
	Supplier         string    `json:"supplier"`
	InvoiceReference string    `json:"invoiceReference"`
	Status           string    `json:"status"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

type expenseInput struct {
	Category         string `json:"category"`
	Description      string `json:"description"`
	Amount           int64  `json:"amount"`
	Currency         string `json:"currency"`
	OccurredAt       string `json:"occurredAt"`
	Supplier         string `json:"supplier"`
	InvoiceReference string `json:"invoiceReference"`
	Status           string `json:"status"`
}

func expensesHandler(db *database.DB, parts []string, w http.ResponseWriter, r *http.Request) {
	if len(parts) == 1 {
		switch r.Method {
		case http.MethodGet:
			listExpenses(db, w, r)
		case http.MethodPost:
			createExpense(db, w, r)
		default:
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	if len(parts) != 2 || parts[1] == "" {
		httpx.Error(w, http.StatusNotFound, "expense not found")
		return
	}
	if r.Method != http.MethodPatch {
		httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	updateExpense(db, parts[1], w, r)
}

func listExpenses(db *database.DB, w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := pageParameters(r)
	if !ok {
		httpx.Error(w, http.StatusBadRequest, "invalid pagination parameters")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	filter := `(?='' OR instr(lower(category),lower(?))>0 OR instr(lower(description),lower(?))>0
		OR instr(lower(supplier),lower(?))>0 OR instr(lower(invoice_reference),lower(?))>0)`
	var total int
	var totalAmount int64
	if err := db.QueryRowContext(r.Context(), `SELECT count(*),COALESCE(sum(CASE WHEN status='enregistre' THEN amount ELSE 0 END),0)
		FROM expenses WHERE `+filter, search, search, search, search, search).Scan(&total, &totalAmount); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not count expenses")
		return
	}
	rows, err := db.QueryContext(r.Context(), `SELECT id,category,description,amount,currency,occurred_at,supplier,
		invoice_reference,status,created_at,updated_at FROM expenses WHERE `+filter+
		` ORDER BY occurred_at DESC,id DESC LIMIT ? OFFSET ?`, search, search, search, search, search, limit, offset)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not load expenses")
		return
	}
	defer rows.Close()
	items := make([]Expense, 0)
	for rows.Next() {
		var item Expense
		var occurredAt, createdAt, updatedAt string
		if err := rows.Scan(&item.ID, &item.Category, &item.Description, &item.Amount, &item.Currency,
			&occurredAt, &item.Supplier, &item.InvoiceReference, &item.Status, &createdAt, &updatedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read expenses")
			return
		}
		item.OccurredAt, err = time.Parse(time.RFC3339Nano, occurredAt)
		if err == nil {
			item.CreatedAt, err = time.Parse(time.RFC3339Nano, createdAt)
		}
		if err == nil {
			item.UpdatedAt, err = time.Parse(time.RFC3339Nano, updatedAt)
		}
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "stored expense has an invalid date")
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read expenses")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"items": items, "total": total, "totalAmount": totalAmount, "limit": limit, "offset": offset,
	})
}

func createExpense(db *database.DB, w http.ResponseWriter, r *http.Request) {
	input, occurredAt, ok := decodeExpenseInput(w, r)
	if !ok || (input.Status != "" && input.Status != "enregistre") {
		if ok {
			httpx.Error(w, http.StatusBadRequest, "new expenses must be recorded")
		}
		return
	}
	id, err := newRecordID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create expense identifier")
		return
	}
	now := time.Now().UTC()
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not start expense transaction")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO expenses
		(id,category,description,amount,currency,occurred_at,supplier,invoice_reference,status,created_at,updated_at)
		VALUES(?,?,?,?,?,?,?,?,'enregistre',?,?)`,
		id, input.Category, input.Description, input.Amount, input.Currency, occurredAt.Format(time.RFC3339Nano),
		input.Supplier, input.InvoiceReference, now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		log.Printf("create expense: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not save expense")
		return
	}
	if err := writeExpenseAudit(r, tx, "expense-created", id, input); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save expense activity")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not commit expense")
		return
	}
	httpx.JSON(w, http.StatusCreated, Expense{
		ID: id, Category: input.Category, Description: input.Description, Amount: input.Amount, Currency: input.Currency,
		OccurredAt: occurredAt, Supplier: input.Supplier, InvoiceReference: input.InvoiceReference,
		Status: "enregistre", CreatedAt: now, UpdatedAt: now,
	})
}

func updateExpense(db *database.DB, id string, w http.ResponseWriter, r *http.Request) {
	input, occurredAt, ok := decodeExpenseInput(w, r)
	if !ok {
		return
	}
	if input.Status == "" {
		input.Status = "enregistre"
	}
	if input.Status != "enregistre" && input.Status != "annule" {
		httpx.Error(w, http.StatusBadRequest, "invalid expense status")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not start expense transaction")
		return
	}
	defer tx.Rollback()
	var currentStatus, createdAt string
	if err := tx.QueryRowContext(r.Context(), `SELECT status,created_at FROM expenses WHERE id=?`, id).
		Scan(&currentStatus, &createdAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "expense not found")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "could not load expense")
		}
		return
	}
	if currentStatus == "annule" && input.Status == "enregistre" {
		httpx.Error(w, http.StatusConflict, "cancelled expenses cannot be reactivated")
		return
	}
	now := time.Now().UTC()
	if _, err := tx.ExecContext(r.Context(), `UPDATE expenses SET category=?,description=?,amount=?,currency=?,
		occurred_at=?,supplier=?,invoice_reference=?,status=?,updated_at=? WHERE id=?`,
		input.Category, input.Description, input.Amount, input.Currency, occurredAt.Format(time.RFC3339Nano),
		input.Supplier, input.InvoiceReference, input.Status, now.Format(time.RFC3339Nano), id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update expense")
		return
	}
	action := "expense-updated"
	if currentStatus != input.Status && input.Status == "annule" {
		action = "expense-cancelled"
	}
	if err := writeExpenseAudit(r, tx, action, id, input); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save expense activity")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not commit expense")
		return
	}
	created, err := time.Parse(time.RFC3339Nano, createdAt)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "stored expense has an invalid creation date")
		return
	}
	httpx.JSON(w, http.StatusOK, Expense{
		ID: id, Category: input.Category, Description: input.Description, Amount: input.Amount, Currency: input.Currency,
		OccurredAt: occurredAt, Supplier: input.Supplier, InvoiceReference: input.InvoiceReference, Status: input.Status,
		CreatedAt: created, UpdatedAt: now,
	})
}

func decodeExpenseInput(w http.ResponseWriter, r *http.Request) (expenseInput, time.Time, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input expenseInput
	if err := decoder.Decode(&input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "invalid expense JSON")
		return expenseInput{}, time.Time{}, false
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		httpx.Error(w, http.StatusBadRequest, "request must contain one JSON object")
		return expenseInput{}, time.Time{}, false
	}
	input.Category = strings.TrimSpace(input.Category)
	input.Description = strings.TrimSpace(input.Description)
	input.Currency = strings.ToUpper(strings.TrimSpace(input.Currency))
	input.Supplier = strings.TrimSpace(input.Supplier)
	input.InvoiceReference = strings.TrimSpace(input.InvoiceReference)
	if input.Category == "" || len(input.Category) > 80 || input.Description == "" || len(input.Description) > 500 ||
		input.Amount <= 0 || input.Amount > 1_000_000_000_000 || !validCurrency(input.Currency) ||
		input.Supplier != "" && len(input.Supplier) > 200 ||
		input.InvoiceReference != "" && len(input.InvoiceReference) > 160 {
		httpx.Error(w, http.StatusBadRequest, "expense fields are invalid")
		return expenseInput{}, time.Time{}, false
	}
	occurredAt, err := time.Parse("2006-01-02", strings.TrimSpace(input.OccurredAt))
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "occurredAt must be a calendar date")
		return expenseInput{}, time.Time{}, false
	}
	input.OccurredAt = occurredAt.Format("2006-01-02")
	if input.Status != "" && input.Status != "enregistre" && input.Status != "annule" {
		httpx.Error(w, http.StatusBadRequest, "invalid expense status")
		return expenseInput{}, time.Time{}, false
	}
	return input, occurredAt.UTC(), true
}

func validCurrency(value string) bool {
	if len(value) != 3 {
		return false
	}
	for _, character := range value {
		if character < 'A' || character > 'Z' {
			return false
		}
	}
	return true
}

func writeExpenseAudit(r *http.Request, tx *sql.Tx, action, id string, input expenseInput) error {
	auditID, err := newRecordID()
	if err != nil {
		return err
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(r.Context(), `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,'admin',?,'expense',?,?)`, auditID, action, id, string(payload))
	return err
}

func importLegacyRecords(db *database.DB, dataDir string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for resource := range operationResources {
		path := filepath.Join(dataDir, "operations-"+resource+".json")
		raw, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		var records []Record
		if err := json.Unmarshal(raw, &records); err != nil {
			return err
		}
		seenIDs := make(map[string]int, len(records))
		for index, record := range records {
			record.ID = strings.TrimSpace(record.ID)
			record.Subject = strings.TrimSpace(record.Subject)
			record.Status = strings.TrimSpace(record.Status)
			if record.ID == "" || record.Subject == "" || record.Status == "" {
				return errors.New("legacy operation record is missing id, subject or status")
			}
			duplicateIndex := seenIDs[record.ID]
			seenIDs[record.ID] = duplicateIndex + 1
			if duplicateIndex > 0 {
				record.ID = fmt.Sprintf("%s-legacy-%d", record.ID, index)
			}
			if len(record.Data) == 0 {
				record.Data = json.RawMessage(`{}`)
			}
			if !json.Valid(record.Data) {
				return errors.New("legacy operation record contains invalid data")
			}
			if !validJSONObject(record.Data) {
				originalData := append(json.RawMessage(nil), record.Data...)
				wrapped, err := json.Marshal(map[string]json.RawMessage{"legacyData": originalData})
				if err != nil {
					return err
				}
				record.Data = wrapped
			}
			if record.CreatedAt.IsZero() {
				record.CreatedAt = time.Now().UTC()
			}
			if record.UpdatedAt.IsZero() {
				record.UpdatedAt = record.CreatedAt
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO operations_records
				(resource,id,status,subject,data_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`,
				resource, record.ID, record.Status, record.Subject, string(record.Data),
				record.CreatedAt.UTC().Format(time.RFC3339Nano), record.UpdatedAt.UTC().Format(time.RFC3339Nano)); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	ok, err := authz.Admin(r)
	if err != nil {
		log.Printf("admin authentication check: %v", err)
		httpx.Error(w, http.StatusServiceUnavailable, "authentication service unavailable")
		return false
	}
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "admin authentication required")
		return false
	}
	return true
}

func newRecordID() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw[:]), nil
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
