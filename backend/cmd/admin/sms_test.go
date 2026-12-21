package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/jasmin"
)

/*
 * Les routes SMS, vues du dehors.
 *
 * Ce qui est vérifié ici et nulle part ailleurs: qu'aucune ne répond sans
 * session, qu'un `lecteur` ne peut rien envoyer, et que la réponse de l'API
 * ne livre jamais l'adresse ni les identifiants de la passerelle.
 */

func baseRegistreSMS(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

// passerelleSMS pose une fausse passerelle et la configuration qui la vise.
func passerelleSMS(t *testing.T, code int, corps string) {
	t.Helper()
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" {
			_, _ = w.Write([]byte("httpapi_throughput_error_count 0\n"))
			return
		}
		w.WriteHeader(code)
		_, _ = w.Write([]byte(corps))
	}))
	t.Cleanup(serveur.Close)
	t.Setenv("JASMIN_HTTP_URL", serveur.URL)
	t.Setenv("JASMIN_HTTP_USER", "rosera")
	t.Setenv("JASMIN_HTTP_PASSWORD", "secret-de-test")
	t.Setenv("SMS_DEFAULT_COUNTRY_CODE", "225")
	t.Setenv("SMS_TEST_MODE", "false")
}

func requeteAdmin(methode, chemin, corps string) *http.Request {
	var r *http.Request
	if corps == "" {
		r = httptest.NewRequest(methode, chemin, nil)
	} else {
		r = httptest.NewRequest(methode, chemin, strings.NewReader(corps))
	}
	r.Header.Set("Authorization", "Bearer valid-test-token")
	return r
}

/* ------------------------------------------------------------------ */
/* Authentification et autorisation                                     */
/* ------------------------------------------------------------------ */

// Aucune route SMS ne doit répondre sans session administrateur. C'est la
// règle la plus importante du lot: une route d'envoi ouverte est une facture
// ouverte à qui la trouve.
func TestAucuneRouteSMSNeRepondSansSession(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)

	routes := []struct {
		nom     string
		methode string
		chemin  string
		handler http.HandlerFunc
	}{
		{"status", http.MethodGet, "/v1/admin/sms/status", smsStatusHandler()},
		{"stats", http.MethodGet, "/v1/admin/sms/stats", smsStatsHandler(db)},
		{"messages", http.MethodGet, "/v1/admin/sms/messages", smsMessagesHandler(db)},
		{"message", http.MethodGet, "/v1/admin/sms/messages/x", smsMessageHandler(db)},
		{"send", http.MethodPost, "/v1/admin/sms/send", smsSendHandler(db)},
		{"test", http.MethodPost, "/v1/admin/sms/test", smsTestHandler(db)},
	}
	for _, route := range routes {
		w := httptest.NewRecorder()
		route.handler.ServeHTTP(w, httptest.NewRequest(route.methode, route.chemin, strings.NewReader("{}")))
		if w.Code != http.StatusUnauthorized {
			t.Errorf("%s sans jeton = %d, attendu 401", route.nom, w.Code)
		}
	}
}

/*
 * Un `lecteur` consulte, il n'envoie pas.
 *
 * La règle est appliquée par authz.Exiger pour toute méthode autre que GET,
 * donc sans liste de routes tenue à la main. Ce test vérifie que les
 * handlers d'envoi passent bien par là — un handler qui lirait le corps avant
 * d'appeler Exiger contournerait la règle sans qu'on le voie.
 */
