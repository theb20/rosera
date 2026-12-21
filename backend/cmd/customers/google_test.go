package main

import (
	"context"
	"crypto"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const projetDeTest = "rosera-de-test"

// trousseau fabrique une autorité de test et le cache de certificats qui va
// avec, pour signer des jetons comme le ferait Google.
func trousseau(t *testing.T) (*rsa.PrivateKey, *certCache, string) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return trousseauAvec(t, key, "kid-de-test")
}

// trousseauAvec publie une clé déjà fabriquée: générer une clé RSA coûte,
// et les cas de refus réutilisent la même.
func trousseauAvec(t *testing.T, key *rsa.PrivateKey, kid string) (*rsa.PrivateKey, *certCache, string) {
	t.Helper()
	modele := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
	}
	der, err := x509.CreateCertificate(rand.Reader, modele, modele, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})

	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{kid: string(pemBytes)})
	}))
	t.Cleanup(serveur.Close)

	certificats, _, err := fetchGoogleCertsFrom(context.Background(), serveur.URL)
	if err != nil {
		t.Fatal(err)
	}
	// Le cache vise le serveur de test: un rechargement, provoqué par exemple
	// par un kid inconnu, reste local au lieu d'aller chercher les vrais
	// certificats de Google — et d'écraser ceux-ci au passage.
	cache := newCertCache(serveur.URL)
	cache.certs = certificats
	cache.expires = time.Now().Add(time.Hour)
	return key, cache, kid
}

type revendications map[string]any

func jeton(t *testing.T, key *rsa.PrivateKey, kid, alg string, claims revendications) string {
	t.Helper()
	enc := func(v any) string {
		raw, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	entete := enc(map[string]string{"alg": alg, "kid": kid, "typ": "JWT"})
	charge := enc(claims)
	somme := sha256.Sum256([]byte(entete + "." + charge))
	signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, somme[:])
	if err != nil {
		t.Fatal(err)
	}
	return entete + "." + charge + "." + base64.RawURLEncoding.EncodeToString(signature)
}

func claimsValides() revendications {
	now := time.Now()
	return revendications{
		"iss":            "https://securetoken.google.com/" + projetDeTest,
		"aud":            projetDeTest,
		"sub":            "uid-awa",
		"exp":            now.Add(time.Hour).Unix(),
		"iat":            now.Add(-time.Minute).Unix(),
		"auth_time":      now.Add(-time.Minute).Unix(),
		"email":          "Awa@Example.test",
		"email_verified": true,
		"name":           "Awa Koné",
		"firebase":       map[string]string{"sign_in_provider": "google.com"},
	}
}

func TestValidTokenIsAccepted(t *testing.T) {
	key, cache, kid := trousseau(t)
	personne, err := verifierJeton(context.Background(), cache, projetDeTest, jeton(t, key, kid, "RS256", claimsValides()))
	if err != nil {
		t.Fatalf("a valid token was refused: %v", err)
	}
	if personne.Email != "awa@example.test" {
		t.Errorf("email = %q, want it lowercased", personne.Email)
	}
	if !personne.EmailVerified || personne.Subject != "uid-awa" || personne.Name != "Awa Koné" || personne.Provider != "google.com" {
		t.Errorf("identity read wrong: %+v", personne)
	}
}

// Chacun de ces jetons doit être refusé. Si l'un passait, n'importe qui
// pourrait se faire passer pour une cliente.
func TestForgedTokensAreRefused(t *testing.T) {
	key, _, kid := trousseau(t)
	autreCle, _, _ := trousseau(t)
	now := time.Now()

	modifier := func(changements revendications) revendications {
		c := claimsValides()
		for k, v := range changements {
			c[k] = v
		}
		return c
	}

	cas := map[string]string{
		"signé par une autre clé":   jeton(t, autreCle, kid, "RS256", claimsValides()),
		"destiné à un autre projet": jeton(t, key, kid, "RS256", modifier(revendications{"aud": "un-autre-projet"})),
		"émetteur inattendu":        jeton(t, key, kid, "RS256", modifier(revendications{"iss": "https://exemple.test/"})),
		"expiré":                    jeton(t, key, kid, "RS256", modifier(revendications{"exp": now.Add(-time.Hour).Unix()})),
		"émis dans le futur":        jeton(t, key, kid, "RS256", modifier(revendications{"iat": now.Add(time.Hour).Unix()})),
		"sans sujet":                jeton(t, key, kid, "RS256", modifier(revendications{"sub": ""})),
		"clé de signature inconnue": jeton(t, key, "kid-inconnu", "RS256", claimsValides()),
		"tronqué":                   "pas-un-jeton",
	}
	for nom, brut := range cas {
		// Trousseau neuf à chaque tour: un cas qui provoque un rechargement
		// (kid inconnu) ne doit pas abîmer le cache des cas suivants, qui
		// seraient alors refusés pour la mauvaise raison — et le test
		// passerait même si la règle visée avait disparu.
		_, frais, _ := trousseauAvec(t, key, kid)
		if _, err := verifierJeton(context.Background(), frais, projetDeTest, brut); err == nil {
			t.Errorf("%s : accepté alors qu'il devait être refusé", nom)
		}
	}
}

