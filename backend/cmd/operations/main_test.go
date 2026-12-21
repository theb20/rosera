package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

func setupOperationsAPI(t *testing.T) (*database.DB, http.Handler) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer admin-test-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"email":"admin@example.test","role":"proprietaire","permissions":null}`))
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db, turnstile.WithVerifier(operationsHandler(db), turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	}))
}

func operationRequest(handler http.Handler, method, path, body string, authenticated bool) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if authenticated {
		request.Header.Set("Authorization", "Bearer admin-test-token")
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func TestOperationsRequireAdminAndPersistCreateAndStatusUpdates(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	if response := operationRequest(handler, http.MethodGet, "/v1/operations/tickets", "", false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized list status = %d, want %d", response.Code, http.StatusUnauthorized)
	}

	created := operationRequest(handler, http.MethodPost, "/v1/operations/tickets",
		`{"subject":"Commande endommagée","data":{"description":"Colis reçu abîmé"}}`, true)
	if created.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", created.Code, created.Body.String())
	}
	var record Record
	if err := json.Unmarshal(created.Body.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record.ID == "" || record.Status != "nouveau" || record.Subject != "Commande endommagée" {
		t.Fatalf("unexpected created ticket: %+v", record)
	}
	var auditCount int
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='operation-created' AND resource_id=?`, record.ID).Scan(&auditCount); err != nil {
		t.Fatal(err)
	}
	if auditCount != 1 {
		t.Fatalf("ticket creation should have one audit event, got %d", auditCount)
	}

	listed := operationRequest(handler, http.MethodGet, "/v1/operations/tickets?limit=1&offset=0&q=Commande", "", true)
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), record.ID) {
		t.Fatalf("list status=%d body=%s", listed.Code, listed.Body.String())
	}
	var result struct {
		Items []Record `json:"items"`
		Total int      `json:"total"`
		Limit int      `json:"limit"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 || result.Limit != 1 || len(result.Items) != 1 {
		t.Fatalf("unexpected paginated result: %+v", result)
	}
	if response := operationRequest(handler, http.MethodGet,
		"/v1/operations/tickets?q="+strings.Repeat("x", 201), "", true); response.Code != http.StatusBadRequest {
		t.Fatalf("oversized search status = %d, want %d", response.Code, http.StatusBadRequest)
	}

	updated := operationRequest(handler, http.MethodPatch, "/v1/operations/tickets/"+record.ID,
		`{"subject":"Commande endommagée","status":"resolu","data":{"description":"Avoir proposé"}}`, true)
	if updated.Code != http.StatusOK {
		t.Fatalf("update status = %d, response %s", updated.Code, updated.Body.String())
	}
	if err := json.Unmarshal(updated.Body.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record.Status != "resolu" || record.Data == nil {
		t.Fatalf("update was not returned: %+v", record)
	}
	var storedStatus string
	if err := db.QueryRow(`SELECT status FROM operations_records WHERE resource='tickets' AND id=?`, record.ID).Scan(&storedStatus); err != nil {
		t.Fatal(err)
	}
	if storedStatus != "resolu" {
		t.Fatalf("updated status not persisted: %q", storedStatus)
	}
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE resource_id=? AND action IN ('operation-created','operation-updated')`, record.ID).Scan(&auditCount); err != nil {
		t.Fatal(err)
	}
	if auditCount != 2 {
		t.Fatalf("ticket update should append an audit event, got %d total events", auditCount)
	}

	if response := operationRequest(handler, http.MethodGet, "/v1/operations/tickets?limit=0", "", true); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid pagination status = %d, want %d", response.Code, http.StatusBadRequest)
	}
	if response := operationRequest(handler, http.MethodPost, "/v1/operations/tickets",
		`{"subject":"Ticket","status":"unknown","data":{}}`, true); response.Code != http.StatusBadRequest {
		t.Fatalf("unsupported status = %d, want %d", response.Code, http.StatusBadRequest)
	}
	if response := operationRequest(handler, http.MethodPost, "/v1/operations/tickets",
		`{"subject":"Ticket","status":"nouveau","data":null}`, true); response.Code != http.StatusBadRequest {
		t.Fatalf("non-object data = %d, want %d", response.Code, http.StatusBadRequest)
	}
}

