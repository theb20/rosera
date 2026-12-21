package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

func accountsMux(t *testing.T) (http.Handler, *database.DB) {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	limiter := newAccountLimiter()
	mux := http.NewServeMux()
	mux.HandleFunc(accountsPath, accounts(db))
	mux.HandleFunc(sessionsPath, sessions(db, limiter))
	mux.HandleFunc(sessionsPath+"/", sessions(db, limiter))
	return turnstile.WithVerifier(mux, turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	})), db
}

func post(t *testing.T, mux http.Handler, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	return response
}

func TestAccountRoutesRejectMissingAndInvalidTurnstileTokensBeforeCreatingAccounts(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	mux := http.NewServeMux()
	mux.HandleFunc(accountsPath, accounts(db))
	calls := 0
	siteverify := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		_, _ = w.Write([]byte(`{"success":false}`))
	}))
	defer siteverify.Close()
	verifier := turnstile.NewWithClient("test-secret", siteverify.URL, siteverify.Client(), "rosera-beauty.com")
	handler := turnstile.WithVerifier(mux, verifier)

	for _, token := range []string{"", "invalid-test-token"} {
		body, err := json.Marshal(map[string]string{
			"email": "awa@example.test", "password": "motdepasse-long",
			"firstName": "Awa", "turnstileToken": token,
		})
		if err != nil {
			t.Fatal(err)
		}
		response := post(t, handler, accountsPath, string(body))
		if response.Code != http.StatusForbidden ||
			!strings.Contains(response.Body.String(), `"error":"Vérification anti-bot échouée"`) {
			t.Fatalf("token %q: status=%d body=%s", token, response.Code, response.Body.String())
		}
	}

	var count int
	if err := db.QueryRow(`SELECT count(*) FROM customers`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("rejected signups created %d customer records", count)
	}
	if calls != 1 {
		t.Fatalf("siteverify was called %d times; missing token should be rejected before the request", calls)
	}
}

func tokenOf(t *testing.T, response *httptest.ResponseRecorder) string {
	t.Helper()
	var payload struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode token: %v (%s)", err, response.Body.String())
	}
	if payload.Token == "" {
		t.Fatalf("no token in %s", response.Body.String())
	}
	return payload.Token
}

// L'espace client n'a de sens que si une cliente peut s'y identifier.
func TestSignupThenSignInOpensASession(t *testing.T) {
	mux, _ := accountsMux(t)

	signup := post(t, mux, accountsPath, `{"email":"Awa@Example.com","password":"motdepasse-long","firstName":"Awa","lastName":"Koné","phone":"0700000000"}`)
	if signup.Code != http.StatusCreated {
		t.Fatalf("signup status = %d, %s", signup.Code, signup.Body.String())
	}
	if strings.Contains(signup.Body.String(), "motdepasse-long") {
		t.Fatal("the password came back in the signup response")
	}
	// L'adresse est rangée en minuscules: sans cela « Awa@ » et « awa@ » feraient deux comptes.
	if !strings.Contains(signup.Body.String(), `"email":"awa@example.com"`) {
		t.Fatalf("email was not normalized: %s", signup.Body.String())
	}

	signin := post(t, mux, sessionsPath, `{"email":"awa@example.com","password":"motdepasse-long"}`)
	if signin.Code != http.StatusOK {
		t.Fatalf("sign-in status = %d, %s", signin.Code, signin.Body.String())
	}
	token := tokenOf(t, signin)

	current := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	current.Header.Set("Authorization", "Bearer "+token)
	currentResponse := httptest.NewRecorder()
	mux.ServeHTTP(currentResponse, current)
	if currentResponse.Code != http.StatusOK || !strings.Contains(currentResponse.Body.String(), `"firstName":"Awa"`) {
		t.Fatalf("current session = %d, %s", currentResponse.Code, currentResponse.Body.String())
	}
}

// Sans jeton valable, la session courante n'existe pas: c'est ce 401 que la
// boutique traduit en redirection vers la page de connexion.
func TestCurrentSessionRefusesWithoutAValidToken(t *testing.T) {
	mux, _ := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)

	for _, header := range []string{"", "Bearer ", "Bearer jeton-invente", "n-importe-quoi"} {
		request := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
		if header != "" {
			request.Header.Set("Authorization", header)
		}
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		if response.Code != http.StatusUnauthorized {
			t.Errorf("header %q gave status %d, want 401", header, response.Code)
		}
	}
}