func TestUnLecteurNePeutPasEnvoyerDeSMS(t *testing.T) {
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"email":"lecteur@example.test","role":"lecteur","permissions":null}`))
	}))
	defer auth.Close()
	t.Setenv("AUTH_URL", auth.URL)
	db := baseRegistreSMS(t)

	for nom, handler := range map[string]http.HandlerFunc{
		"send": smsSendHandler(db),
		"test": smsTestHandler(db),
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, requeteAdmin(http.MethodPost, "/v1/admin/sms/"+nom,
			`{"destinataire":"0712345678","contenu":"Bonjour"}`))
		if w.Code != http.StatusForbidden {
			t.Errorf("%s pour un lecteur = %d, attendu 403", nom, w.Code)
		}
	}

	// Mais il doit pouvoir consulter le registre.
	w := httptest.NewRecorder()
	smsMessagesHandler(db).ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/messages", ""))
	if w.Code != http.StatusOK {
		t.Errorf("lecture pour un lecteur = %d, attendu 200 (%s)", w.Code, w.Body.String())
	}
}

// Un administrateur dont les permissions excluent « sms » ne doit rien voir,
// pas même la liste.
func TestUnePermissionSansSmsRefuseLaSection(t *testing.T) {
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(
			`{"email":"g@example.test","role":"gestionnaire","permissions":["commandes","clients"]}`))
	}))
	defer auth.Close()
	t.Setenv("AUTH_URL", auth.URL)

	w := httptest.NewRecorder()
	smsMessagesHandler(baseRegistreSMS(t)).ServeHTTP(w,
		requeteAdmin(http.MethodGet, "/v1/admin/sms/messages", ""))
	if w.Code != http.StatusForbidden {
		t.Errorf("statut = %d, attendu 403 (%s)", w.Code, w.Body.String())
	}
}

/* ------------------------------------------------------------------ */
/* Statut                                                               */
/* ------------------------------------------------------------------ */

/*
 * Le statut ne doit livrer ni adresse ni identifiant.
 *
 * L'adresse de la passerelle est une information de topologie — elle désigne
 * un service du réseau privé Railway — et le mot de passe n'a pas à sortir du
 * serveur, même masqué: une longueur est déjà une indication.
 */
func TestLeStatutNeLivreNiAdresseNiIdentifiants(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `{"balance": 42.0, "sms_count": "ND"}`)

	w := httptest.NewRecorder()
	smsStatusHandler().ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/status", ""))
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	corps := w.Body.String()
	for _, interdit := range []string{"secret-de-test", "rosera\"", "127.0.0.1", "JASMIN_"} {
		if strings.Contains(corps, interdit) {
			t.Errorf("la réponse contient %q:\n%s", interdit, corps)
		}
	}

	var reponse smsStatutReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	if !reponse.Configure || reponse.ModeTest {
		t.Errorf("configure=%v modeTest=%v", reponse.Configure, reponse.ModeTest)
	}
	if !reponse.Sonde.Joignable || !reponse.Sonde.Authentifiee {
		t.Errorf("sonde = %+v", reponse.Sonde)
	}
	// Les déclencheurs sont annoncés, et tous éteints.
	if len(reponse.Declencheurs) == 0 {
		t.Fatal("aucun déclencheur annoncé")
	}
	for _, declencheur := range reponse.Declencheurs {
		if declencheur.Actif {
			t.Errorf("le déclencheur %q est annoncé actif", declencheur.Cle)
		}
	}
}

// Sans identifiants, le statut doit le dire: c'est la première explication
// d'un registre qui ne bouge pas.
func TestLeStatutSignaleLAbsenceDeConfiguration(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("JASMIN_HTTP_URL", "")
	t.Setenv("JASMIN_HTTP_USER", "")
	t.Setenv("JASMIN_HTTP_PASSWORD", "")

	w := httptest.NewRecorder()
	smsStatusHandler().ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/status", ""))
	var reponse smsStatutReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	if reponse.Configure {
		t.Error("le service se déclare configuré sans identifiant")
	}
	if !reponse.ModeTest {
		t.Error("sans identifiant, le mode test doit être actif: rien ne doit partir par accident")
	}
}

/* ------------------------------------------------------------------ */
/* Envoi                                                                */
/* ------------------------------------------------------------------ */

func envoyer(t *testing.T, db *database.DB, corps string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	smsSendHandler(db).ServeHTTP(w, requeteAdmin(http.MethodPost, "/v1/admin/sms/send", corps))
	return w
}

func TestUnEnvoiAbouttiEstEnregistreEtRendu(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "jasmin-77"`)
	db := baseRegistreSMS(t)

	w := envoyer(t, db, `{"destinataire":"07 12 34 56 78","contenu":"Votre colis arrive demain"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var reponse smsEnvoiReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	if reponse.Code != jasmin.CodeSucces || reponse.Message.Statut != jasmin.StatutEnvoye {
		t.Errorf("code=%q statut=%q", reponse.Code, reponse.Message.Statut)
	}
	if reponse.Message.Destinataire != "+225712345678" {
		t.Errorf("destinataire = %q: la normalisation n’a pas eu lieu", reponse.Message.Destinataire)
	}
	if reponse.Message.EnvoyePar != "admin@example.test" {
		t.Errorf("auteur = %q", reponse.Message.EnvoyePar)
	}

	// L'action doit figurer au journal d'activité, sans le texte du message.
	var action, charge string
	if err := db.QueryRow(
		`SELECT action,payload_json FROM audit_events WHERE resource='sms'`).Scan(&action, &charge); err != nil {
		t.Fatalf("aucun événement d’audit: %v", err)
	}
	if action != "sms-envoye" {
		t.Errorf("action = %q", action)
	}
	if strings.Contains(charge, "colis") {
		t.Errorf("le journal d’activité contient le texte du message: %s", charge)
	}
	if strings.Contains(charge, "712345678") {
		t.Errorf("le journal d’activité contient le numéro complet: %s", charge)
	}
}

// Un numéro invalide est refusé avant tout appel: la passerelle ne doit pas
// être payée pour apprendre qu'un numéro était faux.
func TestUnNumeroInvalideEstRefuseAvantTouteDepense(t *testing.T) {
	testAdminAuth(t)
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
		_, _ = w.Write([]byte(`Success "x"`))
	}))
	defer serveur.Close()
	t.Setenv("JASMIN_HTTP_URL", serveur.URL)
	t.Setenv("JASMIN_HTTP_USER", "rosera")
	t.Setenv("JASMIN_HTTP_PASSWORD", "secret-de-test")
	t.Setenv("SMS_DEFAULT_COUNTRY_CODE", "225")
	t.Setenv("SMS_TEST_MODE", "false")
	db := baseRegistreSMS(t)

	for _, saisie := range []string{"", "   ", "appeler Awa", "07 12", "+0712345678"} {
		corps, _ := json.Marshal(map[string]string{"destinataire": saisie, "contenu": "Bonjour"})
		w := envoyer(t, db, string(corps))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%q → %d, attendu 400 (%s)", saisie, w.Code, w.Body.String())
		}
	}
	if appels != 0 {
		t.Errorf("%d appel(s) à la passerelle pour des numéros invalides", appels)
	}
	var lignes int
	if err := db.QueryRow(`SELECT count(*) FROM sms_messages`).Scan(&lignes); err != nil {
		t.Fatal(err)
	}
	if lignes != 0 {
		t.Errorf("%d ligne(s) enregistrée(s) pour des numéros refusés", lignes)
	}
}

func TestUnContenuVideOuTropLongEstRefuse(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "x"`)
	t.Setenv("SMS_MAX_SEGMENTS", "2")
	db := baseRegistreSMS(t)

	for nom, contenu := range map[string]string{
		"vide":      "",
		"espaces":   "    ",
		"trop long": strings.Repeat("a", 400),
		"controle":  "Bonjour\x00",
	} {
		corps, _ := json.Marshal(map[string]string{"destinataire": "0712345678", "contenu": contenu})
		w := envoyer(t, db, string(corps))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s → %d, attendu 400 (%s)", nom, w.Code, w.Body.String())
		}
	}
}

