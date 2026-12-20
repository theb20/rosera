package mailer

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

// espion remplace le fournisseur : il compte, retient, et échoue à la demande.
type espion struct {
	mu      sync.Mutex
	envois  []Envoi
	erreurs []error // consommées une par une ; au-delà, l'envoi réussit
}

func (e *espion) Nom() string { return "espion" }

func (e *espion) Envoyer(_ context.Context, envoi Envoi) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.envois = append(e.envois, envoi)
	if len(e.erreurs) > 0 {
		err := e.erreurs[0]
		e.erreurs = e.erreurs[1:]
		return "", err
	}
	return "id-fournisseur", nil
}

func (e *espion) compte() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return len(e.envois)
}

func banc(t *testing.T) (*Envoyeur, *espion, *sql.DB) {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	transporteur := &espion{}
	boutique := Boutique{
		Nom:        "ROSERA",
		SiteURL:    "https://rosera.test",
		Expediteur: "ROSERA <bonjour@rosera.test>",
	}
	return Nouveau(db.DB, boutique, transporteur, []byte("secret-de-test-pour-mailer-32bytes")), transporteur, db.DB
}

func bienvenue(a string) Message {
	return Message{
		Cle:            "bienvenue:" + a,
		Gabarit:        "bienvenue",
		A:              a,
		Nom:            "Awa",
		Objet:          "Votre compte ROSERA est ouvert",
		Transactionnel: true,
		Donnees: DonneesBienvenue{
			Prenom:      "Awa",
			ActionURL:   "https://rosera.test/compte",
			ActionLabel: "Voir mon espace",
			Titre:       "Bienvenue chez ROSERA",
			SousTitre:   "La beauté, selon vous.",
		},
	}
}

