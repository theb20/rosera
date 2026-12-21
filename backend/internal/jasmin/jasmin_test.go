package jasmin

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// passerelle monte une fausse passerelle Jasmin qui répond ce qu'on lui dit.
func passerelle(t *testing.T, code int, corps string) *Client {
	t.Helper()
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(code)
		_, _ = w.Write([]byte(corps))
	}))
	t.Cleanup(serveur.Close)
	return Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		PaysParDefaut: "225", MaxSegments: 4, Delai: 2 * time.Second, MaxEssais: 1,
	})
}

func numeroTest(t *testing.T) Numero {
	t.Helper()
	numero, err := Normaliser("+2250712345678", "225", false)
	if err != nil {
		t.Fatal(err)
	}
	return numero
}

func TestUnEnvoiAbouttiRendLIdentifiantDeJasmin(t *testing.T) {
	client := passerelle(t, http.StatusOK, `Success "07033084-5cfd-4812-90a4-e4d24ffb6e3d"`)
	resultat, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if err != nil {
		t.Fatal(err)
	}
	if resultat.IdentifiantDistant != "07033084-5cfd-4812-90a4-e4d24ffb6e3d" {
		t.Errorf("identifiant = %q", resultat.IdentifiantDistant)
	}
	if resultat.Simule {
		t.Error("un envoi réel est marqué simulé")
	}
}

/*
 * Le mot de passe ne doit jamais partir en chaîne de requête.
 *
 * Une URL est écrite dans le journal d'accès de Jasmin, dans les traces de
 * tout intermédiaire et dans l'historique de n'importe quel outil de capture.
 * Jasmin accepte GET; le client, lui, poste.
 */
func TestLesIdentifiantsPartentEnCorpsEtNonEnURL(t *testing.T) {
	client := passerelle(t, http.StatusOK, `Success "abc"`)
	var requete *http.Request
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		copie := *r
		requete = &copie
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`Success "abc"`))
	}))
	defer serveur.Close()
	config := client.Configuration()
	config.URL = serveur.URL
	client = Nouveau(config)

	if _, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	}); err != nil {
		t.Fatal(err)
	}
	if requete.Method != http.MethodPost {
		t.Errorf("méthode = %s, attendu POST", requete.Method)
	}
	if strings.Contains(requete.URL.RawQuery, "password") {
		t.Errorf("le mot de passe figure dans l’URL: %q", requete.URL.RawQuery)
	}
	if requete.PostFormValue("password") != "secret" {
		t.Error("le mot de passe n’a pas été transmis en corps de formulaire")
	}
	if requete.PostFormValue("to") != "+2250712345678" {
		t.Errorf("to = %q", requete.PostFormValue("to"))
	}
	if requete.URL.Path != "/send" {
		t.Errorf("chemin = %q, attendu /send", requete.URL.Path)
	}
}

// Un message hors alphabet GSM doit partir en coding=8 (UCS-2). Sans lui, il
// arrive tronqué ou en caractères de remplacement sur le téléphone.
func TestUnMessageUnicodePartEnCoding8(t *testing.T) {
	client := passerelle(t, http.StatusOK, `Success "abc"`)
	var coding string
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		coding = r.PostFormValue("coding")
		_, _ = w.Write([]byte(`Success "abc"`))
	}))
	defer serveur.Close()
	config := client.Configuration()
	config.URL = serveur.URL
	client = Nouveau(config)

	if _, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Prête pour la fête 💄",
	}); err != nil {
		t.Fatal(err)
	}
	if coding != "8" {
		t.Errorf("coding = %q, attendu 8", coding)
	}
}

/*
 * Chaque réponse documentée de Jasmin doit tomber sur le bon code.
 *
 * Les codes ne sont pas décoratifs: ils disent où aller corriger.
 * `identifiants-invalides` se corrige dans les variables du service,
 * `aucune-route` chez le fournisseur SMPP. Les confondre envoie chercher au
 * mauvais endroit, et c'est précisément la panne la plus fréquente d'une
 * installation Jasmin neuve.
 */
