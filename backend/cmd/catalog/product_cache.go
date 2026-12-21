package main

import (
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

const (
	productListCacheTTL      = 60 * time.Second
	productListCacheCapacity = 64
	productListCacheControl  = "public, max-age=60, stale-while-revalidate=300"
)

type productListCacheEntry struct {
	body      []byte
	etag      string
	expiresAt time.Time
}

type productListCacheLockKey struct {
	db  *database.DB
	key string
}

type productListCacheLock struct {
	mu   sync.Mutex
	refs int
}

type productListResponseCache struct {
	mu          sync.Mutex
	byDB        map[*database.DB]map[string]productListCacheEntry
	locks       map[productListCacheLockKey]*productListCacheLock
	generations map[*database.DB]uint64
	now         func() time.Time
}

var productResponses = productListResponseCache{
	byDB:        make(map[*database.DB]map[string]productListCacheEntry),
	locks:       make(map[productListCacheLockKey]*productListCacheLock),
	generations: make(map[*database.DB]uint64),
	now:         time.Now,
}

func productListCacheKey(r *http.Request) string {
	return strings.TrimSuffix(r.URL.Path, "/") + "?" + r.URL.Query().Encode()
}

func (c *productListResponseCache) get(db *database.DB, key string) (productListCacheEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	entries := c.byDB[db]
	entry, ok := entries[key]
	if !ok {
		return productListCacheEntry{}, false
	}
	if !c.now().Before(entry.expiresAt) {
		delete(entries, key)
		if len(entries) == 0 {
			delete(c.byDB, db)
		}
		return productListCacheEntry{}, false
	}
	return entry, true
}

func (c *productListResponseCache) lockKey(db *database.DB, key string) func() {
	lockKey := productListCacheLockKey{db: db, key: key}
	c.mu.Lock()
	lock := c.locks[lockKey]
	if lock == nil {
		lock = &productListCacheLock{}
		c.locks[lockKey] = lock
	}
	lock.refs++
	c.mu.Unlock()

	lock.mu.Lock()
	return func() {
		lock.mu.Unlock()
		c.mu.Lock()
		lock.refs--
		if lock.refs == 0 {
			delete(c.locks, lockKey)
		}
		c.mu.Unlock()
	}
}

func (c *productListResponseCache) set(db *database.DB, key string, body []byte, etag string) {
	c.setIfGeneration(db, key, body, etag, c.generation(db))
}

func (c *productListResponseCache) generation(db *database.DB) uint64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.generations[db]
}

func (c *productListResponseCache) setIfGeneration(db *database.DB, key string, body []byte, etag string, generation uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.generations[db] != generation {
		return
	}

	now := c.now()
	entries := c.byDB[db]
	if entries == nil {
		entries = make(map[string]productListCacheEntry)
		c.byDB[db] = entries
	}
	for cachedKey, entry := range entries {
		if !now.Before(entry.expiresAt) {
			delete(entries, cachedKey)
		}
	}
	if _, exists := entries[key]; !exists && len(entries) >= productListCacheCapacity {
		var oldestKey string
		var oldestExpiry time.Time
		for cachedKey, entry := range entries {
			if oldestKey == "" || entry.expiresAt.Before(oldestExpiry) {
				oldestKey, oldestExpiry = cachedKey, entry.expiresAt
			}
		}
		delete(entries, oldestKey)
	}
	entries[key] = productListCacheEntry{
		body:      append([]byte(nil), body...),
		etag:      etag,
		expiresAt: now.Add(productListCacheTTL),
	}
}

func (c *productListResponseCache) invalidate(db *database.DB) {
	c.mu.Lock()
	delete(c.byDB, db)
	if c.generations == nil {
		c.generations = make(map[*database.DB]uint64)
	}
	c.generations[db]++
	c.mu.Unlock()
}

func invalidateProductListCache(db *database.DB) {
	productResponses.invalidate(db)
}
