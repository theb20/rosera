package httpx

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
)

func JSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("encode response: %v", err)
	}
}

func Error(w http.ResponseWriter, status int, message string) {
	JSON(w, status, map[string]any{"error": message})
}

func CORS(next http.Handler) http.Handler {
	configured := strings.TrimSpace(os.Getenv("CORS_ALLOWED_ORIGINS"))
	allowed := make(map[string]struct{})
	allowAny := configured == ""
	for _, origin := range strings.Split(configured, ",") {
		origin = strings.TrimSpace(origin)
		if origin == "*" {
			allowAny = true
		} else if origin != "" {
			allowed[origin] = struct{}{}
		}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		originAllowed := origin == "" || allowAny
		if origin != "" && !allowAny {
			_, originAllowed = allowed[origin]
			w.Header().Add("Vary", "Origin")
			if originAllowed {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			}
		} else if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		}
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Order-Access-Token")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			if !originAllowed {
				Error(w, http.StatusForbidden, "origin is not allowed")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func Health(name string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		JSON(w, http.StatusOK, map[string]any{"service": name, "status": "ok"})
	}
}

func Method(w http.ResponseWriter, r *http.Request, expected string) bool {
	if r.Method == expected {
		return true
	}
	Error(w, http.StatusMethodNotAllowed, "method not allowed")
	return false
}