// Un mot de passe faux et une adresse inconnue doivent se répondre à l'identique,
// sinon la réponse elle-même dit quelles adresses ont un compte.
func TestWrongPasswordAndUnknownEmailAnswerAlike(t *testing.T) {
	mux, _ := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)

	wrong := post(t, mux, sessionsPath, `{"email":"awa@example.com","password":"mauvais-mot-de-passe"}`)
	unknown := post(t, mux, sessionsPath, `{"email":"personne@example.com","password":"motdepasse-long"}`)

	if wrong.Code != http.StatusUnauthorized || unknown.Code != http.StatusUnauthorized {
		t.Fatalf("statuses = %d and %d, want 401 for both", wrong.Code, unknown.Code)
	}
	if wrong.Body.String() != unknown.Body.String() {
		t.Fatalf("answers differ:\n  wrong password: %s\n  unknown email : %s", wrong.Body.String(), unknown.Body.String())
	}
}

// Le mot de passe ne doit exister nulle part en clair dans la base.
func TestPasswordIsNeverStoredInClear(t *testing.T) {
	mux, db := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)

	var hash, salt string
	var iterations int
	if err := db.QueryRow(`SELECT password_hash,password_salt,password_iterations FROM customers WHERE email='awa@example.com'`).
		Scan(&hash, &salt, &iterations); err != nil {
		t.Fatal(err)
	}
	if hash == "" || hash == "motdepasse-long" || strings.Contains(hash, "motdepasse") {
		t.Fatalf("password_hash looks like the password: %q", hash)
	}
	if salt == "" {
		t.Fatal("no salt was stored: two identical passwords would share an imprint")
	}
	if iterations != pbkdf2Iterations {
		t.Fatalf("iterations = %d, want %d stored alongside the imprint", iterations, pbkdf2Iterations)
	}
}

// Deux comptes de même mot de passe ne doivent pas porter la même empreinte.
func TestTwoAccountsSharingAPasswordGetDifferentImprints(t *testing.T) {
	mux, db := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)
	post(t, mux, accountsPath, `{"email":"bintou@example.com","password":"motdepasse-long","firstName":"Bintou"}`)

	var first, second string
	if err := db.QueryRow(`SELECT password_hash FROM customers WHERE email='awa@example.com'`).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT password_hash FROM customers WHERE email='bintou@example.com'`).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatal("identical imprints: the salt is not doing its work")
	}
}

func TestSignupRefusesInvalidInput(t *testing.T) {
	mux, _ := accountsMux(t)
	cases := map[string]string{
		"adresse absente":    `{"email":"","password":"motdepasse-long","firstName":"Awa"}`,
		"adresse mal formée": `{"email":"awa-chez-example","password":"motdepasse-long","firstName":"Awa"}`,
		"mot de passe court": `{"email":"awa@example.com","password":"court","firstName":"Awa"}`,
		"prénom absent":      `{"email":"awa@example.com","password":"motdepasse-long","firstName":"  "}`,
		"champ inconnu":      `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa","admin":true}`,
	}
	for name, body := range cases {
		response := post(t, mux, accountsPath, body)
		if response.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400 (%s)", name, response.Code, response.Body.String())
		}
	}
}

// Une adresse déjà inscrite ne doit pas écraser le compte en place.
func TestSignupRefusesAnAlreadyRegisteredAddress(t *testing.T) {
	mux, _ := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)

	again := post(t, mux, accountsPath, `{"email":"AWA@example.com","password":"un-autre-mot-de-passe","firstName":"Fausse"}`)
	if again.Code != http.StatusConflict {
		t.Fatalf("second signup status = %d, want 409 (%s)", again.Code, again.Body.String())
	}
	// L'ancien mot de passe doit encore ouvrir la session.
	signin := post(t, mux, sessionsPath, `{"email":"awa@example.com","password":"motdepasse-long"}`)
	if signin.Code != http.StatusOK {
		t.Fatalf("the original password stopped working: %d %s", signin.Code, signin.Body.String())
	}
}

