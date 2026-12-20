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

func TestIntegrationsStatusIsRealAndNeverReturnsSecretValues(t *testing.T) {
	testAdminAuth(t)
	configureCanvaTest(t)
	t.Setenv("RESEND_API_KEY", "integration-test-provider-secret")
	t.Setenv("MAIL_SECRET", strings.Repeat("mail-test-secret", 3))

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	request := httptest.NewRequest(http.MethodGet, "/v1/admin/integrations", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	integrationsHandler(db).ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}

	var result struct {
		Services []integrationStatus `json:"services"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Services) < 4 {
		t.Fatalf("services = %d, want the actual configured services and unsupported connectors", len(result.Services))
	}
	if body := response.Body.String(); strings.Contains(body, "integration-test-provider-secret") ||
		strings.Contains(body, strings.Repeat("mail-test-secret", 3)) ||
		strings.Contains(body, "cnvca-test-secret") {
		t.Fatal("integration status response exposed a secret value")
	}

	states := make(map[string]string, len(result.Services))
	for _, service := range result.Services {
		states[service.Key] = service.State
	}
	if states["backend"] != "ready" || states["email"] != "ready" || states["canva"] != "not-connected" {
		t.Fatalf("unexpected integration states: %#v", states)
	}
}
