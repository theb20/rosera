package geniuspay

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func clientVers(t *testing.T, gestionnaire http.HandlerFunc) *Client {
	t.Helper()
	serveur := httptest.NewServer(gestionnaire)
	t.Cleanup(serveur.Close)
	return Nouveau(Configuration{
		URL:         serveur.URL,
		ClePublique: "pk_sandbox_cle",
		CleSecrete:  "sk_sandbox_secret",
		Devise:      "XOF",
		Delai:       2 * time.Second,
	})
}

func TestUneCreationAboutieRendLaReferenceEtLURL(t *testing.T) {
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"success":true,"data":{
			"reference":"MTX-A1B2C3D4E5","status":"pending","amount":15000,
			"checkout_url":"https://geniuspay.ci/pay/MTX-A1B2C3D4E5",
			"environment":"sandbox"}}`))
	})
	p, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 15000,
	})
	if err != nil {
		t.Fatalf("erreur: %v", err)
	}
	if p.Reference != "MTX-A1B2C3D4E5" {
		t.Errorf("reference = %q", p.Reference)
	}
	if p.URLAPayer() != "https://geniuspay.ci/pay/MTX-A1B2C3D4E5" {
		t.Errorf("url = %q", p.URLAPayer())
	}
}

func TestLesClesPartentEnEnteteEtJamaisDansLURL(t *testing.T) {
	// Une clé dans l'URL finit dans les journaux d'accès de tout ce qui se
	// trouve sur le chemin. C'est exactement le défaut qu'on a constaté
	// chez Jasmin; on ne le refait pas ici.
	var vuURL, vuCle, vuSecret string
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		vuURL = r.URL.String()
		vuCle = r.Header.Get("X-API-Key")
		vuSecret = r.Header.Get("X-API-Secret")
		_, _ = w.Write([]byte(`{"success":true,"data":{"reference":"MTX-1","status":"pending"}}`))
	})
	if _, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 1000,
	}); err != nil {
		t.Fatalf("erreur: %v", err)
	}
	if vuCle != "pk_sandbox_cle" || vuSecret != "sk_sandbox_secret" {
		t.Errorf("en-têtes d'authentification absents: %q / %q", vuCle, vuSecret)
	}
	if strings.Contains(vuURL, "sk_") || strings.Contains(vuURL, "pk_") {
		t.Errorf("une clé figure dans l'URL: %q", vuURL)
	}
}

func TestLeMontantPartEnFrancsEntiersSansCentimes(t *testing.T) {
	// Rosera stocke 16000 pour 16 000 F CFA, et GeniusPay attend l'unité
	// majeure. Une conversion en centimes multiplierait par 100 tout ce
	// que paie le client.
	var corps string
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		corps = string(b)
		_, _ = w.Write([]byte(`{"success":true,"data":{"reference":"MTX-1","status":"pending"}}`))
	})
	if _, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 16000,
	}); err != nil {
		t.Fatalf("erreur: %v", err)
	}
	if !strings.Contains(corps, `"amount":16000`) {
		t.Errorf("montant envoyé incorrect, corps = %s", corps)
	}
	if strings.Contains(corps, "1600000") {
		t.Error("le montant a été converti en centimes")
	}
}

func TestNotreIdentifiantVoyageDansLesMetadonnees(t *testing.T) {
	// GeniusPay ne déduplique rien. Notre identifiant d'intention est le
	// seul fil qui permette de retrouver un paiement dont la réponse s'est
	// perdue: s'il ne part pas, l'idempotence est aveugle.
	var corps string
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		corps = string(b)
		_, _ = w.Write([]byte(`{"success":true,"data":{"reference":"MTX-1","status":"pending"}}`))
	})
	if _, err := client.Creer(context.Background(), Demande{
		Reference: "pi_abc", NumeroOrdre: "RO-77", Montant: 1000,
	}); err != nil {
		t.Fatalf("erreur: %v", err)
	}
	if !strings.Contains(corps, `"intent_id":"pi_abc"`) {
		t.Errorf("intent_id absent des métadonnées: %s", corps)
	}
	if !strings.Contains(corps, `"order_id":"RO-77"`) {
		t.Errorf("order_id absent des métadonnées: %s", corps)
	}
}

func TestUneCreationNEstJamaisRejouee(t *testing.T) {
	// Le point capital. GeniusPay n'offrant aucune idempotence, un réessai
	// automatique de la création peut débiter deux fois.
	appels := 0
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		appels++
		w.WriteHeader(http.StatusBadGateway)
	})
	_, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 1000,
	})
	if err == nil {
		t.Fatal("une passerelle en panne devrait rendre une erreur")
	}
	if appels != 1 {
		t.Fatalf("la création a été tentée %d fois: elle ne doit l'être "+
			"qu'une seule, sous peine de double débit", appels)
	}
}

func TestUnMontantSousLeMinimumNePartMemePas(t *testing.T) {
	appels := 0
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) { appels++ })
	_, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 199,
	})
	var e Erreur
	if !errors.As(err, &e) || e.CodeErreur != CodeParametre {
		t.Fatalf("erreur = %v, attendu %q", err, CodeParametre)
	}
	if appels != 0 {
		t.Error("la passerelle a été appelée pour un montant invalide")
	}
}

func TestChaqueCodeDErreurTombeSurLeBon(t *testing.T) {
	cas := []struct {
		http   int
		code   string
		attend string
	}{
		{401, "MISSING_API_KEY", CodeIdentifiants},
		{401, "INVALID_API_KEY", CodeIdentifiants},
		{403, "MERCHANT_INACTIVE", CodeCompte},
		{404, "TRANSACTION_NOT_FOUND", CodeIntrouvable},
		{422, "VALIDATION_ERROR", CodeParametre},
		{400, "PAYMENT_INIT_FAILED", CodeRefus},
		{404, "COUNTRY_NOT_SUPPORTED", CodePays},
		{500, "", CodeInjoignable},
		{429, "", CodeInjoignable},
	}
	for _, c := range cas {
		client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.http)
			if c.code != "" {
				_, _ = w.Write([]byte(`{"success":false,"error":{"code":"` + c.code + `","message":"m"}}`))
			}
		})
		_, err := client.Lire(context.Background(), "MTX-1")
		var e Erreur
		if !errors.As(err, &e) {
			t.Errorf("%d/%s: erreur = %v", c.http, c.code, err)
			continue
		}
		if e.CodeErreur != c.attend {
			t.Errorf("%d/%s: code = %q, attendu %q", c.http, c.code, e.CodeErreur, c.attend)
		}
	}
}

func TestUneCleNeRessortJamaisDUneErreur(t *testing.T) {
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"success":false,"error":{"code":"VALIDATION_ERROR",
			"message":"bad key sk_sandbox_secret and pk_sandbox_cle"}}`))
	})
	_, err := client.Lire(context.Background(), "MTX-1")
	var e Erreur
	if !errors.As(err, &e) {
		t.Fatalf("erreur = %v", err)
	}
	if strings.Contains(e.Technique, "sk_sandbox_secret") ||
		strings.Contains(e.Technique, "pk_sandbox_cle") {
		t.Errorf("une clé survit dans le détail technique: %q", e.Technique)
	}
	if strings.Contains(e.Lisible, "sk_") {
		t.Errorf("une clé survit dans le message rendu au client: %q", e.Lisible)
	}
}

