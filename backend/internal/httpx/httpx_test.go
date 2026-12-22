package httpx

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestCORSAllowsOnlyRoseraPerfPreviewChannels(t *testing.T) {
	t.Setenv("CORS_ALLOWED_ORIGINS", "https://shop.example")
	handler := CORS(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))

	for _, origin := range []string{
		"https://rosera-by-skignas--perf-test-a1b2c3.web.app",
		"https://marchandrosera--perf-test-a1b2c3.web.app",
	} {
		allowed := httptest.NewRequest(http.MethodGet, "/", nil)
		allowed.Header.Set("Origin", origin)
		allowedResponse := httptest.NewRecorder()
		handler.ServeHTTP(allowedResponse, allowed)
		if allowedResponse.Code != http.StatusNoContent ||
			allowedResponse.Header().Get("Access-Control-Allow-Origin") != origin {
			t.Fatalf("preview origin %q response: status=%d headers=%v", origin, allowedResponse.Code, allowedResponse.Header())
		}
	}

	blocked := httptest.NewRequest(http.MethodOptions, "/", nil)
	blocked.Header.Set("Origin", "https://rosera-by-skignas--other-channel-a1b2c3.web.app")
	blockedResponse := httptest.NewRecorder()
	handler.ServeHTTP(blockedResponse, blocked)
	if blockedResponse.Code != http.StatusForbidden ||
		blockedResponse.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("non-preview origin response: status=%d headers=%v", blockedResponse.Code, blockedResponse.Header())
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

func TestCachedJSONReturnsNotModifiedForMatchingETag(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		CachedJSON(w, r, http.StatusOK, map[string]string{"value": "catalogue"}, "public, max-age=60")
	})

	first := httptest.NewRecorder()
	handler.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/", nil))
	etag := first.Header().Get("ETag")
	if first.Code != http.StatusOK || etag == "" || !strings.Contains(first.Header().Get("Cache-Control"), "max-age=60") {
		t.Fatalf("initial cached response: status=%d headers=%v", first.Code, first.Header())
	}

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("If-None-Match", etag)
	second := httptest.NewRecorder()
	handler.ServeHTTP(second, request)
	if second.Code != http.StatusNotModified || second.Body.Len() != 0 {
		t.Fatalf("conditional response: status=%d body=%s", second.Code, second.Body.String())
	}
}

func TestGzipCompressesJSONAndRespectsExplicitQuality(t *testing.T) {
	handler := Gzip(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		JSON(w, http.StatusOK, map[string]string{"message": strings.Repeat("catalogue ", 40)})
	}))

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Accept-Encoding", "br, gzip")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK || response.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("compressed response: status=%d headers=%v", response.Code, response.Header())
	}
	reader, err := gzip.NewReader(bytes.NewReader(response.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if err := reader.Close(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"message"`) {
		t.Fatalf("decompressed response body = %s", body)
	}

	request = httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("Accept-Encoding", "gzip;q=0, *;q=1")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Header().Get("Content-Encoding") != "" {
		t.Fatalf("explicit gzip exclusion was ignored: headers=%v", response.Header())
	}
}
