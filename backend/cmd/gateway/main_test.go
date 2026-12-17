package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestServiceProxyReplacesUntrustedForwardedFor(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(r.Header.Get("X-Forwarded-For")))
	}))
	defer upstream.Close()

	target, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "http://gateway.test/v1/orders/track", nil)
	request.RemoteAddr = "203.0.113.42:1234"
	request.Header.Set("X-Forwarded-For", "198.51.100.8")
	response := httptest.NewRecorder()
	serviceProxy(target).ServeHTTP(response, request)

	if response.Code != http.StatusOK || response.Body.String() != "203.0.113.42" {
		t.Fatalf("proxy forwarded-for = %q (status %d), want trusted client IP only", response.Body.String(), response.Code)
	}
}
