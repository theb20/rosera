package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOrderNotesRequireAdminAndArePersistedInAuditTrail(t *testing.T) {
	_, mux := setupOrderAPI(t)
	create := httptest.NewRecorder()
	mux.ServeHTTP(create, httptest.NewRequest(http.MethodPost, ordersPath, strings.NewReader(validOrderRequest())))
	if create.Code != http.StatusCreated {
		t.Fatalf("create order status=%d body=%s", create.Code, create.Body.String())
	}
	var response OrderResponse
	if err := json.Unmarshal(create.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	path := ordersPath + "/" + response.Order.Number + "/notes"

	unauthorized := httptest.NewRecorder()
	mux.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, path, nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("no-token status=%d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	add := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"note":"Appeler la cliente demain."}`))
	add.Header.Set("Authorization", "Bearer admin-test-token")
	added := httptest.NewRecorder()
	mux.ServeHTTP(added, add)
	if added.Code != http.StatusCreated {
		t.Fatalf("add note status=%d body=%s", added.Code, added.Body.String())
	}
	var note orderNote
	if err := json.Unmarshal(added.Body.Bytes(), &note); err != nil {
		t.Fatal(err)
	}
	if note.Note != "Appeler la cliente demain." || note.Author != "admin" || note.ID == "" {
		t.Fatalf("created note = %+v", note)
	}

	list := httptest.NewRequest(http.MethodGet, path, nil)
	list.Header.Set("Authorization", "Bearer admin-test-token")
	listed := httptest.NewRecorder()
	mux.ServeHTTP(listed, list)
	if listed.Code != http.StatusOK {
		t.Fatalf("list notes status=%d body=%s", listed.Code, listed.Body.String())
	}
	var result struct {
		Items []orderNote `json:"items"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 || result.Items[0].ID != note.ID || result.Items[0].Note != note.Note {
		t.Fatalf("listed notes = %+v", result.Items)
	}

	invalid := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"note":"  "}`))
	invalid.Header.Set("Authorization", "Bearer admin-test-token")
	invalidResponse := httptest.NewRecorder()
	mux.ServeHTTP(invalidResponse, invalid)
	if invalidResponse.Code != http.StatusBadRequest {
		t.Fatalf("blank note status=%d, want %d", invalidResponse.Code, http.StatusBadRequest)
	}
}