func TestReturnWorkflowFiltersTransitionsNotesAndHistory(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	created := operationRequest(handler, http.MethodPost, "/v1/operations/returns",
		`{"subject":"Demande de retour · RO-20261220-ABCD","data":{"orderNumber":"RO-20261220-ABCD","reason":"produit-endommage","message":"Emballage ouvert"}}`,
		true)
	if created.Code != http.StatusCreated {
		t.Fatalf("create return status = %d, response %s", created.Code, created.Body.String())
	}
	var record Record
	if err := json.Unmarshal(created.Body.Bytes(), &record); err != nil {
		t.Fatal(err)
	}

	if response := operationRequest(handler, http.MethodGet,
		"/v1/operations/returns/"+record.ID+"/history", "", false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized return history status = %d, want %d", response.Code, http.StatusUnauthorized)
	}
	if response := operationRequest(handler, http.MethodPost,
		"/v1/operations/returns/"+record.ID+"/notes", `{"body":"À rappeler"}`, false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized return note status = %d, want %d", response.Code, http.StatusUnauthorized)
	}

	note := operationRequest(handler, http.MethodPost,
		"/v1/operations/returns/"+record.ID+"/notes", `{"body":"À rappeler la cliente"}`, true)
	if note.Code != http.StatusCreated || !strings.Contains(note.Body.String(), "À rappeler la cliente") {
		t.Fatalf("add return note status=%d body=%s", note.Code, note.Body.String())
	}
	if _, err := db.Exec(`INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES('return-request-test','client','return-requested','return',?,'{"reason":"produit-endommage"}','2026-12-20T03:00:00Z')`,
		record.ID); err != nil {
		t.Fatal(err)
	}
	if response := operationRequest(handler, http.MethodPost,
		"/v1/operations/returns/"+record.ID+"/notes", `{"body":"  "}`, true); response.Code != http.StatusBadRequest {
		t.Fatalf("empty return note status = %d, want %d", response.Code, http.StatusBadRequest)
	}

	history := operationRequest(handler, http.MethodGet,
		"/v1/operations/returns/"+record.ID+"/history", "", true)
	if history.Code != http.StatusOK ||
		!strings.Contains(history.Body.String(), `"operation-created"`) ||
		!strings.Contains(history.Body.String(), `"return-requested"`) ||
		!strings.Contains(history.Body.String(), `"return-note-added"`) ||
		!strings.Contains(history.Body.String(), "À rappeler la cliente") {
		t.Fatalf("return history status=%d body=%s", history.Code, history.Body.String())
	}

	filtered := operationRequest(handler, http.MethodGet,
		"/v1/operations/returns?status=nouveau", "", true)
	if filtered.Code != http.StatusOK {
		t.Fatalf("filter returns status=%d body=%s", filtered.Code, filtered.Body.String())
	}
	var page struct {
		Items        []Record       `json:"items"`
		Total        int            `json:"total"`
		StatusCounts map[string]int `json:"statusCounts"`
	}
	if err := json.Unmarshal(filtered.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || len(page.Items) != 1 || page.Items[0].ID != record.ID ||
		page.StatusCounts["nouveau"] != 1 || page.StatusCounts["refuse"] != 0 {
		t.Fatalf("unexpected return queue response: %+v", page)
	}
	if response := operationRequest(handler, http.MethodGet,
		"/v1/operations/returns?status=not-a-status", "", true); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid return status filter = %d, want %d", response.Code, http.StatusBadRequest)
	}

	update := operationRequest(handler, http.MethodPatch, "/v1/operations/returns/"+record.ID,
		`{"subject":"Demande de retour · RO-20261220-ABCD","status":"analyse","data":{"orderNumber":"RO-20261220-ABCD","reason":"produit-endommage","message":"Emballage ouvert"}}`,
		true)
	if update.Code != http.StatusOK {
		t.Fatalf("valid return transition status=%d body=%s", update.Code, update.Body.String())
	}
	invalidTransition := operationRequest(handler, http.MethodPatch, "/v1/operations/returns/"+record.ID,
		`{"subject":"Demande de retour · RO-20261220-ABCD","status":"colis-recu","data":{"orderNumber":"RO-20261220-ABCD","reason":"produit-endommage","message":"Emballage ouvert"}}`,
		true)
	if invalidTransition.Code != http.StatusConflict {
		t.Fatalf("invalid return transition status=%d body=%s", invalidTransition.Code, invalidTransition.Body.String())
	}
}

