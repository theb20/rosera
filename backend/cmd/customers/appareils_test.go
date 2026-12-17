package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const (
	agentTelephone = "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
	agentPortable  = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
)

// seConnecter ouvre une session depuis un appareil donné.
func seConnecter(t *testing.T, mux http.Handler, email, motDePasse, agent, adresse string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, sessionsPath,
		strings.NewReader(`{"email":"`+email+`","password":"`+motDePasse+`"}`))
	requete.Header.Set("Content-Type", "application/json")
	requete.Header.Set("User-Agent", agent)
	requete.RemoteAddr = adresse
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// L'alerte ne part que pour un appareil réellement nouveau, jamais pour le
// premier: prévenir quelqu'un de sa propre arrivée use l'attention qu'on
// voudra avoir le jour où l'alerte comptera.
func TestOnlyAnUnknownDeviceRaisesASignInAlert(t *testing.T) {
	db, mux := bancAdmin(t)
	cliente(t, mux, "awa@rosera.test")

	compter := func() int {
		t.Helper()
		var n int
		if err := db.QueryRow(
			`SELECT count(*) FROM email_outbox WHERE template='connexion-nouvel-appareil'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// Le banc a déjà ouvert une session à l'inscription: c'est le premier
	// appareil. Une connexion depuis le même n'alerte pas.
	if r := seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentTelephone, "41.207.1.9:51000"); r.Code != http.StatusOK {
		t.Fatalf("connexion: %d %s", r.Code, r.Body.String())
	}
	premier := compter()

	// Même appareil, autre adresse du même réseau: toujours pas d'alerte.
	// Sans cela, chaque bascule entre Wi-Fi et données mobiles en
	// déclencherait une.
	if r := seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentTelephone, "41.207.88.4:52000"); r.Code != http.StatusOK {
		t.Fatalf("connexion: %d %s", r.Code, r.Body.String())
	}
	if compter() != premier {
		t.Error("un changement d'adresse dans le même réseau a déclenché une alerte")
	}

	// Un autre navigateur, lui, est un appareil inconnu.
	if r := seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentPortable, "41.207.1.9:53000"); r.Code != http.StatusOK {
		t.Fatalf("connexion: %d %s", r.Code, r.Body.String())
	}
	if compter() != premier+1 {
		t.Fatalf("aucune alerte pour un appareil inconnu (%d → %d)", premier, compter())
	}

	// Et une seconde connexion depuis ce même nouvel appareil n'alerte plus.
	if r := seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentPortable, "41.207.1.9:54000"); r.Code != http.StatusOK {
		t.Fatalf("connexion: %d %s", r.Code, r.Body.String())
	}
	if compter() != premier+1 {
		t.Error("un appareil déjà vu a déclenché une seconde alerte")
	}
}

// Le message doit nommer l'appareil et dire quoi faire, sans livrer
// d'adresse réseau: elle n'apprend rien à la cliente et renseigne qui lit
// sa boîte par-dessus son épaule.
func TestTheSignInAlertNamesTheDeviceAndNothingElse(t *testing.T) {
	db, mux := bancAdmin(t)
	cliente(t, mux, "awa@rosera.test")
	seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentTelephone, "41.207.1.9:51000")
	seConnecter(t, mux, "awa@rosera.test", "motdepasse-long", agentPortable, "102.64.3.7:52000")

	var corps, html string
	if err := db.QueryRow(
		`SELECT text,html FROM email_outbox WHERE template='connexion-nouvel-appareil' ORDER BY rowid DESC LIMIT 1`).
		Scan(&corps, &html); err != nil {
		t.Fatalf("aucun avis de connexion: %v", err)
	}
	if !strings.Contains(corps, "Safari sur Mac") {
		t.Errorf("l'appareil n'est pas nommé: %s", corps)
	}
	if !strings.Contains(corps, "changez votre mot de passe") {
		t.Error("l'avis ne dit pas quoi faire si ce n'est pas la cliente")
	}
	for _, interdit := range []string{"102.64", "41.207", "AppleWebKit", "605.1"} {
		for version, contenu := range map[string]string{"texte": corps, "HTML": html} {
			if strings.Contains(contenu, interdit) {
				t.Errorf("la version %s livre %q", version, interdit)
			}
		}
	}
}

// L'empreinte est salée par compte: une même machine ne doit pas être
// reconnaissable d'une cliente à l'autre.
func TestTheDeviceFingerprintDiffersAcrossAccounts(t *testing.T) {
	_, mux := bancAdmin(t)
	premiere, _ := cliente(t, mux, "awa@rosera.test")
	seconde, _ := cliente(t, mux, "bintou@rosera.test")

	requete := httptest.NewRequest(http.MethodPost, sessionsPath, nil)
	requete.Header.Set("User-Agent", agentTelephone)
	requete.RemoteAddr = "41.207.1.9:51000"

	empreinteA, etiquetteA := empreinteAppareil(requete, premiere)
	empreinteB, etiquetteB := empreinteAppareil(requete, seconde)
	if empreinteA == empreinteB {
		t.Error("la même machine porte la même empreinte sur deux comptes")
	}
	if etiquetteA != etiquetteB {
		t.Errorf("les étiquettes diffèrent: %q et %q", etiquetteA, etiquetteB)
	}
	// Et l'empreinte est stable pour un même compte.
	if autre, _ := empreinteAppareil(requete, premiere); autre != empreinteA {
		t.Error("l'empreinte n'est pas stable")
	}
}

// L'étiquette doit rester lisible et ne porter aucune version.
func TestTheDeviceLabelStaysReadable(t *testing.T) {
	cas := map[string]string{
		agentTelephone: "Chrome sur Android",
		agentPortable:  "Safari sur Mac",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101 Firefox/133.0":                      "Firefox sur Windows",
		"Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0":   "Edge sur Windows",
		"Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 OPR/115.0":             "Opera sur Mac",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/15": "Safari sur iPhone",
		"":           "Appareil inconnu",
		"   ":        "Appareil inconnu",
		"curl/8.4.0": "Un navigateur",
	}
	for agent, attendu := range cas {
		if obtenu := etiquetteAppareil(agent); obtenu != attendu {
			t.Errorf("etiquetteAppareil(%.40q) = %q, attendu %q", agent, obtenu, attendu)
		}
	}
	// Aucun chiffre de version ne doit survivre.
	for agent := range cas {
		if etiquette := etiquetteAppareil(agent); strings.ContainsAny(etiquette, "0123456789") {
			t.Errorf("l'étiquette %q porte un numéro de version", etiquette)
		}
	}
}

// Une tentative ratée n'ouvre rien et ne note aucun appareil: sinon il
// suffirait de taper un mot de passe faux pour inonder une cliente
// d'alertes, ou pour faire passer son propre appareil pour connu.
func TestAFailedSignInRecordsNoDevice(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@rosera.test")

	var avant int
	if err := db.QueryRow(`SELECT count(*) FROM customer_devices WHERE customer_id=?`, id).Scan(&avant); err != nil {
		t.Fatal(err)
	}
	if r := seConnecter(t, mux, "awa@rosera.test", "mauvais-mot-de-passe", agentPortable, "102.64.3.7:52000"); r.Code == http.StatusOK {
		t.Fatal("une connexion avec un mauvais mot de passe a réussi")
	}
	var apres, avis int
	if err := db.QueryRow(`SELECT count(*) FROM customer_devices WHERE customer_id=?`, id).Scan(&apres); err != nil {
		t.Fatal(err)
	}
	if apres != avant {
		t.Errorf("une tentative ratée a noté un appareil (%d → %d)", avant, apres)
	}
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template='connexion-nouvel-appareil'`).Scan(&avis); err != nil {
		t.Fatal(err)
	}
	if avis != 0 {
		t.Errorf("%d alerte(s) pour une tentative ratée", avis)
	}
}

// Le tout premier appareil d'un compte n'est jamais « nouveau ».
//
// Testé directement sur noterAppareil: les parcours de connexion passent
// tous par l'inscription, qui a déjà noté un appareil, et ne peuvent donc
// pas atteindre ce cas. Sans ce test, la garde passerait inaperçue le jour
// où elle sauterait — et une cliente recevrait, à sa toute première
// connexion, une alerte lui annonçant sa propre arrivée.
func TestTheVeryFirstDeviceIsNeverNew(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@rosera.test")

	// On repart d'un compte sans appareil connu, comme au tout début.
	if _, err := db.Exec(`DELETE FROM customer_devices WHERE customer_id=?`, id); err != nil {
		t.Fatal(err)
	}
	_ = mux

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()

	nouveau, err := noterAppareil(t.Context(), tx, id, "empreinte-une", "Chrome sur Android", maintenantDeTest())
	if err != nil {
		t.Fatal(err)
	}
	if nouveau {
		t.Error("le premier appareil d'un compte a été annoncé comme nouveau")
	}

	// Le même, ensuite: toujours pas nouveau.
	if encore, err := noterAppareil(t.Context(), tx, id, "empreinte-une", "Chrome sur Android", maintenantDeTest()); err != nil {
		t.Fatal(err)
	} else if encore {
		t.Error("un appareil déjà noté a été annoncé comme nouveau")
	}

	// Un second, lui, l'est.
	second, err := noterAppareil(t.Context(), tx, id, "empreinte-deux", "Safari sur Mac", maintenantDeTest())
	if err != nil {
		t.Fatal(err)
	}
	if !second {
		t.Error("un appareil inconnu n'a pas été annoncé comme nouveau")
	}
}

func maintenantDeTest() time.Time { return time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC) }