func TestChaqueReponseDeJasminTombeSurLeBonCode(t *testing.T) {
	cas := []struct {
		nom   string
		code  int
		corps string
		veut  string
	}{
		{"parametre manquant", 400,
			`Error "Mandatory arguments not found, please refer to the HTTPAPI specifications."`,
			CodeParametre},
		{"argument invalide", 400, `Error "Argument to has an invalid value: abc."`, CodeParametre},
		{"authentification", 403, `Error "Authentication failure for username:rosera"`, CodeIdentifiants},
		{"autorisation", 403, `Error "Authorization failed for username:rosera"`, CodeIdentifiants},
		{"credit", 403, `Error "Cannot charge submit_sm, check RouterPB log file for details"`, CodeCredit},
		{"aucune route", 412, `Error "No route found"`, CodeAucuneRoute},
		{"panne passerelle", 500,
			`Error "Cannot send submit_sm, check SMPPClientManagerPB log file for details"`,
			CodeFournisseur},
		{"code inattendu", 418, `Error "?"`, CodeFournisseur},
		// Un 200 sans identifiant n'est pas un succès: croire l'inverse
		// ferait annoncer un envoi dont rien ne prouve qu'il a eu lieu.
		{"succes sans identifiant", 200, `Success ""`, CodeFournisseur},
	}
	for _, cas := range cas {
		client := passerelle(t, cas.code, cas.corps)
		_, err := client.Envoyer(context.Background(), Envoi{
			Destinataire: numeroTest(t), Contenu: "Bonjour",
		})
		if err == nil {
			t.Errorf("%s: aucune erreur", cas.nom)
			continue
		}
		if obtenu := CodeDe(err); obtenu != cas.veut {
			t.Errorf("%s: code = %q, attendu %q", cas.nom, obtenu, cas.veut)
		}
	}
}

/*
 * L'identifiant Jasmin ne doit jamais ressortir d'une erreur.
 *
 * Jasmin recopie le nom d'utilisateur dans ses messages d'authentification.
 * Cette réponse est journalisée et rangée en base dans `error_detail`, où
 * elle livrerait la moitié du couple d'identification.
 */
func TestLIdentifiantNeRessortJamaisDUneErreur(t *testing.T) {
	client := passerelle(t, http.StatusForbidden,
		`Error "Authentication failure for username:rosera-production"`)
	_, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if err == nil {
		t.Fatal("aucune erreur")
	}
	jasmin, ok := err.(ErreurJasmin)
	if !ok {
		t.Fatalf("type %T", err)
	}
	if strings.Contains(jasmin.Technique, "rosera-production") {
		t.Errorf("le détail technique livre l’identifiant: %q", jasmin.Technique)
	}
	if strings.Contains(jasmin.Lisible, "rosera-production") {
		t.Errorf("le message lisible livre l’identifiant: %q", jasmin.Lisible)
	}
	if !strings.Contains(jasmin.Technique, "masqué") {
		t.Errorf("le détail n’indique pas le masquage: %q", jasmin.Technique)
	}
}

/*
 * Un délai dépassé n'est jamais réessayé.
 *
 * L'issue est inconnue: Jasmin a peut-être accepté et facturé le message, et
 * le réessai en enverrait un second à la même personne. C'est la règle 2
 * d'Envoyer, et ce test est là pour qu'elle ne disparaisse pas par
 * inadvertance.
 */
func TestUnDelaiDepasseNEstPasReessaye(t *testing.T) {
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
		time.Sleep(200 * time.Millisecond)
		_, _ = w.Write([]byte(`Success "abc"`))
	}))
	defer serveur.Close()

	client := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		MaxSegments: 4, Delai: 30 * time.Millisecond, MaxEssais: 3,
	})
	_, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if err == nil {
		t.Fatal("aucune erreur alors que la passerelle n’a pas répondu à temps")
	}
	if code := CodeDe(err); code != CodeDelai {
		t.Errorf("code = %q, attendu %q", code, CodeDelai)
	}
	if appels != 1 {
		t.Errorf("%d appel(s); un délai dépassé ne doit jamais être réessayé", appels)
	}
}

