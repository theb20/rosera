package httpx

import (
	"encoding/json"
	"log"
	"net/http"
	"net/url"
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
			originAllowed = originAllowed || isRoseraPerfPreviewOrigin(origin)
			w.Header().Add("Vary", "Origin")
			if originAllowed {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			}
		} else if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		}
		// Tout en-tete que le navigateur doit pouvoir envoyer se declare ici.
		// Un en-tete absent de cette liste n'echoue pas a la lecture : la
		// requete ne part jamais, le navigateur l'arrete au prevol. Le
		// symptome est alors une panne reseau cote client et un service qui
		// ne voit rien passer — d'ou cette liste, tenue a jour a la main.
		w.Header().Set("Access-Control-Allow-Headers",
			"Authorization, Content-Type, X-Order-Access-Token, X-Order-Review-Token")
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

func isRoseraPerfPreviewOrigin(origin string) bool {
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Path != "" ||
		parsed.RawQuery != "" || parsed.Fragment != "" || parsed.Host != parsed.Hostname() {
		return false
	}

	host := parsed.Hostname()
	const suffix = ".web.app"
	if host != strings.ToLower(host) || !strings.HasSuffix(host, suffix) {
		return false
	}

	for _, prefix := range []string{"rosera-by-skignas--perf-test-", "marchandrosera--perf-test-"} {
		if !strings.HasPrefix(host, prefix) {
			continue
		}
		channelHash := strings.TrimSuffix(strings.TrimPrefix(host, prefix), suffix)
		if channelHash == "" {
			return false
		}
		for _, char := range channelHash {
			if (char < 'a' || char > 'z') && (char < '0' || char > '9') && char != '-' {
				return false
			}
		}
		return true
	}
	return false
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
