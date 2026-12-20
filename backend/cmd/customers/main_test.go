package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func setupCustomerAPI(t *testing.T) (*database.DB, http.Handler) {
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
	if _, err := db.Exec(`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json)
		VALUES('customer-id-2','binta@example.test','Binta','Traore','0700000001','{}')`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/customers", customerCollection(db))
	return db, mux
}

func TestCustomerAPIUsesSharedDatabaseAndRequiresAdmin(t *testing.T) {
	db, mux := setupCustomerAPI(t)
	_, err := db.Exec(`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json)
		VALUES('customer-id','awa@example.test','Awa','Koné','0700000000','{}')`)
	if err != nil {
		t.Fatal(err)
	}

	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/customers", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized list status = %d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/customers?limit=1&q=awa", nil)
	request.Header.Set("Authorization", "Bearer admin-test-token")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("customer list status = %d, response %s", response.Code, response.Body.String())
	}
	var list struct {
		Items []Customer `json:"items"`
		Total int        `json:"total"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if list.Total != 1 || len(list.Items) != 1 || list.Items[0].Email != "awa@example.test" {
		t.Fatalf("customer list did not read shared customer data: %+v", list)
	}
	unfiltered := httptest.NewRequest(http.MethodGet, "/v1/customers?limit=1", nil)
	unfiltered.Header.Set("Authorization", "Bearer admin-test-token")
	page := httptest.NewRecorder()
	mux.ServeHTTP(page, unfiltered)
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), `"total":2`) {
		t.Fatalf("paginated customer list has incorrect total: status=%d body=%s", page.Code, page.Body.String())
	}
}

func TestCustomerCreationValidatesAndPersistsCustomer(t *testing.T) {
	db, mux := setupCustomerAPI(t)
	create := func(body string) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(http.MethodPost, "/v1/customers", strings.NewReader(body))
		request.Header.Set("Authorization", "Bearer admin-test-token")
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		return response
	}
	if response := create(`{"email":"invalid","firstName":"Awa","lastName":"Kone"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid customer status = %d, response %s", response.Code, response.Body.String())
	}

	response := create(`{"email":" AWA@example.test ","firstName":"Awa","lastName":"Kone","phone":"0700000000"}`)
	if response.Code != http.StatusCreated {
		t.Fatalf("create customer status = %d, response %s", response.Code, response.Body.String())
	}
	var customer Customer
	if err := json.Unmarshal(response.Body.Bytes(), &customer); err != nil {
		t.Fatal(err)
	}
	if customer.ID == "" || customer.Email != "awa@example.test" {
		t.Fatalf("customer response was not normalized: %+v", customer)
	}
	var stored int
	if err := db.QueryRow(`SELECT count(*) FROM customers WHERE email='awa@example.test'`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != 1 {
		t.Fatalf("customer was not persisted in shared database: count=%d", stored)
	}
	updated := create(`{"email":"awa@example.test","firstName":"Awa Mariam","lastName":"Kone","phone":"0700000002"}`)
	if updated.Code != http.StatusOK {
		t.Fatalf("upsert existing customer status = %d, response %s", updated.Code, updated.Body.String())
	}
	if err := db.QueryRow(`SELECT first_name FROM customers WHERE email='awa@example.test'`).Scan(&customer.FirstName); err != nil {
		t.Fatal(err)
	}
	if customer.FirstName != "Awa Mariam" {
		t.Fatalf("customer details were not updated: %q", customer.FirstName)
	}
}