func TestPublicSupportSubmissionCreatesAdminTicketAndInternalNotification(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	body := `{"name":"Awa Kone","email":"awa@example.test","orderNumber":"RO-20261215-ABCD","subject":"Colis endommagé","message":"Le flacon est arrivé cassé."}`
	created := operationRequest(handler, http.MethodPost, supportTicketPath, body, false)
	if created.Code != http.StatusCreated {
		t.Fatalf("public support submission status=%d body=%s", created.Code, created.Body.String())
	}
	var response struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if response.ID == "" || response.Status != "nouveau" {
		t.Fatalf("unexpected support acknowledgement: %s", created.Body.String())
	}

	page := operationRequest(handler, http.MethodGet, "/v1/operations/tickets?limit=10", "", true)
	var records struct {
		Items []Record `json:"items"`
		Total int      `json:"total"`
	}
	if page.Code != http.StatusOK || json.Unmarshal(page.Body.Bytes(), &records) != nil {
		t.Fatalf("ticket list status=%d body=%s", page.Code, page.Body.String())
	}
	if records.Total != 1 || records.Items[0].ID != response.ID ||
		!strings.Contains(string(records.Items[0].Data), `"awa@example.test"`) ||
		!strings.Contains(string(records.Items[0].Data), `"Le flacon est arrivé cassé."`) {
		t.Fatalf("public request was not persisted for support: %s", page.Body.String())
	}
	var notifications, audits int
	if err := db.QueryRow(`SELECT count(*) FROM notifications WHERE channel='interne'`).Scan(&notifications); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='ticket-created' AND resource_id=?`, response.ID).Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if notifications != 1 || audits != 1 {
		t.Fatalf("support side effects: notifications=%d audits=%d", notifications, audits)
	}

	for attempt := 0; attempt < supportSubmissionLimit-1; attempt++ {
		if result := operationRequest(handler, http.MethodPost, supportTicketPath, body, false); result.Code != http.StatusCreated {
			t.Fatalf("allowed support submission %d status=%d body=%s", attempt+2, result.Code, result.Body.String())
		}
	}
	limited := operationRequest(handler, http.MethodPost, supportTicketPath, body, false)
	if limited.Code != http.StatusTooManyRequests {
		t.Fatalf("rate-limited support submission status=%d, want %d", limited.Code, http.StatusTooManyRequests)
	}
}

func TestLegacyOperationRecordsImportIdempotently(t *testing.T) {
	dataDir := t.TempDir()
	legacy := `[{"id":"ticket-legacy","status":"nouveau","subject":"Ancien ticket","data":{"description":"À conserver"},"createdAt":"2026-01-02T03:04:05Z"},{"id":"ticket-legacy","status":"ancien","subject":"Doublon historique","data":{"description":"À conserver aussi"},"createdAt":"2026-01-02T03:05:05Z"}]`
	if err := os.WriteFile(filepath.Join(dataDir, "operations-tickets.json"), []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}

	db, err := database.Open(filepath.Join(dataDir, "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := importLegacyRecords(db, dataDir); err != nil {
		t.Fatal(err)
	}
	if err := importLegacyRecords(db, dataDir); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM operations_records WHERE resource='tickets'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("legacy records, including duplicate legacy IDs, should be imported once without removing source: count=%d", count)
	}
	var duplicateCount int
	if err := db.QueryRow(`SELECT count(*) FROM operations_records WHERE resource='tickets' AND subject='Doublon historique'`).Scan(&duplicateCount); err != nil {
		t.Fatal(err)
	}
	if duplicateCount != 1 {
		t.Fatalf("duplicate legacy record was not preserved: count=%d", duplicateCount)
	}
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer admin-test-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"email":"admin@example.test","role":"proprietaire","permissions":null}`))
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)
	update := operationRequest(turnstile.WithVerifier(operationsHandler(db), turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	})), http.MethodPatch,
		"/v1/operations/tickets/ticket-legacy-legacy-1",
		`{"subject":"Doublon historique","status":"ancien","data":{"description":"Conservé"}}`, true)
	if update.Code != http.StatusOK {
		t.Fatalf("preserving an unchanged legacy status should be allowed: status=%d body=%s", update.Code, update.Body.String())
	}
	if _, err := os.Stat(filepath.Join(dataDir, "operations-tickets.json")); err != nil {
		t.Fatalf("legacy source file was removed: %v", err)
	}
}

