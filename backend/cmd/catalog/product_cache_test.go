package main

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func TestProductListResponseCacheKeysExpiresAndInvalidates(t *testing.T) {
	now := time.Now()
	cache := productListResponseCache{
		byDB: make(map[*database.DB]map[string]productListCacheEntry),
		now:  func() time.Time { return now },
	}
	db := &database.DB{}
	request := httptest.NewRequest("GET",
		"/v1/catalog/products?limit=2&fields=id%2Cname", nil)
	key := productListCacheKey(request)
	response := []byte(`{"items":["one"],"total":1}`)

	cache.set(db, key, response, "test-etag")
	got, ok := cache.get(db, key)
	if !ok || string(got.body) != string(response) || got.etag != "test-etag" {
		t.Fatal("expected a cached response for the matching query")
	}
	if _, ok := cache.get(db, productListCacheKey(httptest.NewRequest("GET",
		"/v1/catalog/products?limit=3&fields=id%2Cname", nil))); ok {
		t.Fatal("different query parameters must use a different cache entry")
	}

	now = now.Add(productListCacheTTL)
	if _, ok := cache.get(db, key); ok {
		t.Fatal("expired response must be a cache miss")
	}

	cache.set(db, key, response, "test-etag")
	cache.invalidate(db)
	if _, ok := cache.get(db, key); ok {
		t.Fatal("invalidated response must be a cache miss")
	}

	readGeneration := cache.generation(db)
	cache.invalidate(db)
	cache.setIfGeneration(db, key, response, "stale-etag", readGeneration)
	if _, ok := cache.get(db, key); ok {
		t.Fatal("a response from before invalidation must not repopulate the cache")
	}
}
