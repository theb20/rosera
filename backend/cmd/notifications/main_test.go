package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func setupNotificationAPI(t *testing.T) (*database.DB, http.Handler) {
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
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/notifications", notificationCollection(db))
	mux.HandleFunc("/v1/notifications/", notificationResource(db))
	return db, mux
}

func notificationRequest(handler http.Handler, method, path string, authenticated bool) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, nil)
	if authenticated {
		request.Header.Set("Authorization", "Bearer admin-test-token")
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func TestNotificationAPIRequiresAdminAndMarksRowsRead(t *testing.T) {
	db, handler := setupNotificationAPI(t)
	if _, err := db.Exec(`INSERT INTO notifications(id,channel,recipient,subject,body,data_json,created_at)
		VALUES('notification-1','interne','administration','Nouvelle commande','Commande reçue','{}','2026-01-02T03:04:05Z')`); err != nil {
		t.Fatal(err)
	}
	if response := notificationRequest(handler, http.MethodGet, "/v1/notifications", false); response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized list status = %d, want %d", response.Code, http.StatusUnauthorized)
	}
	response := notificationRequest(handler, http.MethodGet, "/v1/notifications?limit=1&offset=0", true)
	if response.Code != http.StatusOK {
		t.Fatalf("list status = %d, response %s", response.Code, response.Body.String())
	}
	var list struct {
		Items  []Notification `json:"items"`
		Total  int            `json:"total"`
		Unread int            `json:"unread"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if list.Total != 1 || list.Unread != 1 || len(list.Items) != 1 || list.Items[0].ID != "notification-1" {
		t.Fatalf("unexpected notification response: %+v", list)
	}

	marked := notificationRequest(handler, http.MethodPatch, "/v1/notifications/notification-1", true)
	if marked.Code != http.StatusOK {
		t.Fatalf("mark read status = %d, response %s", marked.Code, marked.Body.String())
	}
	read := notificationRequest(handler, http.MethodGet, "/v1/notifications", true)
	if !strings.Contains(read.Body.String(), `"unread":0`) {
		t.Fatalf("read count was not updated: %s", read.Body.String())
	}
	if missing := notificationRequest(handler, http.MethodPatch, "/v1/notifications/missing", true); missing.Code != http.StatusNotFound {
		t.Fatalf("unknown notification status = %d, want %d", missing.Code, http.StatusNotFound)
	}
}

func TestEmptyNotificationListReturnsZeroUnread(t *testing.T) {
	_, handler := setupNotificationAPI(t)
	response := notificationRequest(handler, http.MethodGet, "/v1/notifications", true)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"unread":0`) {
		t.Fatalf("empty list should return zero unread: status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestLegacyNotificationsImportIsIdempotentAndNonDestructive(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notifications.json")
	legacy := `[{"id":"notice-1","channel":"email","recipient":"customer@example.test","subject":"Commande","body":"Ancien historique","data":{"order":"RO-1"},"createdAt":"2026-01-02T03:04:05Z"},{"id":"notice-1","channel":"email","recipient":"customer@example.test","subject":"Commande bis","body":"Deuxième historique","data":{},"createdAt":"2026-01-02T03:05:05Z"}]`
	if err := os.WriteFile(path, []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	db, err := database.Open(filepath.Join(filepath.Dir(path), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := importLegacyNotifications(db, path); err != nil {
		t.Fatal(err)
	}
	if err := importLegacyNotifications(db, path); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM notifications`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("legacy notifications should be preserved exactly once, got %d", count)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("legacy notification archive was removed: %v", err)
	}
}