func TestSeulCompletedVautEncaissement(t *testing.T) {
	// Tout l'argent de la boutique tient à cette fonction.
	for _, statut := range []string{"completed", "COMPLETED", " completed "} {
		if !Acquis(statut) {
			t.Errorf("%q devrait valoir encaissement", statut)
		}
	}
	for _, statut := range []string{
		"pending", "processing", "failed", "cancelled", "refunded",
		"expired", "", "paid", "success", "ok", "nimporte-quoi",
	} {
		if Acquis(statut) {
			t.Errorf("%q ne doit PAS valoir encaissement", statut)
		}
	}
}

func TestUnStatutInconnuNEstJamaisDefinitif(t *testing.T) {
	// La documentation donne trois listes de statuts différentes. Clore un
	// paiement sur un statut qu'on ne connaît pas, c'est perdre de l'argent
	// ou en réclamer deux fois.
	for _, statut := range []string{"completed", "failed", "cancelled", "refunded", "expired"} {
		if !Definitif(statut) {
			t.Errorf("%q devrait être définitif", statut)
		}
	}
	for _, statut := range []string{"pending", "processing", "", "on_hold", "disputed"} {
		if Definitif(statut) {
			t.Errorf("%q ne doit pas être traité comme définitif", statut)
		}
	}
}

func TestSansClesAucunAppelNEstTente(t *testing.T) {
	client := Nouveau(Configuration{URL: "http://127.0.0.1:1", ModeTest: true})
	_, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 5000,
	})
	var e Erreur
	if !errors.As(err, &e) || e.CodeErreur != CodeNonConfigure {
		t.Fatalf("erreur = %v, attendu %q", err, CodeNonConfigure)
	}
}

func TestUnMelangeDEssaiEtDeReelEstRefuse(t *testing.T) {
	// Il n'y a pas d'hôte d'essai chez GeniusPay: seul le préfixe des clés
	// sépare l'essai de l'argent réel. Le mélange doit être une erreur
	// franche, pas une surprise sur un relevé.
	melange := Configuration{
		URL: URLParDefaut, ClePublique: "pk_sandbox_a", CleSecrete: "sk_live_b",
	}
	if err := melange.Verifier(); err == nil {
		t.Error("une clé publique d'essai avec une clé secrète réelle est acceptée")
	}

	secretEnPublic := Configuration{
		URL: URLParDefaut, ClePublique: "sk_live_a", CleSecrete: "sk_live_a",
	}
	if err := secretEnPublic.Verifier(); err == nil {
		t.Error("une clé secrète placée dans le champ public est acceptée")
	}

	bon := Configuration{
		URL: URLParDefaut, ClePublique: "pk_live_a", CleSecrete: "sk_live_b",
	}
	if err := bon.Verifier(); err != nil {
		t.Errorf("une configuration correcte est refusée: %v", err)
	}
}