func TestQueuedMessageIsRenderedThenSent(t *testing.T) {
	envoyeur, transporteur, _ := banc(t)
	ctx := context.Background()

	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	partis, err := envoyeur.Tour(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if partis != 1 || transporteur.compte() != 1 {
		t.Fatalf("partis=%d envois=%d", partis, transporteur.compte())
	}

	envoi := transporteur.envois[0]
	for _, attendu := range []string{"Bienvenue chez ROSERA", "Voir mon espace", "https://rosera.test/compte"} {
		if !strings.Contains(envoi.HTML, attendu) {
			t.Fatalf("le HTML ne porte pas %q", attendu)
		}
	}
	// La version texte n'est pas une formalité : sans elle, les filtres
	// classent volontiers le message en indésirable.
	if !strings.Contains(envoi.Texte, "Voir mon espace") || strings.Contains(envoi.Texte, "<table") {
		t.Fatalf("version texte douteuse: %s", envoi.Texte)
	}
	if strings.Contains(envoi.HTML, "{{") {
		t.Fatalf("une expression de gabarit a survécu au rendu")
	}
}

func TestCanvaOverridePublishesOnlySelectedVersionAndCanBeDisabled(t *testing.T) {
	envoyeur, _, db := banc(t)
	ctx := context.Background()
	const templateID = "custom-canva-welcome"
	const sourceID = "bienvenue"
	const draftHTML = `<p>CANVA {{.FirstName}} / {{.ShopName}}</p>`
	const draftText = `CANVA {{.FirstName}}`
	if _, err := db.Exec(`INSERT INTO email_templates
		(id,name,category,design_json,version,status,source_template_id,html_content,text_content)
		VALUES(?,?,?,'{}',2,'brouillon',?,?,?)`,
		templateID, "Canva bienvenue", "Compte", sourceID, draftHTML, draftText); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO email_template_versions
		(id,template_id,version,design_json,html_content,text_content)
		VALUES(?,?,2,'{}',?,?)`, "version-2", templateID, draftHTML, draftText); err != nil {
		t.Fatal(err)
	}

	queueAndRead := func(key string) string {
		t.Helper()
		message := bienvenue("awa@exemple.test")
		message.Cle = key
		id, err := envoyeur.Enqueue(ctx, db, message)
		if err != nil {
			t.Fatal(err)
		}
		var html string
		if err := db.QueryRow(`SELECT html FROM email_outbox WHERE id=?`, id).Scan(&html); err != nil {
			t.Fatal(err)
		}
		return html
	}
	if html := queueAndRead("canva-draft"); strings.Contains(html, "CANVA") {
		t.Fatal("an unpublished Canva draft changed a transactional email")
	}

	if _, err := db.Exec(`UPDATE email_templates SET is_active=1,published_version=2 WHERE id=?`, templateID); err != nil {
		t.Fatal(err)
	}
	if html := queueAndRead("canva-published"); !strings.Contains(html, "CANVA Awa / ROSERA") {
		t.Fatalf("published Canva version was not used: %s", html)
	}
	unsafe := bienvenue("awa@exemple.test")
	unsafe.Cle = "canva-escaped"
	unsafe.Donnees = DonneesBienvenue{Prenom: `<script>alert(1)</script>`}
	id, err := envoyeur.Enqueue(ctx, db, unsafe)
	if err != nil {
		t.Fatal(err)
	}
	var escapedHTML string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE id=?`, id).Scan(&escapedHTML); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(escapedHTML, `<script>`) || !strings.Contains(escapedHTML, `&lt;script&gt;`) {
		t.Fatalf("Canva template did not escape dynamic HTML values: %s", escapedHTML)
	}

	const nextDraftHTML = `<p>UNPUBLISHED {{.FirstName}}</p>`
	if _, err := db.Exec(`UPDATE email_templates SET version=3,html_content=?,text_content=? WHERE id=?`,
		nextDraftHTML, "UNPUBLISHED {{.FirstName}}", templateID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO email_template_versions
		(id,template_id,version,design_json,html_content,text_content)
		VALUES(?,?,3,'{}',?,?)`, "version-3", templateID, nextDraftHTML, "UNPUBLISHED {{.FirstName}}"); err != nil {
		t.Fatal(err)
	}
	if html := queueAndRead("canva-old-published"); !strings.Contains(html, "CANVA Awa / ROSERA") ||
		strings.Contains(html, "UNPUBLISHED") {
		t.Fatalf("an imported draft replaced the published version before publication: %s", html)
	}

	if _, err := db.Exec(`UPDATE email_templates SET is_active=0 WHERE id=?`, templateID); err != nil {
		t.Fatal(err)
	}
	if html := queueAndRead("canva-disabled"); strings.Contains(html, "CANVA") {
		t.Fatal("disabled Canva override continued to affect transactional email")
	}
}

func TestConfidentialResetEmailIsEncryptedAtRestAndDecryptedForDelivery(t *testing.T) {
	envoyeur, transporteur, db := banc(t)
	ctx := context.Background()
	message := Message{
		Cle:            "mot-de-passe-oublie:reset-id",
		Gabarit:        "mot-de-passe-oublie",
		A:              "awa@exemple.test",
		Objet:          "Réinitialiser votre mot de passe",
		Transactionnel: true,
		Confidentiel:   true,
		Donnees: DonneesSecurite{
			Prenom:      "Awa",
			Titre:       "Nouveau mot de passe",
			ActionURL:   "https://rosera.test/mot-de-passe/nouveau#jeton=secret-token",
			ActionLabel: "Choisir un mot de passe",
		},
	}
	renduAttendu, err := envoyeur.Rendre(message)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, message); err != nil {
		t.Fatal(err)
	}

	var stockeHTML, stockeTexte string
	if err := db.QueryRow(`SELECT html,text FROM email_outbox WHERE template='mot-de-passe-oublie'`).
		Scan(&stockeHTML, &stockeTexte); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(stockeHTML, "secret-token") || strings.Contains(stockeTexte, "secret-token") {
		t.Fatal("le jeton de réinitialisation est lisible dans la file d'attente")
	}

	partis, err := envoyeur.Tour(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if partis != 1 || transporteur.compte() != 1 {
		t.Fatalf("partis=%d envois=%d", partis, transporteur.compte())
	}
	if transporteur.envois[0].HTML != renduAttendu.HTML || transporteur.envois[0].Texte != renduAttendu.Texte {
		t.Fatal("le contenu confidentiel n'a pas été déchiffré avant l'envoi")
	}
}

func TestConfidentialEmailRequiresAProductionEncryptionKey(t *testing.T) {
	envoyeur, _, db := banc(t)
	envoyeur.secret = nil
	message := bienvenue("awa@exemple.test")
	message.Confidentiel = true
	if _, err := envoyeur.Enqueue(context.Background(), envoyeur.db, message); err == nil {
		t.Fatal("un e-mail confidentiel a été mis en file sans clé")
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("%d e-mails confidentiels ont été conservés sans chiffrement", count)
	}
}

func TestJournalTransportDoesNotReportMissingProviderAsSent(t *testing.T) {
	_, err := (Journal{}).Envoyer(context.Background(), Envoi{
		A: "awa@exemple.test", Objet: "Réinitialiser votre mot de passe",
	})
	var refusal *ErreurFournisseur
	if !errors.As(err, &refusal) || !refusal.Definitif {
		t.Fatalf("erreur fournisseur = %v, une absence de fournisseur doit être explicite et définitive", err)
	}
}

func TestDefaultShopURLIsPublic(t *testing.T) {
	t.Setenv("SHOP_URL", "")
	t.Setenv("MAIL_API_URL", "")
	t.Setenv("MAIL_ASSETS_URL", "")
	if got := BoutiqueDepuisEnv().SiteURL; got != "https://rosera-by-skignas.web.app" {
		t.Fatalf("URL de boutique par défaut = %q", got)
	}
}

// Le message doit partir une fois, et une seule, quoi qu'il arrive en amont.
func TestSameKeyIsQueuedOnce(t *testing.T) {
	envoyeur, transporteur, _ := banc(t)
	ctx := context.Background()

	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	_, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test"))
	if !errors.Is(err, ErrDejaEnFile) {
		t.Fatalf("second dépôt = %v, want ErrDejaEnFile", err)
	}
	if _, err := envoyeur.Tour(ctx); err != nil {
		t.Fatal(err)
	}
	if transporteur.compte() != 1 {
		t.Fatalf("%d envois pour une seule clé", transporteur.compte())
	}
}

// Une panne passagère ne doit rien perdre : le message repart plus tard.
func TestTemporaryFailureIsRetriedLater(t *testing.T) {
	envoyeur, transporteur, db := banc(t)
	ctx := context.Background()
	transporteur.erreurs = []error{&ErreurFournisseur{Statut: 503, Message: "service indisponible"}}

	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	if partis, _ := envoyeur.Tour(ctx); partis != 0 {
		t.Fatalf("l'envoi aurait dû échouer")
	}

	var statut string
	var tentatives int
	if err := db.QueryRow(`SELECT status, attempts FROM email_outbox`).Scan(&statut, &tentatives); err != nil {
		t.Fatal(err)
	}
	if statut != StatutEnAttente || tentatives != 1 {
		t.Fatalf("statut=%s tentatives=%d, want en-attente/1", statut, tentatives)
	}

	// La reprise est datée dans le futur : le tour suivant ne doit rien voir.
	if partis, _ := envoyeur.Tour(ctx); partis != 0 {
		t.Fatalf("la reprise est partie trop tôt")
	}

	// Une fois l'heure venue, le message repart.
	if _, err := db.Exec(`UPDATE email_outbox SET next_attempt_at=?`,
		time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	if partis, _ := envoyeur.Tour(ctx); partis != 1 {
		t.Fatalf("la reprise n'est pas partie")
	}
}

// Un refus définitif ne se réessaie pas : insister abîme la réputation du
// domaine, et donc la distribution du courrier des autres clientes.
func TestPermanentRefusalIsNotRetried(t *testing.T) {
	envoyeur, transporteur, db := banc(t)
	ctx := context.Background()
	transporteur.erreurs = []error{&ErreurFournisseur{Statut: 422, Message: "adresse invalide", Definitif: true}}

	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	if _, err := envoyeur.Tour(ctx); err != nil {
		t.Fatal(err)
	}

	var statut string
	if err := db.QueryRow(`SELECT status FROM email_outbox`).Scan(&statut); err != nil {
		t.Fatal(err)
	}
	if statut != StatutAbandonne {
		t.Fatalf("statut=%s, want abandonne", statut)
	}
	if _, err := db.Exec(`UPDATE email_outbox SET next_attempt_at=?`,
		time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	if partis, _ := envoyeur.Tour(ctx); partis != 0 || transporteur.compte() != 1 {
		t.Fatalf("un message abandonné est reparti")
	}
}

func TestBouncedAddressStopsReceivingAnything(t *testing.T) {
	envoyeur, transporteur, _ := banc(t)
	ctx := context.Background()
	if err := envoyeur.Supprimer(ctx, "awa@exemple.test", "rebond", "boîte inconnue"); err != nil {
		t.Fatal(err)
	}
	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	if _, err := envoyeur.Tour(ctx); err != nil {
		t.Fatal(err)
	}
	if transporteur.compte() != 0 {
		t.Fatalf("un message est parti vers une adresse qui a rebondi")
	}
}

// Un désabonnement aux nouveautés n'arrête pas les messages du compte : une
// cliente qui a quitté la lettre attend quand même sa confirmation.
func TestUnsubscribeKeepsTransactionalMail(t *testing.T) {
	envoyeur, transporteur, _ := banc(t)
	ctx := context.Background()
	if err := envoyeur.Supprimer(ctx, "awa@exemple.test", "desabonnement", ""); err != nil {
		t.Fatal(err)
	}

	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, bienvenue("awa@exemple.test")); err != nil {
		t.Fatal(err)
	}
	lettre := bienvenue("awa@exemple.test")
	lettre.Cle = "nouveautes:decembre"
	lettre.Transactionnel = false
	if _, err := envoyeur.Enqueue(ctx, envoyeur.db, lettre); err != nil {
		t.Fatal(err)
	}

	if _, err := envoyeur.Tour(ctx); err != nil {
		t.Fatal(err)
	}
	if transporteur.compte() != 1 {
		t.Fatalf("%d envois, want 1 (le transactionnel seulement)", transporteur.compte())
	}
	if !transporteur.envois[0].Transactionnel {
		t.Fatalf("c'est la lettre d'information qui est partie")
	}
}

func TestUnsubscribeLinkCannotBeForged(t *testing.T) {
	envoyeur, _, _ := banc(t)
	lien := envoyeur.LienDesabonnement("awa@exemple.test")
	if !strings.Contains(lien, "signature=") {
		t.Fatalf("lien sans signature: %s", lien)
	}

	// La signature d'une adresse ne vaut que pour elle : sans cela, un seul
	// lien capté permettrait de désabonner toute la clientèle.
	signature := lien[strings.Index(lien, "signature=")+len("signature="):]
	if envoyeur.VerifierDesabonnement("autre@exemple.test", signature) {
		t.Fatal("une signature sert pour une autre adresse")
	}
	if envoyeur.VerifierDesabonnement("awa@exemple.test", "bidon") {
		t.Fatal("une signature inventée est acceptée")
	}
	if !envoyeur.VerifierDesabonnement("awa@exemple.test", signature) {
		t.Fatal("la signature légitime est refusée")
	}
}

// Le transporteur Resend doit parler le dialecte attendu par l'API.
func TestResendSendsTheExpectedRequest(t *testing.T) {
	var recu struct {
		corps  string
		entete string
	}
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lu := make([]byte, 1<<16)
		n, _ := r.Body.Read(lu)
		recu.corps = string(lu[:n])
		recu.entete = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"re_123"}`))
	}))
	defer serveur.Close()

	client := NouveauResend("cle-de-test")
	client.url = serveur.URL
	id, err := client.Envoyer(context.Background(), Envoi{
		De: "ROSERA <bonjour@rosera.test>", A: "awa@exemple.test",
		Objet: "Bonjour", HTML: "<p>Bonjour</p>", Texte: "Bonjour",
		Desabonnement: "https://rosera.test/stop",
	})
	if err != nil {
		t.Fatal(err)
	}
	if id != "re_123" {
		t.Fatalf("id=%q", id)
	}
	if recu.entete != "Bearer cle-de-test" {
		t.Fatalf("en-tête d'authentification = %q", recu.entete)
	}
	for _, attendu := range []string{`"from"`, `"to"`, `"html"`, `"text"`, "List-Unsubscribe"} {
		if !strings.Contains(recu.corps, attendu) {
			t.Fatalf("le corps ne porte pas %q: %s", attendu, recu.corps)
		}
	}
}

