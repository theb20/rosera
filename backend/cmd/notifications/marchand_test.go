package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const jetonDessai = "jeton-de-service-de-trente-caracteres"

func bancMarchand(t *testing.T, secret string) (*database.DB, http.Handler) {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	envoyeur := mailer.Nouveau(db.DB, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://rosera.test"},
		mailer.Journal{}, []byte("secret-de-test-de-trente-deux-octets!!"))
	mux := http.NewServeMux()
	mux.HandleFunc(marchandPath, decisionCatalogueMarchand(db, envoyeur, secret))
	return db, mux
}

func appelMarchand(handler http.Handler, jeton, corps string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, marchandPath, strings.NewReader(corps))
	request.Header.Set("Content-Type", "application/json")
	if jeton != "" {
		request.Header.Set("X-Rosera-Service-Token", jeton)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

const refusDessai = `{"event":"refuse","revisionId":"rev-7","email":"marchand@exemple.test",
	"name":"Maison Koné","version":3,"note":"Trois fiches sans visuel."}`

// Un refus met en file un message qui porte le motif: c'est la seule chose
// que le marchand cherchera en l'ouvrant.
func TestRefusMarchandMetEnFileLeMotif(t *testing.T) {
	db, handler := bancMarchand(t, jetonDessai)
	response := appelMarchand(handler, jetonDessai, refusDessai)
	if response.Code != http.StatusAccepted {
		t.Fatalf("code %d: %s", response.Code, response.Body.String())
	}
	var objet, html, texte string
	if err := db.QueryRow(`SELECT subject,html,text FROM email_outbox
		WHERE template='catalogue-marchand-refuse'`).Scan(&objet, &html, &texte); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(objet, "version 3") {
		t.Errorf("objet sans numéro de version: %q", objet)
	}
	for _, rendu := range []string{html, texte} {
		if !strings.Contains(rendu, "Trois fiches sans visuel.") {
			t.Error("le motif n’apparaît pas dans le message")
		}
	}
}

// La clé d'idempotence porte la révision: rejouer la même décision ne doit
// pas écrire deux fois au marchand.
func TestDecisionMarchandRejoueeNEnvoieQuUnMessage(t *testing.T) {
	db, handler := bancMarchand(t, jetonDessai)
	appelMarchand(handler, jetonDessai, refusDessai)
	response := appelMarchand(handler, jetonDessai, refusDessai)
	if response.Code != http.StatusOK {
		t.Fatalf("code %d: %s", response.Code, response.Body.String())
	}
	var messages int
	if err := db.QueryRow(`SELECT COUNT(*) FROM email_outbox`).Scan(&messages); err != nil {
		t.Fatal(err)
	}
	if messages != 1 {
		t.Fatalf("%d message(s) en file, attendu 1", messages)
	}
}

// Sans jeton valide, rien ne part: cette porte écrit au nom du domaine de la
// boutique, elle ne s'ouvre pas à qui passe.
func TestDecisionMarchandRefuseUnJetonInvalide(t *testing.T) {
	cas := []struct {
		nom    string
		secret string
		jeton  string
		code   int
	}{
		{"jeton absent", jetonDessai, "", http.StatusUnauthorized},
		{"jeton faux", jetonDessai, "jeton-faux-mais-assez-long-quand-meme", http.StatusUnauthorized},
		{"service non configuré", "", jetonDessai, http.StatusServiceUnavailable},
		{"secret trop court", "court", "court", http.StatusUnauthorized},
	}
	for _, essai := range cas {
		t.Run(essai.nom, func(t *testing.T) {
			db, handler := bancMarchand(t, essai.secret)
			response := appelMarchand(handler, essai.jeton, refusDessai)
			if response.Code != essai.code {
				t.Fatalf("code %d, attendu %d", response.Code, essai.code)
			}
			var messages int
			if err := db.QueryRow(`SELECT COUNT(*) FROM email_outbox`).Scan(&messages); err != nil {
				t.Fatal(err)
			}
			if messages != 0 {
				t.Fatalf("%d message(s) en file malgré le refus", messages)
			}
		})
	}
}

// Un évènement inconnu est refusé plutôt que deviné: le gabarit employé
// détermine ce que lit le marchand.
func TestDecisionMarchandRefuseUnEvenementInconnu(t *testing.T) {
	_, handler := bancMarchand(t, jetonDessai)
	response := appelMarchand(handler, jetonDessai,
		`{"event":"approuve","revisionId":"rev-7","email":"m@exemple.test","version":3}`)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("code %d, attendu 400", response.Code)
	}
}