// Un mot de passe collé par mégarde dans le champ ne doit pas partir: un SMS
// s'affiche sur un écran verrouillé.
func TestUnContenuSensibleEstRefuse(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "x"`)
	db := baseRegistreSMS(t)

	w := envoyer(t, db, `{"destinataire":"0712345678","contenu":"Votre mot de passe est Soleil2026"}`)
	if w.Code != http.StatusBadRequest {
		t.Errorf("statut = %d, attendu 400 (%s)", w.Code, w.Body.String())
	}
}

/*
 * Un message de plusieurs segments exige une confirmation.
 *
 * 409 et non 400: la demande est valide, il manque un accord. L'écran affiche
 * le coût et repropose le même envoi confirmé.
 */
func TestUnMessageMultiSegmentExigeUneConfirmation(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "jasmin-88"`)
	db := baseRegistreSMS(t)
	long := strings.Repeat("a", 200)

	corps, _ := json.Marshal(map[string]any{"destinataire": "0712345678", "contenu": long})
	w := envoyer(t, db, string(corps))
	if w.Code != http.StatusConflict {
		t.Fatalf("sans confirmation = %d, attendu 409 (%s)", w.Code, w.Body.String())
	}
	var refus map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &refus); err != nil {
		t.Fatal(err)
	}
	if refus["code"] != "confirmation-requise" {
		t.Errorf("code = %v", refus["code"])
	}
	if refus["segments"] != float64(2) {
		t.Errorf("segments annoncés = %v, attendu 2", refus["segments"])
	}
	// Le refus ne doit pas livrer le numéro complet, même à un administrateur
	// légitime: la réponse peut finir dans une capture d'écran.
	if strings.Contains(w.Body.String(), "712345678") {
		t.Errorf("le refus livre le numéro complet: %s", w.Body.String())
	}

	corps, _ = json.Marshal(map[string]any{
		"destinataire": "0712345678", "contenu": long, "confirme": true,
	})
	if w := envoyer(t, db, string(corps)); w.Code != http.StatusOK {
		t.Errorf("avec confirmation = %d, attendu 200 (%s)", w.Code, w.Body.String())
	}
}

