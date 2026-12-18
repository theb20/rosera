package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const cleCourrierTest = "cle-de-test-pour-chiffrer-les-e-mails-32"
const prefixeCourrierChiffre = "rosera-encrypted:v1:"

func bancReset(t *testing.T) (*database.DB, http.Handler) {
	t.Helper()
	ancien := courrier
	courrier = mailer.Nouveau(nil, mailer.Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.test",
	}, mailer.Journal{}, []byte(cleCourrierTest))
	t.Cleanup(func() { courrier = ancien })
	return bancAdmin(t)
}

func decrypterCourrierTest(t *testing.T, texte string) string {
	t.Helper()
	if !strings.HasPrefix(texte, prefixeCourrierChiffre) {
		t.Fatal("le contenu de la file n'est pas chiffré")
	}
	matiere := append([]byte("rosera-email-encryption-v1:"), []byte(cleCourrierTest)...)
	cle := sha256.Sum256(matiere)
	bloc, err := aes.NewCipher(cle[:])
	if err != nil {
		t.Fatal(err)
	}
	aead, err := cipher.NewGCM(bloc)
	if err != nil {
		t.Fatal(err)
	}
	contenu, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(texte, prefixeCourrierChiffre))
	if err != nil {
		t.Fatal(err)
	}
	if len(contenu) < aead.NonceSize() {
		t.Fatal("le message chiffré est tronqué")
	}
	dechiffre, err := aead.Open(nil, contenu[:aead.NonceSize()], contenu[aead.NonceSize():], []byte(prefixeCourrierChiffre))
	if err != nil {
		t.Fatal(err)
	}
	return string(dechiffre)
}

func demander(t *testing.T, mux http.Handler, corps string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, resetPath, strings.NewReader(corps))
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

func appliquer(t *testing.T, mux http.Handler, corps string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, resetPath+"/nouveau", strings.NewReader(corps))
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// jetonDuMessage extrait le jeton du dernier lien envoyé.
//
// Par rowid et non par date: deux demandes de la même seconde portent le
// même horodatage, et l'ordre serait indéterminé.
func jetonDuMessage(t *testing.T, db *database.DB) string {
	t.Helper()
	var corps string
	if err := db.QueryRow(
		`SELECT text FROM email_outbox WHERE template='mot-de-passe-oublie' ORDER BY rowid DESC LIMIT 1`).
		Scan(&corps); err != nil {
		t.Fatalf("aucun lien de réinitialisation en file: %v", err)
	}
	corps = decrypterCourrierTest(t, corps)
	marque := "#jeton="
	i := strings.Index(corps, marque)
	if i < 0 {
		t.Fatalf("le message ne porte pas de jeton: %s", corps)
	}
	reste := corps[i+len(marque):]
	if j := strings.IndexAny(reste, "\n \t"); j >= 0 {
		reste = reste[:j]
	}
	return strings.TrimSpace(reste)
}

// La réponse ne doit jamais dire si l'adresse est connue: sinon le
// formulaire devient un annuaire de la clientèle.
func TestTheResetRequestNeverRevealsWhoIsACustomer(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "connue@rosera.test")

	connue := demander(t, mux, `{"email":"connue@rosera.test"}`)
	inconnue := demander(t, mux, `{"email":"jamais-vue@rosera.test"}`)
	vide := demander(t, mux, `{"email":""}`)

	for nom, r := range map[string]*httptest.ResponseRecorder{
		"connue": connue, "inconnue": inconnue, "vide": vide,
	} {
		if r.Code != http.StatusAccepted {
			t.Errorf("%s: code %d, attendu 202", nom, r.Code)
		}
	}
	if connue.Body.String() != inconnue.Body.String() || connue.Body.String() != vide.Body.String() {
		t.Errorf("les réponses diffèrent:\nconnue=%s\ninconnue=%s\nvide=%s",
			connue.Body.String(), inconnue.Body.String(), vide.Body.String())
	}

	// Et un seul message est parti: celui de l'adresse qui existe.
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='mot-de-passe-oublie'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Errorf("%d message(s) de réinitialisation, attendu 1", compte)
	}
}