func TestPurchaseOrderReceiptUpdatesStockAndIsAtomic(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	if _, err := db.Exec(`INSERT INTO products(id,name,price,stock,active,payload_json)
		VALUES('receipt-product','Receipt product',100,2,1,'{"id":"receipt-product","name":"Receipt product","price":100,"stock":2}')`); err != nil {
		t.Fatal(err)
	}

	supplierResponse := operationRequest(handler, http.MethodPost, "/v1/operations/suppliers",
		`{"subject":"Supplier A","status":"actif","data":{}}`, true)
	if supplierResponse.Code != http.StatusCreated {
		t.Fatalf("create supplier status = %d, response %s", supplierResponse.Code, supplierResponse.Body.String())
	}
	var supplier Record
	if err := json.Unmarshal(supplierResponse.Body.Bytes(), &supplier); err != nil {
		t.Fatal(err)
	}
	invalidCurrency := operationRequest(handler, http.MethodPost, "/v1/operations/purchase-orders",
		`{"subject":"PO-invalid","status":"confirme","data":{"currency":"USD","supplierId":"`+supplier.ID+`","items":[{"productId":"receipt-product","quantity":1,"received":0,"unitCost":100}]}}`, true)
	if invalidCurrency.Code != http.StatusBadRequest {
		t.Fatalf("unsupported purchase currency status = %d, want %d", invalidCurrency.Code, http.StatusBadRequest)
	}
	invalidCost := operationRequest(handler, http.MethodPost, "/v1/operations/purchase-orders",
		`{"subject":"PO-invalid-cost","status":"confirme","data":{"currency":"XOF","supplierId":"`+supplier.ID+`","items":[{"productId":"receipt-product","quantity":1,"received":0,"unitCost":-1}]}}`, true)
	if invalidCost.Code != http.StatusBadRequest {
		t.Fatalf("negative purchase cost status = %d, want %d", invalidCost.Code, http.StatusBadRequest)
	}
	created := operationRequest(handler, http.MethodPost, "/v1/operations/purchase-orders",
		`{"subject":"PO-100","status":"confirme","data":{"currency":"EUR","supplierId":"`+supplier.ID+`","items":[{"productId":"receipt-product","quantity":5,"received":0,"unitCost":321}]}}`, true)
	if created.Code != http.StatusCreated {
		t.Fatalf("create purchase order status = %d, response %s", created.Code, created.Body.String())
	}
	var order Record
	if err := json.Unmarshal(created.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}

	if response := operationRequest(handler, http.MethodPost,
		"/v1/operations/purchase-orders/"+order.ID+"/receive",
		`{"items":[{"productId":"receipt-product","quantity":3}]}`, false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized receipt status = %d, want %d", response.Code, http.StatusUnauthorized)
	}

	partial := operationRequest(handler, http.MethodPost,
		"/v1/operations/purchase-orders/"+order.ID+"/receive",
		`{"items":[{"productId":"receipt-product","quantity":3}]}`, true)
	if partial.Code != http.StatusOK {
		t.Fatalf("partial receipt status = %d, response %s", partial.Code, partial.Body.String())
	}
	if err := json.Unmarshal(partial.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	if order.Status != "partiellement-recu" {
		t.Fatalf("partial receipt status = %q, want partiellement-recu", order.Status)
	}
	var stock int
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='receipt-product'`).Scan(&stock); err != nil {
		t.Fatal(err)
	}
	if stock != 5 {
		t.Fatalf("stock after partial receipt = %d, want 5", stock)
	}
	var movementCost int64
	var movementCurrency string
	if err := db.QueryRow(`SELECT unit_cost,currency FROM stock_movements
		WHERE reason='purchase-order:'||? ORDER BY created_at,id LIMIT 1`, order.ID).
		Scan(&movementCost, &movementCurrency); err != nil {
		t.Fatal(err)
	}
	if movementCost != 321 || movementCurrency != "EUR" {
		t.Fatalf("partial receipt cost = %d %s, want 321 EUR", movementCost, movementCurrency)
	}

	overReceipt := operationRequest(handler, http.MethodPost,
		"/v1/operations/purchase-orders/"+order.ID+"/receive",
		`{"items":[{"productId":"receipt-product","quantity":3}]}`, true)
	if overReceipt.Code != http.StatusBadRequest {
		t.Fatalf("over-receipt status = %d, want %d", overReceipt.Code, http.StatusBadRequest)
	}
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='receipt-product'`).Scan(&stock); err != nil {
		t.Fatal(err)
	}
	if stock != 5 {
		t.Fatalf("failed over-receipt changed stock to %d, want 5", stock)
	}

	final := operationRequest(handler, http.MethodPost,
		"/v1/operations/purchase-orders/"+order.ID+"/receive",
		`{"items":[{"productId":"receipt-product","quantity":2}]}`, true)
	if final.Code != http.StatusOK {
		t.Fatalf("final receipt status = %d, response %s", final.Code, final.Body.String())
	}
	if err := json.Unmarshal(final.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	if order.Status != "recu" {
		t.Fatalf("final receipt status = %q, want recu", order.Status)
	}
	if response := operationRequest(handler, http.MethodPatch,
		"/v1/operations/purchase-orders/"+order.ID,
		`{"subject":"PO-100","status":"annule","data":{"currency":"EUR","supplierId":"`+supplier.ID+`","items":[{"productId":"receipt-product","quantity":5,"received":5,"unitCost":321}]}}`, true); response.Code != http.StatusBadRequest {
		t.Fatalf("received purchase order was allowed to bypass stock reversal: %d", response.Code)
	}
	var movements, audits int
	if err := db.QueryRow(`SELECT count(*) FROM stock_movements WHERE reason LIKE 'purchase-order:%'`).Scan(&movements); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='purchase-order-received'`).Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if movements != 2 || audits != 2 {
		t.Fatalf("receipt events: movements=%d audits=%d, want 2 each", movements, audits)
	}
	var pricedMovements int
	if err := db.QueryRow(`SELECT count(*) FROM stock_movements
		WHERE reason='purchase-order:'||? AND unit_cost=321 AND currency='EUR'`, order.ID).Scan(&pricedMovements); err != nil {
		t.Fatal(err)
	}
	if pricedMovements != 2 {
		t.Fatalf("priced receipt movements = %d, want 2", pricedMovements)
	}
}

func TestExpenseCRUDValidatesAndCancelsWithoutDeletingHistory(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	invalid := operationRequest(handler, http.MethodPost, "/v1/operations/expenses",
		`{"category":"Transport","description":"Livraison","amount":0,"currency":"XOF","occurredAt":"2026-12-15"}`, true)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("zero expense amount status = %d, want %d", invalid.Code, http.StatusBadRequest)
	}

	created := operationRequest(handler, http.MethodPost, "/v1/operations/expenses",
		`{"category":"Transport","description":"Livraison fournisseur","amount":5000,"currency":"XOF","occurredAt":"2026-12-15","supplier":"Supplier A","invoiceReference":"INV-100"}`, true)
	if created.Code != http.StatusCreated {
		t.Fatalf("create expense status = %d, response %s", created.Code, created.Body.String())
	}
	var expense Expense
	if err := json.Unmarshal(created.Body.Bytes(), &expense); err != nil {
		t.Fatal(err)
	}
	if expense.Status != "enregistre" || expense.Amount != 5000 || expense.Currency != "XOF" {
		t.Fatalf("unexpected expense: %+v", expense)
	}

	list := operationRequest(handler, http.MethodGet, "/v1/operations/expenses?q=Supplier", "", true)
	if list.Code != http.StatusOK {
		t.Fatalf("list expenses status = %d, response %s", list.Code, list.Body.String())
	}
	var page struct {
		Items       []Expense `json:"items"`
		Total       int       `json:"total"`
		TotalAmount int64     `json:"totalAmount"`
	}
	if err := json.Unmarshal(list.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || page.TotalAmount != 5000 || len(page.Items) != 1 || page.Items[0].ID != expense.ID {
		t.Fatalf("unexpected expense page: %s", list.Body.String())
	}

	cancelled := operationRequest(handler, http.MethodPatch, "/v1/operations/expenses/"+expense.ID,
		`{"category":"Transport","description":"Livraison fournisseur","amount":5000,"currency":"XOF","occurredAt":"2026-12-15","supplier":"Supplier A","invoiceReference":"INV-100","status":"annule"}`, true)
	if cancelled.Code != http.StatusOK {
		t.Fatalf("cancel expense status = %d, response %s", cancelled.Code, cancelled.Body.String())
	}
	cancelledPage := operationRequest(handler, http.MethodGet, "/v1/operations/expenses", "", true)
	if err := json.Unmarshal(cancelledPage.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || page.TotalAmount != 0 || page.Items[0].Status != "annule" {
		t.Fatalf("cancelled expense was deleted or counted: %s", cancelledPage.Body.String())
	}
	reactivated := operationRequest(handler, http.MethodPatch, "/v1/operations/expenses/"+expense.ID,
		`{"category":"Transport","description":"Livraison fournisseur","amount":5000,"currency":"XOF","occurredAt":"2026-12-15","supplier":"Supplier A","invoiceReference":"INV-100","status":"enregistre"}`, true)
	if reactivated.Code != http.StatusConflict {
		t.Fatalf("cancelled expense reactivation status = %d, want %d", reactivated.Code, http.StatusConflict)
	}
	var auditCount int
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE resource='expense' AND action IN ('expense-created','expense-cancelled')`).Scan(&auditCount); err != nil {
		t.Fatal(err)
	}
	if auditCount != 2 {
		t.Fatalf("expense audit event count = %d, want 2", auditCount)
	}
}

