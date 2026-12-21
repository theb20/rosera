package httpx

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
)

func CachedJSON(w http.ResponseWriter, r *http.Request, status int, value any, cacheControl string) {
	body, err := json.Marshal(value)
	if err != nil {
		log.Printf("encode cached JSON response: %v", err)
		Error(w, http.StatusInternalServerError, "could not encode response")
		return
	}

	CachedResponse(w, r, status, body, ResponseETag(body), cacheControl)
}

func ResponseETag(body []byte) string {
	sum := sha256.Sum256(body)
	return fmt.Sprintf(`W/"%x"`, sum)
}

func CachedResponse(w http.ResponseWriter, r *http.Request, status int, body []byte, etag, cacheControl string) {
	w.Header().Set("Cache-Control", cacheControl)
	w.Header().Set("ETag", etag)
	addVary(w.Header(), "Accept-Encoding")
	if r.Method == http.MethodGet && etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if _, err := w.Write(body); err != nil {
		log.Printf("write cached JSON response: %v", err)
	}
}

func etagMatches(header, etag string) bool {
	etag = strings.TrimPrefix(etag, "W/")
	for _, candidate := range strings.Split(header, ",") {
		candidate = strings.TrimSpace(candidate)
		if candidate == "*" || strings.TrimPrefix(candidate, "W/") == etag {
			return true
		}
	}
	return false
}

func addVary(header http.Header, value string) {
	for _, existing := range header.Values("Vary") {
		for _, token := range strings.Split(existing, ",") {
			if strings.EqualFold(strings.TrimSpace(token), value) {
				return
			}
		}
	}
	header.Add("Vary", value)
}