func TestResetRequestWithoutEncryptionKeyStaysNeutralAndLeavesNoToken(t *testing.T) {
	db, mux := bancReset(t)
	courrier = mailer.Nouveau(nil, mailer.Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.test",
	}, mailer.Journal{}, nil)
	cliente(t, mux, "awa@rosera.test")

	connue := demander(t, mux, `{"email":"awa@rosera.test"}`)
	inconnue := demander(t, mux, `{"email":"inconnue@rosera.test"}`)
	if connue.Code != http.StatusAccepted || connue.Body.String() != inconnue.Body.String() {
		t.Fatalf("les réponses devraient rester neutres: connue=%d %s inconnue=%d %s",
			connue.Code, connue.Body.String(), inconnue.Code, inconnue.Body.String())
	}
	var jetons, courriels int
	if err := db.QueryRow(`SELECT count(*) FROM password_resets`).Scan(&jetons); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='mot-de-passe-oublie'`).Scan(&courriels); err != nil {
		t.Fatal(err)
	}
	if jetons != 0 || courriels != 0 {
		t.Fatalf("jetons=%d courriels=%d sans clé de chiffrement", jetons, courriels)
	}
}

// Le jeton ne doit jamais être rangé en clair: une fuite de la base ne doit
// pas livrer de quoi prendre la main sur des comptes.
func TestTheResetTokenIsNeverStoredInTheClear(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "awa@rosera.test")
	demander(t, mux, `{"email":"awa@rosera.test"}`)
	jeton := jetonDuMessage(t, db)

	var html, texte string
	if err := db.QueryRow(
		`SELECT html,text FROM email_outbox WHERE template='mot-de-passe-oublie'`).
		Scan(&html, &texte); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, jeton) || strings.Contains(texte, jeton) {
		t.Fatal("le jeton est lisible dans le courriel en attente")
	}

	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM password_resets WHERE token_hash=?`, jeton).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 0 {
		t.Fatal("le jeton est rangé tel quel dans la base")
	}
	if err := db.QueryRow(`SELECT count(*) FROM password_resets WHERE token_hash=?`,
		hashSessionToken(jeton)).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Fatal("l'empreinte du jeton n'est pas enregistrée")
	}
}

// Le parcours complet: le lien change le mot de passe, ferme les sessions,
// et l'ancien mot de passe ne vaut plus rien.
func TestTheResetLinkChangesThePasswordAndClosesEverySession(t *testing.T) {
	db, mux := bancReset(t)
	id, _ := cliente(t, mux, "awa@rosera.test")

	var sessionsAvant int
	if err := db.QueryRow(`SELECT count(*) FROM customer_sessions WHERE customer_id=?`, id).Scan(&sessionsAvant); err != nil {
		t.Fatal(err)
	}
	if sessionsAvant == 0 {
		t.Fatal("le banc n'a pas ouvert de session: le test ne prouverait rien")
	}

	demander(t, mux, `{"email":"awa@rosera.test"}`)
	jeton := jetonDuMessage(t, db)

	reponse := appliquer(t, mux, `{"token":"`+jeton+`","password":"un-mot-de-passe-neuf"}`)
	if reponse.Code != http.StatusOK {
		t.Fatalf("application: %d %s", reponse.Code, reponse.Body.String())
	}

	var sessionsApres int
	if err := db.QueryRow(`SELECT count(*) FROM customer_sessions WHERE customer_id=?`, id).Scan(&sessionsApres); err != nil {
		t.Fatal(err)
	}
	if sessionsApres != 0 {
		t.Errorf("%d session(s) survivent à la réinitialisation", sessionsApres)
	}

	// L'ancien mot de passe est mort, le nouveau fonctionne.
	if code := tenterConnexion(t, mux, "awa@rosera.test", "motdepasse-long"); code == http.StatusOK {
		t.Error("l'ancien mot de passe fonctionne encore")
	}
	if code := tenterConnexion(t, mux, "awa@rosera.test", "un-mot-de-passe-neuf"); code != http.StatusOK {
		t.Errorf("le nouveau mot de passe ne fonctionne pas: %d", code)
	}

	// Et la cliente est prévenue du changement.
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='mot-de-passe-modifie'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Errorf("%d avis de changement, attendu 1", compte)
	}
}