func TestProviderRefusalIsClassified(t *testing.T) {
	for _, cas := range []struct {
		statut    int
		definitif bool
	}{{400, true}, {422, true}, {429, false}, {408, false}, {500, false}, {503, false}} {
		serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(cas.statut)
			_, _ = w.Write([]byte(`{"message":"non"}`))
		}))
		client := NouveauResend("cle")
		client.url = serveur.URL
		_, err := client.Envoyer(context.Background(), Envoi{A: "a@b.test"})
		serveur.Close()

		var refus *ErreurFournisseur
		if !errors.As(err, &refus) {
			t.Fatalf("statut %d: erreur inattendue %v", cas.statut, err)
		}
		if refus.Definitif != cas.definitif {
			t.Fatalf("statut %d: définitif=%v, want %v", cas.statut, refus.Definitif, cas.definitif)
		}
	}
}

// Les visuels doivent devenir des adresses absolues : un client de messagerie
// les ouvre depuis n'importe où, des semaines plus tard, et un chemin relatif
// n'y mène nulle part.
func TestImagesBecomeAbsoluteURLs(t *testing.T) {
	envoyeur, _, _ := banc(t)
	envoyeur.boutique.AssetsURL = "https://rosera.test"
	envoyeur.boutique.Logo = "/imgs/mail/logo.png"

	message := bienvenue("awa@exemple.test")
	donnees := message.Donnees.(DonneesBienvenue)
	donnees.Image = "/imgs/mail/accueil.jpg"
	donnees.Images = map[string]string{
		"univers":    "/imgs/mail/univers.jpg",
		"collection": "/imgs/mail/collection.jpg",
	}
	message.Donnees = donnees

	rendu, err := envoyeur.Rendre(message)
	if err != nil {
		t.Fatal(err)
	}
	for _, attendue := range []string{
		"https://rosera.test/imgs/mail/accueil.jpg",
		"https://rosera.test/imgs/mail/univers.jpg",
		"https://rosera.test/imgs/mail/collection.jpg",
	} {
		if !strings.Contains(rendu.HTML, `src="`+attendue+`"`) {
			t.Fatalf("%s n'est pas servie en adresse absolue", attendue)
		}
	}
	// Le logo de l'en-tête suit la même règle, et porte le nom de la boutique
	// en texte de remplacement : un destinataire qui bloque les images doit
	// voir qui lui écrit.
	if !strings.Contains(rendu.HTML, `src="https://rosera.test/imgs/mail/logo.png"`) {
		t.Fatalf("le logo n'est pas servi en adresse absolue")
	}
	if !strings.Contains(rendu.HTML, `alt="ROSERA"`) {
		t.Fatalf("le logo doit porter le nom de la boutique en alt")
	}

	// Le titre reste du texte, jamais incrusté dans l'image : la plupart des
	// clients bloquent les images, et le message doit rester lisible.
	if !strings.Contains(rendu.HTML, "Bienvenue chez ROSERA") {
		t.Fatalf("le titre doit rester du texte")
	}

	// Et sans visuel, chaque bloc disparaît en entier plutôt que de laisser
	// un cadre vide ou une bande de fond orpheline.
	sansImage, err := envoyeur.Rendre(bienvenue("awa@exemple.test"))
	if err != nil {
		t.Fatal(err)
	}
	for _, absente := range []string{"accueil.jpg", "univers.jpg", "collection.jpg"} {
		if strings.Contains(sansImage.HTML, absente) {
			t.Fatalf("%s est affichée alors qu'aucun visuel n'est fourni", absente)
		}
	}
	// Le logo, lui, tient de la boutique et non du message : il reste.
	if !strings.Contains(sansImage.HTML, "logo.png") {
		t.Fatalf("l'en-tête perd son logo quand le message n'a pas de visuel")
	}
	if strings.Contains(sansImage.HTML, "nos sillages") {
		t.Fatalf("le titre d'une section sans visuel reste affiché")
	}
	if !strings.Contains(sansImage.HTML, "Bienvenue chez ROSERA") {
		t.Fatalf("le repli sans image perd le titre du message")
	}
}