// Une panne passagère, elle, mérite d'être réessayée: c'est la distinction
// que fait `reessayable`.
func TestUnePannePassagereEstReessayee(t *testing.T) {
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
		if appels < 3 {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`Error "Cannot send submit_sm"`))
			return
		}
		_, _ = w.Write([]byte(`Success "abc"`))
	}))
	defer serveur.Close()

	client := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		MaxSegments: 4, Delai: 2 * time.Second, MaxEssais: 3,
	})
	resultat, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if err != nil {
		t.Fatalf("après %d appel(s): %v", appels, err)
	}
	if resultat.IdentifiantDistant != "abc" || appels != 3 {
		t.Errorf("identifiant = %q après %d appel(s)", resultat.IdentifiantDistant, appels)
	}
}

// Un mot de passe refusé, en revanche, ne se réessaie pas: insister répète
// l'échec en trois fois plus de temps.
func TestUnRefusDIdentifiantsNEstPasReessaye(t *testing.T) {
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`Error "Authentication failure for username:x"`))
	}))
	defer serveur.Close()

	client := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		MaxSegments: 4, Delai: time.Second, MaxEssais: 3,
	})
	if _, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	}); err == nil {
		t.Fatal("aucune erreur")
	}
	if appels != 1 {
		t.Errorf("%d appel(s), attendu 1", appels)
	}
}

// Le mode test ne doit appeler personne. C'est sa seule raison d'être.
func TestLeModeTestNAppellePersonne(t *testing.T) {
	appels := 0
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appels++
	}))
	defer serveur.Close()

	client := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		MaxSegments: 4, ModeTest: true, Delai: time.Second, MaxEssais: 1,
	})
	resultat, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !resultat.Simule {
		t.Error("le résultat n’est pas marqué simulé")
	}
	if resultat.IdentifiantDistant != "" {
		t.Errorf("identifiant distant = %q; un mode test ne doit pas en inventer",
			resultat.IdentifiantDistant)
	}
	if appels != 0 {
		t.Errorf("%d appel(s) à la passerelle en mode test", appels)
	}
}

// Sans identifiants ET sans mode test explicite, rien ne part non plus — mais
// l'erreur doit dire que c'est la configuration qui manque.
func TestSansConfigurationLEnvoiEstRefuseEtLeDit(t *testing.T) {
	// ModeTest reste faux: c'est la branche « configuration absente » que
	// l'on vérifie, pas celle du mode test.
	client := Nouveau(Configuration{URL: "http://127.0.0.1:1", MaxSegments: 4, Delai: time.Second})
	_, err := client.Envoyer(context.Background(), Envoi{
		Destinataire: numeroTest(t), Contenu: "Bonjour",
	})
	if code := CodeDe(err); code != CodeNonConfigure {
		t.Errorf("code = %q, attendu %q", code, CodeNonConfigure)
	}
}

// Une passerelle éteinte et une passerelle qui refuse le mot de passe sont
// deux pannes différentes, qui se cherchent à deux endroits différents.
func TestLaSondeDistingueEteintDeRefuse(t *testing.T) {
	eteinte := Nouveau(Configuration{
		URL: "http://127.0.0.1:1", Utilisateur: "r", MotDePasse: "s", Delai: 300 * time.Millisecond,
	}).Sonder(context.Background())
	if eteinte.Joignable {
		t.Error("une passerelle éteinte est annoncée joignable")
	}

	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" {
			_, _ = w.Write([]byte("httpapi_throughput_error_count 0\n"))
			return
		}
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`Error "Authentication failure for username:r"`))
	}))
	defer serveur.Close()
	refus := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "r", MotDePasse: "s", Delai: time.Second,
	}).Sonder(context.Background())
	if !refus.Joignable {
		t.Error("une passerelle qui répond est annoncée injoignable")
	}
	if refus.Authentifiee {
		t.Error("des identifiants refusés sont annoncés acceptés")
	}
	if refus.Code != CodeIdentifiants {
		t.Errorf("code = %q, attendu %q", refus.Code, CodeIdentifiants)
	}
}

func TestLaSondeLitLeSoldeQuandIlEstDonne(t *testing.T) {
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" {
			_, _ = w.Write([]byte("httpapi_throughput_error_count 0\n"))
			return
		}
		_, _ = w.Write([]byte(`{"balance": 100.5, "sms_count": "ND"}`))
	}))
	defer serveur.Close()
	sonde := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "r", MotDePasse: "s", Delai: time.Second,
	}).Sonder(context.Background())
	if !sonde.Authentifiee || !sonde.SoldeConnu || sonde.Solde != 100.5 {
		t.Errorf("sonde = %+v", sonde)
	}
}