// Un lien ne sert qu'une fois, et les autres liens en cours tombent avec.
func TestAResetLinkWorksOnlyOnceAndKillsTheOthers(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "awa@rosera.test")

	demander(t, mux, `{"email":"awa@rosera.test"}`)
	premier := jetonDuMessage(t, db)
	demander(t, mux, `{"email":"awa@rosera.test"}`)
	second := jetonDuMessage(t, db)
	if premier == second {
		t.Fatal("deux demandes ont produit le même jeton")
	}

	if r := appliquer(t, mux, `{"token":"`+second+`","password":"un-mot-de-passe-neuf"}`); r.Code != http.StatusOK {
		t.Fatalf("application: %d %s", r.Code, r.Body.String())
	}
	// Rejouer le même lien.
	if r := appliquer(t, mux, `{"token":"`+second+`","password":"encore-un-autre-mdp"}`); r.Code != http.StatusConflict {
		t.Errorf("second usage = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
	// Et le lien précédent, resté dans la boîte, ne vaut plus rien.
	if r := appliquer(t, mux, `{"token":"`+premier+`","password":"encore-un-autre-mdp"}`); r.Code != http.StatusConflict {
		t.Errorf("ancien lien = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
}

// Un lien périmé se distingue d'un lien inconnu: celui dont le lien a vieilli
// n'a pas le même problème que celui qui en invente un.
func TestAnExpiredLinkIsNotTheSameAsAnUnknownOne(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "awa@rosera.test")
	demander(t, mux, `{"email":"awa@rosera.test"}`)
	jeton := jetonDuMessage(t, db)

	if _, err := db.Exec(`UPDATE password_resets SET expires_at=?`,
		time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	if r := appliquer(t, mux, `{"token":"`+jeton+`","password":"un-mot-de-passe-neuf"}`); r.Code != http.StatusGone {
		t.Errorf("lien périmé = %d, attendu 410 (%s)", r.Code, r.Body.String())
	}
	if r := appliquer(t, mux, `{"token":"inventé","password":"un-mot-de-passe-neuf"}`); r.Code != http.StatusNotFound {
		t.Errorf("lien inconnu = %d, attendu 404 (%s)", r.Code, r.Body.String())
	}
}

// On ne doit pas pouvoir inonder la boîte de quelqu'un, ni apprendre qu'on
// y est parvenu.
func TestResetRequestsAreBounded(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "awa@rosera.test")
	for i := 0; i < demandesResetMax+3; i++ {
		if r := demander(t, mux, `{"email":"awa@rosera.test"}`); r.Code != http.StatusAccepted {
			t.Fatalf("demande %d: %d", i, r.Code)
		}
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM password_resets`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != demandesResetMax {
		t.Errorf("%d jetons créés, attendu %d", compte, demandesResetMax)
	}
}

// Un mot de passe trop court est refusé ici comme à l'inscription.
func TestTheResetRefusesAWeakPassword(t *testing.T) {
	db, mux := bancReset(t)
	cliente(t, mux, "awa@rosera.test")
	demander(t, mux, `{"email":"awa@rosera.test"}`)
	jeton := jetonDuMessage(t, db)
	if r := appliquer(t, mux, `{"token":"`+jeton+`","password":"court"}`); r.Code != http.StatusBadRequest {
		t.Errorf("mot de passe court = %d, attendu 400 (%s)", r.Code, r.Body.String())
	}
	tropLong := strings.Repeat("x", passwordMax+1)
	if r := appliquer(t, mux, `{"token":"`+jeton+`","password":"`+tropLong+`"}`); r.Code != http.StatusBadRequest {
		t.Errorf("mot de passe trop long = %d, attendu 400 (%s)", r.Code, r.Body.String())
	}
}

// Un compte bloqué ne se réinitialise pas — et la réponse ne le dit pas.
func TestABlockedAccountCannotBeReset(t *testing.T) {
	db, mux := bancReset(t)
	id, _ := cliente(t, mux, "awa@rosera.test")
	if r := appel(t, mux, http.MethodPost, "/v1/customers/"+id+"/statut",
		`{"statut":"bloque","raison":"essai"}`); r.Code != http.StatusOK {
		t.Fatalf("blocage: %d %s", r.Code, r.Body.String())
	}
	if r := demander(t, mux, `{"email":"awa@rosera.test"}`); r.Code != http.StatusAccepted {
		t.Fatalf("demande sur compte bloqué = %d, attendu 202", r.Code)
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM password_resets`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 0 {
		t.Error("un jeton a été créé pour un compte bloqué")
	}
}

// tenterConnexion essaie une connexion et rend le code obtenu.
func tenterConnexion(t *testing.T, mux http.Handler, email, motDePasse string) int {
	t.Helper()
	corps, err := json.Marshal(map[string]string{"email": email, "password": motDePasse})
	if err != nil {
		t.Fatal(err)
	}
	requete := httptest.NewRequest(http.MethodPost, sessionsPath, strings.NewReader(string(corps)))
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse.Code
}

// Un blocage doit être annoncé, avec son motif: découvrir à la connexion
// qu'on n'entre plus, sans savoir pourquoi, est la pire des situations.
func TestBlockingAnAccountTellsTheCustomerWhy(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@rosera.test")

	motif := "Impayés répétés sur trois commandes."
	if r := appel(t, mux, http.MethodPost, "/v1/customers/"+id+"/statut",
		`{"statut":"bloque","raison":"`+motif+`"}`); r.Code != http.StatusOK {
		t.Fatalf("blocage: %d %s", r.Code, r.Body.String())
	}
	var corps string
	if err := db.QueryRow(`SELECT text FROM email_outbox WHERE template='compte-bloque'`).Scan(&corps); err != nil {
		t.Fatalf("aucun avis de suspension: %v", err)
	}
	if !strings.Contains(corps, motif) {
		t.Errorf("le motif n'atteint pas la cliente: %s", corps)
	}

	// La réouverture est annoncée elle aussi.
	if r := appel(t, mux, http.MethodPost, "/v1/customers/"+id+"/statut",
		`{"statut":"actif","raison":""}`); r.Code != http.StatusOK {
		t.Fatalf("déblocage: %d %s", r.Code, r.Body.String())
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='compte-reactive'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 1 {
		t.Errorf("%d avis de réouverture, attendu 1", compte)
	}
}

// Le changement d'adresse se signale à l'ancienne, pas à la nouvelle:
// la nouvelle est entre les mains de qui a fait le changement.
func TestChangingTheEmailWarnsTheOldAddress(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "ancienne@rosera.test")

	if r := appel(t, mux, http.MethodPut, "/v1/customers/"+id,
		`{"email":"nouvelle@rosera.test"}`); r.Code != http.StatusOK {
		t.Fatalf("changement d'adresse: %d %s", r.Code, r.Body.String())
	}
	var destinataire, corps string
	if err := db.QueryRow(`SELECT recipient,text FROM email_outbox WHERE template='email-modifie'`).
		Scan(&destinataire, &corps); err != nil {
		t.Fatalf("aucun avis de changement d'adresse: %v", err)
	}
	if destinataire != "ancienne@rosera.test" {
		t.Errorf("l'avis est parti à %q, il devait partir à l'ancienne adresse", destinataire)
	}
	if !strings.Contains(corps, "nouvelle@rosera.test") {
		t.Error("l'avis ne dit pas quelle est la nouvelle adresse")
	}
}

// Modifier autre chose que l'adresse n'envoie rien: on n'écrit pas à
// quelqu'un parce qu'on a corrigé son numéro de téléphone.
func TestOtherEditsSendNothing(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@rosera.test")
	if r := appel(t, mux, http.MethodPut, "/v1/customers/"+id, `{"phone":"0700000001"}`); r.Code != http.StatusOK {
		t.Fatalf("modification: %d %s", r.Code, r.Body.String())
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='email-modifie'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 0 {
		t.Errorf("%d message(s) pour une simple correction de téléphone", compte)
	}
}