// Le texte de remplacement du logo doit rester lisible.
//
// Les images sont bloquées par défaut chez beaucoup de clients de
// messagerie: c'est alors l'attribut alt qui s'affiche, dans la boîte de
// 38 px du logo. Héritant de l'interlettrage de 2,6 px de l'en-tête, le
// nom de la boutique y était coupé — « ROS » au lieu de « ROSERA ».
func TestTheLogoAltTextFitsItsBoxWhenImagesAreBlocked(t *testing.T) {
	envoyeur := Nouveau(nil, Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.ci", AssetsURL: "https://rosera.ci",
		Logo: "/imgs/mail/logo.png",
	}, Journal{}, nil)
	rendu, err := envoyeur.Rendre(Message{
		Gabarit: "bienvenue", A: "awa@example.test", Objet: "Essai", Transactionnel: true,
		Donnees: DonneesBienvenue{Prenom: "Awa", Titre: "Bienvenue"},
	})
	if err != nil {
		t.Fatal(err)
	}
	// L'image porte ses propres styles de texte, et pas ceux du lien.
	for _, attendu := range []string{`letter-spacing:0`, `font-size:8px`, `line-height:38px`} {
		if !strings.Contains(rendu.HTML, attendu) {
			t.Errorf("le logo ne porte pas %q: le texte de remplacement sera coupé", attendu)
		}
	}
	if !strings.Contains(rendu.HTML, `alt="ROSERA"`) {
		t.Error("le logo ne porte pas le nom de la boutique en texte de remplacement")
	}
}