// --- Ce que seule une passerelle réelle a révélé -----------------------------
//
// Les trois tests qui suivent verrouillent des écarts entre la documentation de
// Jasmin et son comportement observé sur jookies/jasmin 0.11.0, découverts en
// branchant le client sur une passerelle vivante.

func TestUnMotDePasseFauxEstUnRefusDIdentifiantsEtNonDeParametre(t *testing.T) {
	// La documentation annonce 403. La version 0.11.0 répond 400 en nommant
	// l'argument. Confondre les deux envoie l'administrateur corriger le
	// contenu de son message au lieu des variables du service.
	client := passerelle(t, http.StatusBadRequest,
		`Error "Argument [password] has an invalid value: [tres-secret]."`)
	numero, err := Normaliser("+33612345678", "225", true)
	if err != nil {
		t.Fatalf("normalisation: %v", err)
	}
	_, err = client.Envoyer(context.Background(), Envoi{Destinataire: numero, Contenu: "x"})

	var erreur ErreurJasmin
	if !errors.As(err, &erreur) {
		t.Fatalf("erreur = %v, attendu une ErreurJasmin", err)
	}
	if erreur.CodeErreur != CodeIdentifiants {
		t.Errorf("code = %q, attendu %q", erreur.CodeErreur, CodeIdentifiants)
	}
	if strings.Contains(erreur.Technique, "tres-secret") {
		t.Errorf("le mot de passe survit dans le detail technique, qui est "+
			"range en base: %q", erreur.Technique)
	}
	if strings.Contains(erreur.Lisible, "tres-secret") {
		t.Errorf("le mot de passe survit dans le message rendu au frontend: %q",
			erreur.Lisible)
	}
}

func TestUn400SurUnVraiParametreResteUnParametre(t *testing.T) {
	// Le correctif ci-dessus ne doit pas avaler les vraies fautes de saisie.
	client := passerelle(t, http.StatusBadRequest,
		`Error "Mandatory argument [to] is not found."`)
	numero, err := Normaliser("+33612345678", "225", true)
	if err != nil {
		t.Fatalf("normalisation: %v", err)
	}
	_, err = client.Envoyer(context.Background(), Envoi{Destinataire: numero, Contenu: "x"})

	var erreur ErreurJasmin
	if !errors.As(err, &erreur) {
		t.Fatalf("erreur = %v, attendu une ErreurJasmin", err)
	}
	if erreur.CodeErreur != CodeParametre {
		t.Errorf("code = %q, attendu %q", erreur.CodeErreur, CodeParametre)
	}
}

func TestUnBalanceEnLectureSeuleNEstPasUnePanne(t *testing.T) {
	// Jasmin n'accepte POST que sur /send: /balance répond 405. On refuse de
	// l'interroger en GET, car il écrirait alors les identifiants en clair
	// dans son propre journal d'accès. La sonde doit donc rester honnête —
	// joignable, authentification inconnue — et surtout ne pas annoncer une
	// panne alors que l'envoi fonctionne.
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" {
			_, _ = w.Write([]byte("httpapi_request_count 1\n"))
			return
		}
		w.WriteHeader(http.StatusMethodNotAllowed)
		_, _ = w.Write([]byte("<html>405 - Method Not Allowed</html>"))
	}))
	defer serveur.Close()

	sonde := Nouveau(Configuration{
		URL: serveur.URL, Utilisateur: "rosera", MotDePasse: "secret",
		Delai: time.Second,
	}).Sonder(context.Background())

	if !sonde.Joignable {
		t.Error("la passerelle répond, elle est annoncée injoignable")
	}
	if sonde.Code != CodeSucces {
		t.Errorf("code = %q, attendu %q: un /balance en lecture seule "+
			"n'est pas une panne", sonde.Code, CodeSucces)
	}
	if sonde.Authentifiee {
		t.Error("l'authentification est annoncée vérifiée alors qu'elle ne l'est pas")
	}
}
