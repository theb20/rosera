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
	proxy.ModifyResponse = stripUpstreamCORS
	return proxy
}

// stripUpstreamCORS retire les en-tetes CORS poses par le service amont.
//
// Chaque service s'enveloppe dans httpx.CORS, et la passerelle aussi. Le
// reverse proxy ajoutant les en-tetes de la reponse amont a ceux deja poses,
// la reponse sortait avec deux Access-Control-Allow-Origin identiques. curl
// s'en accommode, pas un navigateur : il refuse la reponse des que l'en-tete
// apparait plus d'une fois, quelle que soit sa valeur. La boutique recevait
// donc une erreur CORS sur chaque appel, pour une configuration pourtant
// juste -- la panne la plus deroutante qui soit.
//
// La passerelle est seule juge du CORS : c'est elle que le navigateur voit.
func stripUpstreamCORS(response *http.Response) error {
	for name := range response.Header {
		if strings.HasPrefix(http.CanonicalHeaderKey(name), "Access-Control-") {
			response.Header.Del(name)
		}
	}
	// Vary se cumule sans dommage, mais autant ne pas le repeter.
	if valeurs := response.Header.Values("Vary"); len(valeurs) > 1 {
		uniques := make([]string, 0, len(valeurs))
		vu := map[string]bool{}
		for _, valeur := range valeurs {
			if !vu[valeur] {
				vu[valeur] = true
				uniques = append(uniques, valeur)
			}
		}
		response.Header.Del("Vary")
		for _, valeur := range uniques {
			response.Header.Add("Vary", valeur)
		}
	}
	return nil
}

func env(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