// Une cliente ayant commandé en invitée retrouve sa fiche, et donc ses commandes.
func TestSignupAttachesToAnExistingGuestRecord(t *testing.T) {
	mux, db := accountsMux(t)
	if _, err := db.Exec(`INSERT INTO customers(id,email,first_name,last_name,phone,payload_json,created_at)
		VALUES('cus-invitee','awa@example.com','Awa','Koné','0700000000','{}','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	signup := post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa","lastName":"Koné"}`)
	if signup.Code != http.StatusCreated {
		t.Fatalf("signup status = %d, %s", signup.Code, signup.Body.String())
	}
	if !strings.Contains(signup.Body.String(), `"id":"cus-invitee"`) {
		t.Fatalf("a second record was created instead of attaching: %s", signup.Body.String())
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM customers WHERE email='awa@example.com'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("%d records for one address", count)
	}
}

// Se déconnecter doit vraiment fermer la session, pas seulement oublier le jeton
// dans le navigateur.
func TestSignOutClosesTheSessionOnTheServer(t *testing.T) {
	mux, _ := accountsMux(t)
	signup := post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)
	token := tokenOf(t, signup)

	out := httptest.NewRequest(http.MethodDelete, sessionsPath+"/current", nil)
	out.Header.Set("Authorization", "Bearer "+token)
	outResponse := httptest.NewRecorder()
	mux.ServeHTTP(outResponse, out)
	if outResponse.Code != http.StatusNoContent {
		t.Fatalf("sign-out status = %d", outResponse.Code)
	}

	after := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	after.Header.Set("Authorization", "Bearer "+token)
	afterResponse := httptest.NewRecorder()
	mux.ServeHTTP(afterResponse, after)
	if afterResponse.Code != http.StatusUnauthorized {
		t.Fatalf("the token still works after sign-out: %d", afterResponse.Code)
	}
}

// Une session expirée ne vaut plus rien, même si le navigateur garde le jeton.
func TestExpiredSessionIsRefused(t *testing.T) {
	mux, db := accountsMux(t)
	signup := post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)
	token := tokenOf(t, signup)

	if _, err := db.Exec(`UPDATE customer_sessions SET expires_at='2020-01-01T00:00:00Z'`); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("expired session status = %d, want 401", response.Code)
	}
}

// Le fichier client ne doit pas se moissonner à coups de tentatives.
func TestRepeatedFailuresAreThrottled(t *testing.T) {
	mux, _ := accountsMux(t)
	post(t, mux, accountsPath, `{"email":"awa@example.com","password":"motdepasse-long","firstName":"Awa"}`)

	var last int
	for i := 0; i < maxLoginFailures+1; i++ {
		last = post(t, mux, sessionsPath, `{"email":"awa@example.com","password":"mauvais"}`).Code
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("status after %d failures = %d, want 429", maxLoginFailures+1, last)
	}
}

// L'e-mail de bienvenue est écrit dans la même transaction que le compte :
// il ne part pas pour une inscription qui aurait échoué, et il ne se perd
// pas si le service d'envoi est arrêté au même instant.
func TestSignupQueuesTheWelcomeEmail(t *testing.T) {
	mux, db := accountsMux(t)

	reponse := post(t, mux, accountsPath, `{"email":"awa@exemple.test","password":"motdepasse-long","firstName":"Awa"}`)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("inscription = %d: %s", reponse.Code, reponse.Body.String())
	}

	var destinataire, objet, statut, html string
	var transactionnel int
	err := db.QueryRow(`SELECT recipient, subject, status, html, transactional FROM email_outbox`).
		Scan(&destinataire, &objet, &statut, &html, &transactionnel)
	if err != nil {
		t.Fatalf("aucun e-mail en file: %v", err)
	}
	if destinataire != "awa@exemple.test" || statut != "en-attente" {
		t.Fatalf("destinataire=%s statut=%s", destinataire, statut)
	}
	if transactionnel != 1 {
		t.Fatal("l'e-mail de bienvenue doit être transactionnel")
	}
	if !strings.Contains(html, "Awa") || !strings.Contains(html, "Bienvenue") {
		t.Fatalf("le message rendu ne porte pas le prénom ni l'accueil")
	}

	// Une seconde inscription à la même adresse est refusée : il ne doit pas
	// y avoir de second message non plus.
	_ = post(t, mux, accountsPath, `{"email":"awa@exemple.test","password":"motdepasse-long","firstName":"Awa"}`)
	var compte int
	if err := db.QueryRow(`SELECT COUNT(*) FROM email_outbox`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Fatalf("%d messages en file, want 1", compte)
	}
}