// Les deux failles classiques de vérification de jeton.
//
// « alg: none » : un en-tête qui annonce l'absence de signature.
//
// La substitution HS256 : la clé publique RSA est, par définition, publique.
// Un attaquant s'en sert comme secret HMAC et signe lui-même le jeton. Toute
// vérification qui choisit son algorithme d'après l'en-tête tombe — elle
// validerait avec la clé que l'attaquant connaît. Ici l'algorithme n'est pas
// négocié : la signature est toujours vérifiée en RSA, et l'en-tête est en
// plus contrôlé. Ce test fige les deux.
func TestNoneAlgorithmIsRefused(t *testing.T) {
	key, cache, kid := trousseau(t)
	enc := func(v any) string {
		raw, _ := json.Marshal(v)
		return base64.RawURLEncoding.EncodeToString(raw)
	}

	for _, alg := range []string{"none", "None", "NONE"} {
		brut := enc(map[string]string{"alg": alg, "kid": kid}) + "." + enc(claimsValides()) + "."
		if _, err := verifierJeton(context.Background(), cache, projetDeTest, brut); err == nil {
			t.Errorf("alg=%q : accepté alors qu'il devait être refusé", alg)
		}
	}

	// Substitution HS256, signée avec la clé publique prise comme secret.
	publique, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range [][]byte{
		publique,
		pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: publique}),
	} {
		entete := enc(map[string]string{"alg": "HS256", "kid": kid})
		charge := enc(claimsValides())
		mac := hmac.New(sha256.New, secret)
		mac.Write([]byte(entete + "." + charge))
		brut := entete + "." + charge + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
		if _, err := verifierJeton(context.Background(), cache, projetDeTest, brut); err == nil {
			t.Error("substitution HS256 acceptée : la clé publique a servi de secret")
		}
	}
}

// Sans projet configuré, mieux vaut refuser que vérifier à moitié.
func TestNoProjectConfiguredRefuses(t *testing.T) {
	key, cache, kid := trousseau(t)
	if _, err := verifierJeton(context.Background(), cache, "", jeton(t, key, kid, "RS256", claimsValides())); err == nil {
		t.Fatal("accepté sans identifiant de projet")
	}
}

func TestSplitName(t *testing.T) {
	cas := []struct{ complet, prenom, nom string }{
		{"Awa Koné", "Awa", "Koné"},
		{"Awa", "Awa", ""},
		{"  ", "", ""},
		{"Marie Claire Diabaté", "Marie", "Claire Diabaté"},
	}
	for _, c := range cas {
		prenom, nom := couperNom(c.complet)
		if prenom != c.prenom || nom != c.nom {
			t.Errorf("couperNom(%q) = %q, %q ; want %q, %q", c.complet, prenom, nom, c.prenom, c.nom)
		}
	}
}

func TestCacheMaxAge(t *testing.T) {
	if got := cacheMaxAge("public, max-age=19166, must-revalidate"); got != 19166*time.Second {
		t.Errorf("cacheMaxAge = %v", got)
	}
	if got := cacheMaxAge("no-cache"); got != 0 {
		t.Errorf("cacheMaxAge without max-age = %v, want 0", got)
	}
}

func TestGoogleSignInRefusesUnverifiedEmail(t *testing.T) {
	// L'adresse non vérifiée est la porte d'entrée vers la fiche d'autrui :
	// la route doit la refuser avant toute écriture.
	mux, _ := accountsMux(t)
	response := post(t, mux, sessionsPath+"/google", `{"idToken":"jeton-invente"}`)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401 (%s)", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "jeton-invente") {
		t.Error("the token came back in the answer")
	}
}