// Un message d'un seul segment ne doit pas réclamer de confirmation: une
// confirmation posée partout n'est plus lue nulle part.
func TestUnMessageCourtNExigePasDeConfirmation(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "jasmin-99"`)
	w := envoyer(t, baseRegistreSMS(t), `{"destinataire":"0712345678","contenu":"Bonjour"}`)
	if w.Code != http.StatusOK {
		t.Errorf("statut = %d, attendu 200 (%s)", w.Code, w.Body.String())
	}
}

/*
 * L'échec d'envoi est rendu avec son code, et sans la réponse de Jasmin.
 *
 * Le code dit où aller corriger; la réponse brute reste au serveur. Le statut
 * HTTP est 200: la requête a abouti, c'est l'envoi qui a échoué, et le
 * registre dit lequel.
 */
func TestUnEchecDEnvoiEstRenduAvecSonCode(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusPreconditionFailed, `Error "No route found"`)
	db := baseRegistreSMS(t)

	w := envoyer(t, db, `{"destinataire":"0712345678","contenu":"Bonjour"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var reponse smsEnvoiReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	if reponse.Code != jasmin.CodeAucuneRoute {
		t.Errorf("code = %q, attendu %q", reponse.Code, jasmin.CodeAucuneRoute)
	}
	if reponse.Message.Statut != jasmin.StatutEchoue {
		t.Errorf("statut enregistré = %q", reponse.Message.Statut)
	}
}

// Les identifiants refusés par la passerelle ne doivent pas remonter comme
// une faute de l'opératrice.
func TestDesIdentifiantsRefusesSontRapportesCommeTels(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusForbidden, `Error "Authentication failure for username:rosera"`)
	db := baseRegistreSMS(t)

	w := envoyer(t, db, `{"destinataire":"0712345678","contenu":"Bonjour"}`)
	var reponse smsEnvoiReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	if reponse.Code != jasmin.CodeIdentifiants {
		t.Errorf("code = %q, attendu %q", reponse.Code, jasmin.CodeIdentifiants)
	}
	if strings.Contains(w.Body.String(), "rosera") {
		t.Errorf("la réponse de l’API livre l’identifiant: %s", w.Body.String())
	}
}

/*
 * Le délai dépassé doit être rapporté comme incertain, pas comme un échec
 * franc: Jasmin a peut-être accepté et facturé le message.
 */
func TestUnDelaiDepasseEstRapporteCommeIncertain(t *testing.T) {
	testAdminAuth(t)
	// Une passerelle plus lente que le délai configuré. Le délai minimal
	// acceptable par la configuration est d'une seconde: la fausse passerelle
	// attend davantage.
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(1500 * time.Millisecond)
		_, _ = w.Write([]byte(`Success "x"`))
	}))
	defer serveur.Close()
	t.Setenv("JASMIN_HTTP_URL", serveur.URL)
	t.Setenv("JASMIN_HTTP_USER", "rosera")
	t.Setenv("JASMIN_HTTP_PASSWORD", "secret-de-test")
	t.Setenv("SMS_DEFAULT_COUNTRY_CODE", "225")
	t.Setenv("SMS_TEST_MODE", "false")
	t.Setenv("JASMIN_TIMEOUT_SECONDS", "1")

	w := envoyer(t, baseRegistreSMS(t), `{"destinataire":"0712345678","contenu":"Bonjour"}`)
	var reponse smsEnvoiReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatalf("%d: %s", w.Code, w.Body.String())
	}
	if reponse.Code != jasmin.CodeDelai {
		t.Errorf("code = %q, attendu %q", reponse.Code, jasmin.CodeDelai)
	}
	// Le message reste au registre, marqué échoué avec le code du délai: son
	// sort est incertain, et c'est cela qu'il faut pouvoir relire.
	if reponse.Message.Statut != jasmin.StatutEchoue {
		t.Errorf("statut = %q", reponse.Message.Statut)
	}
}

/*
 * La cadence est appliquée par la route, pas seulement par la bibliothèque.
 *
 * Un contrôle présent dans le paquet mais oublié dans le handler ne protège
 * rien: c'est le handler que le navigateur appelle.
 */
