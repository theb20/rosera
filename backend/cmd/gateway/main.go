package main

import (
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/httpx"
)

func main() {
	port := env("GATEWAY_PORT", "8080")
	routes := map[string]string{
		"/v1/auth":          env("AUTH_URL", "http://localhost:8081"),
		"/v1/catalog":       env("CATALOG_URL", "http://localhost:8082"),
		"/v1/orders":        env("ORDERS_URL", "http://localhost:8083"),
		"/v1/customers":     env("CUSTOMERS_URL", "http://localhost:8084"),
		"/v1/operations":    env("OPERATIONS_URL", "http://localhost:8085"),
		"/v1/support":       env("OPERATIONS_URL", "http://localhost:8085"),
		"/v1/admin":         env("ADMIN_URL", "http://localhost:8086"),
		"/v1/notifications": env("NOTIFICATIONS_URL", "http://localhost:8087"),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", httpx.Health("gateway"))
	for prefix, target := range routes {
		parsed, err := url.Parse(target)
		if err != nil {
			log.Fatal(err)
		}
		proxy := serviceProxy(parsed)
		proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
			httpx.Error(w, http.StatusBadGateway, "upstream service unavailable")
		}
		prefix := prefix
		handler := func(w http.ResponseWriter, r *http.Request) {
			proxy.ServeHTTP(w, r)
		}
		mux.HandleFunc(prefix, handler)
		mux.HandleFunc(prefix+"/", handler)
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			httpx.JSON(w, http.StatusOK, map[string]any{
				"service": "rosera-gateway",
				"status":  "ok",
				"time":    time.Now().UTC(),
			})
			return
		}
		httpx.Error(w, http.StatusNotFound, "route not found")
	})

	log.Printf("gateway listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, httpx.CORS(mux)))
}

func serviceProxy(target *url.URL) *httputil.ReverseProxy {
	proxy := httputil.NewSingleHostReverseProxy(target)
	director := proxy.Director
	proxy.Director = func(r *http.Request) {
		r.Header.Del("X-Forwarded-For")
		director(r)
	}
	return proxy
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