func TestPurchaseReceiptKeepsVariantAndProductStocksSynchronized(t *testing.T) {
	db, handler := setupOperationsAPI(t)
	if _, err := db.Exec(`INSERT INTO products(id,name,price,stock,active,payload_json)
		VALUES('variant-receipt','Variant receipt',100,2,1,
		'{"id":"variant-receipt","name":"Variant receipt","price":100,"stock":2,"variants":[{"id":"large","label":"Large","price":100,"stock":2}]}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO product_variants(id,product_id,label,price,stock,payload_json)
		VALUES('large','variant-receipt','Large',100,2,'{"id":"large","label":"Large","price":100,"stock":2}')`); err != nil {
		t.Fatal(err)
	}
	supplier := operationRequest(handler, http.MethodPost, "/v1/operations/suppliers",
		`{"subject":"Supplier B","status":"actif","data":{}}`, true)
	var supplierRecord Record
	if supplier.Code != http.StatusCreated || json.Unmarshal(supplier.Body.Bytes(), &supplierRecord) != nil {
		t.Fatalf("supplier creation failed: status=%d body=%s", supplier.Code, supplier.Body.String())
	}
	order := operationRequest(handler, http.MethodPost, "/v1/operations/purchase-orders",
		`{"subject":"PO-variant","status":"confirme","data":{"supplierId":"`+supplierRecord.ID+`","items":[{"productId":"variant-receipt","variantId":"large","quantity":2,"received":0}]}}`, true)
	var orderRecord Record
	if order.Code != http.StatusCreated || json.Unmarshal(order.Body.Bytes(), &orderRecord) != nil {
		t.Fatalf("purchase order creation failed: status=%d body=%s", order.Code, order.Body.String())
	}
	var orderData struct {
		Currency string `json:"currency"`
	}
	if err := json.Unmarshal(orderRecord.Data, &orderData); err != nil || orderData.Currency != "XOF" {
		t.Fatalf("unspecified purchase currency default = %q, want XOF (error %v)", orderData.Currency, err)
	}
	received := operationRequest(handler, http.MethodPost, "/v1/operations/purchase-orders/"+orderRecord.ID+"/receive",
		`{"items":[{"productId":"variant-receipt","variantId":"large","quantity":2}]}`, true)
	if received.Code != http.StatusOK {
		t.Fatalf("variant receipt status = %d, response %s", received.Code, received.Body.String())
	}
	var productStock, variantStock int
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='variant-receipt'`).Scan(&productStock); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT stock FROM product_variants WHERE id='large'`).Scan(&variantStock); err != nil {
		t.Fatal(err)
	}
	if productStock != 4 || variantStock != 4 {
		t.Fatalf("product stock=%d variant stock=%d, want both 4", productStock, variantStock)
	}
}