func TestLaRouteDEnvoiAppliqueLaCadence(t *testing.T) {
	testAdminAuth(t)
	passerelleSMS(t, http.StatusOK, `Success "jasmin-1"`)
	db := baseRegistreSMS(t)

	cadence := jasmin.CadenceParDefaut()
	for essai := 1; essai <= cadence.ParNumero; essai++ {
		if w := envoyer(t, db, `{"destinataire":"0712345678","contenu":"Bonjour"}`); w.Code != http.StatusOK {
			t.Fatalf("envoi %d = %d (%s)", essai, w.Code, w.Body.String())
		}
	}
	w := envoyer(t, db, `{"destinataire":"0712345678","contenu":"Bonjour"}`)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("envoi au-delà de la borne = %d, attendu 429 (%s)", w.Code, w.Body.String())
	}
	var refus map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &refus); err != nil {
		t.Fatal(err)
	}
	if refus["code"] != "cadence-depassee" {
		t.Errorf("code = %v", refus["code"])
	}
}

/*
 * Le test de passerelle emprunte le même chemin que l'envoi réel.
 *
 * Un test qui n'emprunterait pas la même route ne prouverait rien sur
 * l'envoi, et c'est pourtant précisément ce qu'on lui demande de prouver.
 */
func TestLeTestDePasserelleEmprunteLeMemeCheminEtImposeSonContenu(t *testing.T) {
	testAdminAuth(t)
	var recu string
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		recu = r.PostFormValue("content")
		_, _ = w.Write([]byte(`Success "jasmin-test"`))
	}))
	defer serveur.Close()
	t.Setenv("JASMIN_HTTP_URL", serveur.URL)
	t.Setenv("JASMIN_HTTP_USER", "rosera")
	t.Setenv("JASMIN_HTTP_PASSWORD", "secret-de-test")
	t.Setenv("SMS_DEFAULT_COUNTRY_CODE", "225")
	t.Setenv("SMS_TEST_MODE", "false")
	db := baseRegistreSMS(t)

	w := httptest.NewRecorder()
	smsTestHandler(db).ServeHTTP(w, requeteAdmin(http.MethodPost, "/v1/admin/sms/test",
		`{"destinataire":"0712345678","contenu":"ceci doit etre ignore"}`))
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	if recu != contenuTest {
		t.Errorf("contenu transmis = %q; le bouton de test ne doit pas devenir un champ libre", recu)
	}
	var nature string
	if err := db.QueryRow(`SELECT kind FROM sms_messages`).Scan(&nature); err != nil {
		t.Fatal(err)
	}
	if nature != jasmin.NatureTest {
		t.Errorf("nature enregistrée = %q, attendu %q", nature, jasmin.NatureTest)
	}
}

/* ------------------------------------------------------------------ */
/* Registre : pagination, filtres, détail                               */
/* ------------------------------------------------------------------ */

func remplirRegistre(t *testing.T, db *database.DB) {
	t.Helper()
	lignes := []struct{ id, statut, contenu string }{
		{"m1", jasmin.StatutEnvoye, "Votre colis arrive demain"},
		{"m2", jasmin.StatutEchoue, "Commande confirmee"},
		{"m3", jasmin.StatutLivre, "Merci de votre visite"},
		{"m4", jasmin.StatutEnAttente, "Rappel de rendez-vous"},
	}
	for index, ligne := range lignes {
		if _, err := db.ExecContext(context.Background(), `INSERT INTO sms_messages
			(id,idempotency_key,recipient,recipient_hint,content,segments,status,kind,sent_by,created_at)
			VALUES(?,?,'+2250712345678','+225•••••78',?,1,?,'manuel','admin@example.test',?)`,
			ligne.id, "cle-"+ligne.id, ligne.contenu, ligne.statut,
			time.Now().UTC().Add(-time.Duration(index)*time.Hour).Format("2006-01-02 15:04:05")); err != nil {
			t.Fatal(err)
		}
	}
}

