package main

import (
	"encoding/csv"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func testAdminAuth(t *testing.T) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)
}

func TestAuditLogRequiresAdminAndListsPersistedEvents(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json,created_at)
		VALUES('event-1','admin','stock-adjusted','stock','product-1','{"stock":4}','2026-03-01T10:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	handler := auditHandler(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/audit", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/audit?q=product-1", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("authorized status = %d, response %s", response.Code, response.Body.String())
	}
	var result struct {
		Items []AuditEvent `json:"items"`
		Total int          `json:"total"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Total != 1 || len(result.Items) != 1 || result.Items[0].ID != "event-1" ||
		result.Items[0].ResourceID != "product-1" {
		t.Fatalf("unexpected audit response: %s", response.Body.String())
	}

	writeRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/audit", nil)
	writeRequest.Header.Set("Authorization", "Bearer valid-test-token")
	writeResponse := httptest.NewRecorder()
	handler.ServeHTTP(writeResponse, writeRequest)
	if writeResponse.Code != http.StatusMethodNotAllowed {
		t.Fatalf("write status = %d, want %d", writeResponse.Code, http.StatusMethodNotAllowed)
	}
}

func TestOrdersCSVExportRequiresAdminAndExportsRealRowsSafely(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, statement := range []string{
		`INSERT INTO products(id,name,price,payload_json) VALUES('csv-product','=2+2',100,'{"id":"csv-product","name":"=2+2","price":100}')`,
		`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
			VALUES('csv-order','=CMD()','en-attente','XOF',200,200,'{}','{}','2026-12-15T07:00:00Z')`,
		`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price,payload_json)
			VALUES('csv-order','csv-product','=2+2',2,100,'{}')`,
	} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}

	handler := ordersCSV(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/reports/orders.csv", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized export status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}
	request := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/orders.csv", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export status=%d headers=%v body=%s", response.Code, response.Header(), response.Body.String())
	}
	records, err := csv.NewReader(strings.NewReader(response.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[1][0] != "'=CMD()" || records[1][5] != "'=2+2" ||
		records[1][7] != "2" || records[1][9] != "200" {
		t.Fatalf("unexpected CSV export: %#v", records)
	}
}

func TestOperationsCSVExportsKnownAdminResourcesAndNeutralizesFormulas(t *testing.T) {
	testAdminAuth(t)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO operations_records
		(resource,id,status,subject,data_json,created_at,updated_at)
		VALUES('returns','return-1','nouveau','=HYPERLINK("https://example.test")','{"message":"=2+2"}','2026-12-15T07:00:00Z','2026-12-15T07:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO expenses
		(id,category,description,amount,currency,occurred_at,status,created_at,updated_at)
		VALUES('expense-1','transport','Livraison fournisseur',12000,'XOF','2026-12-14T00:00:00Z','enregistre','2026-12-15T07:00:00Z','2026-12-15T07:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	handler := operationsCSV(db)
	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=returns", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized export status=%d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}
	invalid := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=users", nil)
	invalid.Header.Set("Authorization", "Bearer valid-test-token")
	invalidResponse := httptest.NewRecorder()
	handler.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("unsupported resource status=%d, want %d", invalidResponse.Code, http.StatusBadRequest)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=returns", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || !strings.Contains(response.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export status=%d headers=%v body=%s", response.Code, response.Header(), response.Body.String())
	}
	records, err := csv.NewReader(strings.NewReader(response.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[1][1] != "'=HYPERLINK(\"https://example.test\")" || !strings.Contains(records[1][5], `"message":"=2+2"`) {
		t.Fatalf("unexpected operations CSV export: %#v", records)
	}

	expenseRequest := httptest.NewRequest(http.MethodGet, "/v1/admin/reports/operations.csv?resource=expenses", nil)
	expenseRequest.Header.Set("Authorization", "Bearer valid-test-token")
	expenseResponse := httptest.NewRecorder()
	handler.ServeHTTP(expenseResponse, expenseRequest)
	expenses, err := csv.NewReader(strings.NewReader(expenseResponse.Body.String())).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if expenseResponse.Code != http.StatusOK || len(expenses) != 2 ||
		expenses[1][1] != "Livraison fournisseur" || !strings.Contains(expenses[1][5], `"amount":12000`) {
		t.Fatalf("unexpected expense CSV export: status=%d records=%#v", expenseResponse.Code, expenses)
	}
}
