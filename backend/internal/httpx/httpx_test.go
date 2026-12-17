package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORSUsesConfiguredOriginAllowlist(t *testing.T) {
	t.Setenv("CORS_ALLOWED_ORIGINS", "https://shop.example, https://admin.example")
	handler := CORS(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))

	allowed := httptest.NewRequest(http.MethodGet, "/", nil)
	allowed.Header.Set("Origin", "https://shop.example")
	allowedResponse := httptest.NewRecorder()
	handler.ServeHTTP(allowedResponse, allowed)
	if allowedResponse.Code != http.StatusNoContent ||
		allowedResponse.Header().Get("Access-Control-Allow-Origin") != "https://shop.example" ||
		allowedResponse.Header().Get("Vary") != "Origin" {
		t.Fatalf("allowed origin response: status=%d headers=%v", allowedResponse.Code, allowedResponse.Header())
	}

	blocked := httptest.NewRequest(http.MethodOptions, "/", nil)
	blocked.Header.Set("Origin", "https://unknown.example")
	blockedResponse := httptest.NewRecorder()
	handler.ServeHTTP(blockedResponse, blocked)
	if blockedResponse.Code != http.StatusForbidden || blockedResponse.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("blocked origin response: status=%d headers=%v", blockedResponse.Code, blockedResponse.Header())
	}
}

func TestCORSDefaultsToWildcardWithoutCredentials(t *testing.T) {
	t.Setenv("CORS_ALLOWED_ORIGINS", "")
	handler := CORS(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	request := httptest.NewRequest(http.MethodOptions, "/", nil)
	request.Header.Set("Origin", "https://shop.example")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || response.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("default CORS response: status=%d headers=%v", response.Code, response.Header())
	}
	if response.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Fatal("CORS must not enable credentialed cross-origin requests")
	}
}