func TestUneCreationSansReferenceEstUneErreur(t *testing.T) {
	// Sans référence on ne pourra plus jamais retrouver ce paiement: il
	// vaut mieux une erreur franche qu'une intention orpheline.
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"success":true,"data":{"status":"pending"}}`))
	})
	_, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-1", Montant: 1000,
	})
	var e Erreur
	if !errors.As(err, &e) || e.CodeErreur != CodeInattendu {
		t.Fatalf("erreur = %v, attendu %q", err, CodeInattendu)
	}
}

func TestLExpurgationMasqueToutesLesClesEtSArrete(t *testing.T) {
	// Ce test est né d'un blocage réel: la première version d'expurger
	// réinsérait le préfixe puis repartait du début du texte, donc le
	// retrouvait indéfiniment. En production, toute erreur du prestataire
	// citant une clé aurait figé la requête. Le `timeout` du paquet de
	// test suffit à faire échouer une récidive, mais on vérifie aussi que
	// TOUTES les clés sont masquées, et pas seulement la première.
	texte := "cle sk_live_AAA111 puis pk_live_BBB222 puis sk_live_CCC333 " +
		"et le secret whsec_DDD444 pour finir"
	masque := expurger(texte)

	for _, secret := range []string{"AAA111", "BBB222", "CCC333", "DDD444"} {
		if strings.Contains(masque, secret) {
			t.Errorf("%q survit dans %q", secret, masque)
		}
	}
	if strings.Count(masque, "[masqué]") != 4 {
		t.Errorf("4 masquages attendus, obtenu %d dans %q",
			strings.Count(masque, "[masqué]"), masque)
	}
	// Le préfixe reste lisible: savoir quelle sorte de clé a fuité est
	// utile au diagnostic, et ne révèle rien.
	if !strings.Contains(masque, "sk_live_[masqué]") {
		t.Errorf("le préfixe devrait rester lisible: %q", masque)
	}
}

func TestUnTexteSansCleTraverseIntact(t *testing.T) {
	texte := "le prestataire a refusé le montant"
	if got := expurger(texte); got != texte {
		t.Errorf("expurger a modifié un texte sans secret: %q", got)
	}
}

func TestLesAdressesDeRetourPortentLeNumeroDeCommande(t *testing.T) {
	// La page de confirmation lit le numéro dans « ?commande= » et n'a aucun
	// autre moyen de savoir quoi afficher. Une adresse de retour nue renvoie
	// donc sur une page vide une cliente qui vient de payer.
	var corps string
	client := clientVers(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		corps = string(b)
		_, _ = w.Write([]byte(`{"success":true,"data":{"reference":"MTX-1","status":"pending"}}`))
	})
	client.config.URLSucces = "https://rosera-by-skignas.web.app/commande/confirmation"
	client.config.URLEchec = "https://rosera-by-skignas.web.app/commande/confirmation"
	if _, err := client.Creer(context.Background(), Demande{
		Reference: "pi_1", NumeroOrdre: "RO-77", Montant: 15000,
	}); err != nil {
		t.Fatalf("erreur: %v", err)
	}
	attendu := `https://rosera-by-skignas.web.app/commande/confirmation?commande=RO-77`
	if !strings.Contains(corps, `"success_url":"`+attendu+`"`) {
		t.Errorf("success_url sans numéro de commande: %s", corps)
	}
	if !strings.Contains(corps, `"error_url":"`+attendu+`"`) {
		t.Errorf("error_url sans numéro de commande: %s", corps)
	}
}

func TestLeNumeroDeCommandeSAjouteSansEcraserLaRequeteExistante(t *testing.T) {
	// Une adresse de retour peut déjà porter ses propres paramètres — une
	// source de campagne, un drapeau de langue. Les perdre changerait la
	// page sur laquelle la cliente revient.
	got := retourAvecCommande("https://exemple.test/retour?lang=fr", "RO-9")
	adresse, err := url.Parse(got)
	if err != nil {
		t.Fatalf("adresse illisible: %v", err)
	}
	if adresse.Query().Get("lang") != "fr" {
		t.Errorf("paramètre existant perdu: %q", got)
	}
	if adresse.Query().Get("commande") != "RO-9" {
		t.Errorf("numéro de commande absent: %q", got)
	}
}

func TestSansNumeroOuSansAdresseLeRetourResteIntact(t *testing.T) {
	// Deux cas qui ne doivent surtout pas fabriquer « ?commande= » vide:
	// GeniusPay recevrait une adresse que la page lirait comme un numéro.
	if got := retourAvecCommande("https://exemple.test/retour", ""); got != "https://exemple.test/retour" {
		t.Errorf("sans numéro, adresse modifiée: %q", got)
	}
	if got := retourAvecCommande("", "RO-9"); got != "" {
		t.Errorf("sans adresse, retour fabriqué: %q", got)
	}
}