func utiliserJetonFirebaseDeTest(t *testing.T) (*rsa.PrivateKey, string) {
	t.Helper()
	key, cache, kid := trousseau(t)
	precedent := googleCerts
	googleCerts = cache
	t.Cleanup(func() { googleCerts = precedent })
	t.Setenv("FIREBASE_PROJECT_ID", projetDeTest)
	return key, kid
}

func jetonFacebookNonVerifie(t *testing.T, key *rsa.PrivateKey, kid, subject, email string) string {
	t.Helper()
	claims := claimsValides()
	claims["sub"] = subject
	claims["email"] = email
	claims["email_verified"] = false
	claims["firebase"] = map[string]string{"sign_in_provider": "facebook.com"}
	return jeton(t, key, kid, "RS256", claims)
}

func TestFacebookSignInAcceptsUnverifiedEmailAndPersistsProviderIdentity(t *testing.T) {
	key, kid := utiliserJetonFirebaseDeTest(t)
	mux, db := accountsMux(t)
	token := jetonFacebookNonVerifie(t, key, kid, "facebook-uid-1", "awa@example.test")
	body := `{"idToken":"` + token + `"}`

	first := post(t, mux, sessionsPath+"/facebook", body)
	if first.Code != http.StatusOK {
		t.Fatalf("first Facebook sign-in status = %d, %s", first.Code, first.Body.String())
	}
	tokenOf(t, first)

	second := post(t, mux, sessionsPath+"/facebook", body)
	if second.Code != http.StatusOK {
		t.Fatalf("repeated Facebook sign-in status = %d, %s", second.Code, second.Body.String())
	}

	var customers, identities int
	if err := db.QueryRow(`SELECT count(*) FROM customers`).Scan(&customers); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM customer_auth_identities WHERE provider='facebook' AND subject='facebook-uid-1'`).Scan(&identities); err != nil {
		t.Fatal(err)
	}
	if customers != 1 || identities != 1 {
		t.Fatalf("customers=%d, Facebook identities=%d; want 1 each", customers, identities)
	}
}

func TestFacebookUnverifiedEmailCannotClaimExistingAccount(t *testing.T) {
	key, kid := utiliserJetonFirebaseDeTest(t)
	mux, db := accountsMux(t)

	signup := post(t, mux, accountsPath,
		`{"email":"awa@example.test","password":"motdepasse-long","firstName":"Awa"}`)
	if signup.Code != http.StatusCreated {
		t.Fatalf("password signup status = %d, %s", signup.Code, signup.Body.String())
	}
	token := jetonFacebookNonVerifie(t, key, kid, "facebook-uid-collision", "awa@example.test")
	response := post(t, mux, sessionsPath+"/facebook", `{"idToken":"`+token+`"}`)
	if response.Code != http.StatusConflict {
		t.Fatalf("Facebook collision status = %d, want 409 (%s)", response.Code, response.Body.String())
	}

	var identities int
	if err := db.QueryRow(`SELECT count(*) FROM customer_auth_identities`).Scan(&identities); err != nil {
		t.Fatal(err)
	}
	if identities != 0 {
		t.Fatalf("collision unexpectedly linked %d provider identities", identities)
	}
}

func TestFacebookUnverifiedEmailCannotClaimGuestOrderRecord(t *testing.T) {
	key, kid := utiliserJetonFirebaseDeTest(t)
	mux, db := accountsMux(t)
	if _, err := db.Exec(`INSERT INTO customers
		(id,email,first_name,last_name,phone,payload_json,created_at)
		VALUES('guest-customer','awa@example.test','Awa','Koné','0700000000','{}','2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}

	token := jetonFacebookNonVerifie(t, key, kid, "facebook-uid-guest", "awa@example.test")
	response := post(t, mux, sessionsPath+"/facebook", `{"idToken":"`+token+`"}`)
	if response.Code != http.StatusConflict {
		t.Fatalf("guest record collision status = %d, want 409 (%s)", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), "Facebook has not verified it") {
		t.Fatalf("response does not explain the unverified address: %s", response.Body.String())
	}

	var identities int
	if err := db.QueryRow(`SELECT count(*) FROM customer_auth_identities`).Scan(&identities); err != nil {
		t.Fatal(err)
	}
	if identities != 0 {
		t.Fatalf("guest record was unexpectedly linked to %d provider identities", identities)
	}
}