func lireMessages(t *testing.T, db *database.DB, requete string) jasmin.Page {
	t.Helper()
	w := httptest.NewRecorder()
	smsMessagesHandler(db).ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/messages"+requete, ""))
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var page jasmin.Page
	if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func TestLeRegistreSePagineEtSeFiltre(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)
	remplirRegistre(t, db)

	tout := lireMessages(t, db, "")
	if tout.Total != 4 || len(tout.Messages) != 4 {
		t.Fatalf("%d message(s) sur %d", len(tout.Messages), tout.Total)
	}
	// Tri: du plus récent au plus ancien.
	if tout.Messages[0].ID != "m1" {
		t.Errorf("premier message = %q, attendu m1 (le plus récent)", tout.Messages[0].ID)
	}

	page := lireMessages(t, db, "?limit=2&offset=0")
	if len(page.Messages) != 2 || page.Total != 4 {
		t.Errorf("page = %d message(s) sur %d", len(page.Messages), page.Total)
	}

	echoues := lireMessages(t, db, "?statut=echoue")
	if echoues.Total != 1 || echoues.Messages[0].ID != "m2" {
		t.Errorf("filtre échoué = %+v", echoues)
	}

	recherche := lireMessages(t, db, "?q=colis")
	if recherche.Total != 1 || recherche.Messages[0].ID != "m1" {
		t.Errorf("recherche = %+v", recherche)
	}
}

/*
 * Un filtre inconnu est refusé, pas ignoré.
 *
 * Ignoré, une faute de frappe rendrait la liste entière en laissant croire
 * qu'elle est filtrée — et c'est ainsi qu'on conclut à tort que tout est
 * parti.
 */
func TestUnFiltreInconnuEstRefuse(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)
	remplirRegistre(t, db)

	for _, requete := range []string{
		"?statut=inexistant",
		"?nature=inexistante",
		"?limit=0",
		"?limit=1000",
		"?limit=abc",
		"?offset=-1",
		"?q=" + strings.Repeat("a", 200),
	} {
		w := httptest.NewRecorder()
		smsMessagesHandler(db).ServeHTTP(w,
			requeteAdmin(http.MethodGet, "/v1/admin/sms/messages"+requete, ""))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%q → %d, attendu 400 (%s)", requete, w.Code, w.Body.String())
		}
	}
}

func TestLeDetailDUnMessageEstServiEtLInconnuRefuse(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)
	remplirRegistre(t, db)

	r := requeteAdmin(http.MethodGet, "/v1/admin/sms/messages/m2", "")
	r.SetPathValue("id", "m2")
	w := httptest.NewRecorder()
	smsMessageHandler(db).ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var message jasmin.Message
	if err := json.Unmarshal(w.Body.Bytes(), &message); err != nil {
		t.Fatal(err)
	}
	if message.ID != "m2" || message.Statut != jasmin.StatutEchoue {
		t.Errorf("message = %+v", message)
	}

	absent := requeteAdmin(http.MethodGet, "/v1/admin/sms/messages/inconnu", "")
	absent.SetPathValue("id", "inconnu")
	w = httptest.NewRecorder()
	smsMessageHandler(db).ServeHTTP(w, absent)
	if w.Code != http.StatusNotFound {
		t.Errorf("message inconnu = %d, attendu 404", w.Code)
	}
}

func TestLesStatistiquesAlimententLesCartes(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)
	remplirRegistre(t, db)

	w := httptest.NewRecorder()
	smsStatsHandler(db).ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/stats", ""))
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var stats jasmin.Statistiques
	if err := json.Unmarshal(w.Body.Bytes(), &stats); err != nil {
		t.Fatal(err)
	}
	if stats.Total != 4 {
		t.Errorf("total = %d, attendu 4", stats.Total)
	}
	// Les quatre cartes de l'écran doivent toutes avoir une valeur, fût-elle
	// nulle: une carte sans valeur s'affiche vide et inquiète pour rien.
	for _, statut := range []string{
		jasmin.StatutEnvoye, jasmin.StatutEnAttente, jasmin.StatutEchoue, jasmin.StatutLivre,
	} {
		if _, present := stats.ParStatut[statut]; !present {
			t.Errorf("le compteur %q manque", statut)
		}
	}
}

// Une mauvaise méthode doit être refusée sans rien exécuter.
func TestLesMauvaisesMethodesSontRefusees(t *testing.T) {
	testAdminAuth(t)
	db := baseRegistreSMS(t)

	w := httptest.NewRecorder()
	smsMessagesHandler(db).ServeHTTP(w, requeteAdmin(http.MethodDelete, "/v1/admin/sms/messages", ""))
	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("DELETE sur la liste = %d, attendu 405", w.Code)
	}
	w = httptest.NewRecorder()
	smsSendHandler(db).ServeHTTP(w, requeteAdmin(http.MethodGet, "/v1/admin/sms/send", ""))
	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET sur l’envoi = %d, attendu 405", w.Code)
	}
}
