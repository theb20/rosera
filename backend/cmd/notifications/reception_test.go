package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const cleWebhookBrute = "cle-de-test-du-webhook"

var secretWebhook = "whsec_" + base64.StdEncoding.EncodeToString([]byte(cleWebhookBrute))

type recepteurEspion struct {
	recu   mailer.Recu
	erreur error
	lus    []string
}

func (r *recepteurEspion) Recevoir(_ context.Context, id string) (mailer.Recu, error) {
	r.lus = append(r.lus, id)
	return r.recu, r.erreur
}

func bancReception(t *testing.T, c reception) (*database.DB, http.Handler) {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	envoyeur := mailer.Nouveau(db.DB, mailer.Boutique{Nom: "ROSERA", SiteURL: "https://rosera.test"},
		mailer.Journal{}, []byte("secret-de-test-de-trente-deux-octets!!"))
	return db, webhookResend(db, envoyeur, secretWebhook, c)
}

func appelResend(handler http.Handler, corps string, signe bool) *httptest.ResponseRecorder {
	horodatage := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(cleWebhookBrute))
	mac.Write([]byte("msg_1." + horodatage + "." + corps))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if !signe {
		signature = base64.StdEncoding.EncodeToString([]byte("fausse"))
	}
	requete := httptest.NewRequest(http.MethodPost, webhookPath, strings.NewReader(corps))
	requete.Header.Set("svix-id", "msg_1")
	requete.Header.Set("svix-timestamp", horodatage)
	requete.Header.Set("svix-signature", "v1,"+signature)
	reponse := httptest.NewRecorder()
	handler.ServeHTTP(reponse, requete)
	return reponse
}

func compteFile(t *testing.T, db *database.DB) int {
	t.Helper()
	var compte int
	if err := db.QueryRow(`SELECT COUNT(*) FROM email_outbox`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	return compte
}

const courrierRecu = `{"type":"email.received","data":{"email_id":"recu-1",` +
	`"from":"awa@exemple.test","to":["contact@courrier.rosera.test"],"subject":"Ma commande"}}`

// Sans ce refus, n'importe qui ferait relayer du courrier par la boutique.
// Le corps n'est volontairement pas du JSON dans le second cas : un 400
// trahirait une lecture faite avant la vérification.
func TestReceptionRefuseUneSignatureInvalide(t *testing.T) {
	for _, corps := range []string{courrierRecu, `pas du json`} {
		espion := &recepteurEspion{}
		db, handler := bancReception(t, reception{recepteur: espion, vers: "maison@exemple.test"})
		if reponse := appelResend(handler, corps, false); reponse.Code != http.StatusForbidden {
			t.Fatalf("code %d, attendu 403", reponse.Code)
		}
		if len(espion.lus) != 0 || compteFile(t, db) != 0 {
			t.Fatal("un appel non signé a été traité")
		}
	}
}

func TestReceptionSansAdresseNEnvoieRien(t *testing.T) {
	t.Setenv("MAIL_INBOUND_FORWARD_TO", "")
	t.Setenv("RESEND_API_KEY", "")
	c := receptionDepuisEnv()
	espion := &recepteurEspion{}
	c.recepteur = espion
	db, handler := bancReception(t, c)
	if reponse := appelResend(handler, courrierRecu, true); reponse.Code != http.StatusNoContent {
		t.Fatalf("code %d, attendu 204", reponse.Code)
	}
	if len(espion.lus) != 0 || compteFile(t, db) != 0 {
		t.Fatal("un message est parti sans adresse configurée")
	}
}

// Le même événement est livré deux fois : Resend ne garantit pas l'unicité.
func TestReceptionMetEnFileAvecLaBonneReponse(t *testing.T) {
	var journal bytes.Buffer
	log.SetOutput(&journal)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	espion := &recepteurEspion{recu: mailer.Recu{
		De: "Awa Koné <awa@exemple.test>", Objet: "Ma\r\n commande",
		HTML: "<p>Où est mon colis&nbsp;?</p><p>Merci</p>", PiecesJointes: 2,
	}}
	db, handler := bancReception(t, reception{recepteur: espion, vers: "maison@exemple.test"})
	for range 2 {
		if reponse := appelResend(handler, courrierRecu, true); reponse.Code != http.StatusNoContent {
			t.Fatalf("code %d: %s", reponse.Code, reponse.Body.String())
		}
	}
	if compte := compteFile(t, db); compte != 1 {
		t.Fatalf("%d messages en file, attendu 1", compte)
	}
	if espion.lus[0] != "recu-1" {
		t.Fatalf("identifiant lu: %q", espion.lus[0])
	}
	var destinataire, objet, corpsHTML, texte, repondreA string
	if err := db.QueryRow(`SELECT recipient,subject,html,text,reply_to FROM email_outbox`).
		Scan(&destinataire, &objet, &corpsHTML, &texte, &repondreA); err != nil {
		t.Fatal(err)
	}
	if destinataire != "maison@exemple.test" || repondreA != "awa@exemple.test" || objet != "[ROSERA] Ma commande" {
		t.Fatalf("destinataire=%q réponse=%q objet=%q", destinataire, repondreA, objet)
	}
	if !strings.HasPrefix(corpsHTML, espion.recu.HTML) {
		t.Fatalf("le corps HTML a été altéré: %s", corpsHTML)
	}
	if strings.Contains(texte, "<p>") || strings.Contains(texte, "?Merci") || !strings.Contains(texte, "Où est mon colis") {
		t.Fatalf("version texte douteuse: %q", texte)
	}
	for _, corps := range []string{corpsHTML, texte} {
		if !strings.Contains(corps, "Pièces jointes non transmises : 2") {
			t.Fatal("les pièces jointes ont été omises en silence")
		}
	}
	for _, prive := range []string{"colis", "commande", "awa@"} {
		if strings.Contains(journal.String(), prive) {
			t.Fatalf("le journal porte du courrier de cliente: %s", journal.String())
		}
	}
}

// Un texte brut devient du HTML : ce qu'il contient ne doit pas s'y exécuter.
func TestReceptionEchappeUnMessageEnTexteSeul(t *testing.T) {
	rendu := corpsReexpedie(mailer.Recu{Texte: "Bonjour <script>x</script>"})
	if strings.Contains(rendu.HTML, "<script>") || rendu.Texte != "Bonjour <script>x</script>" {
		t.Fatalf("rendu inattendu: %+v", rendu)
	}
}

// Un échec doit se voir chez Resend, qui représentera l'appel.
func TestReceptionEchoueeDemandeUneReprise(t *testing.T) {
	for nom, cas := range map[string]struct {
		c      reception
		statut int
	}{
		"lecture impossible": {reception{recepteur: &recepteurEspion{erreur: errors.New("statut 500")}, vers: "maison@exemple.test"}, http.StatusBadGateway},
		"clé absente":        {reception{vers: "maison@exemple.test"}, http.StatusServiceUnavailable},
	} {
		t.Run(nom, func(t *testing.T) {
			db, handler := bancReception(t, cas.c)
			if reponse := appelResend(handler, courrierRecu, true); reponse.Code != cas.statut {
				t.Fatalf("code %d, attendu %d", reponse.Code, cas.statut)
			}
			if compteFile(t, db) != 0 {
				t.Fatal("un message vide a été mis en file")
			}
		})
	}
}

func TestReceptionNeBouclePasSurElleMeme(t *testing.T) {
	espion := &recepteurEspion{}
	db, handler := bancReception(t, reception{recepteur: espion, vers: "Contact@courrier.rosera.test"})
	if reponse := appelResend(handler, courrierRecu, true); reponse.Code != http.StatusNoContent {
		t.Fatalf("code %d", reponse.Code)
	}
	if len(espion.lus) != 0 || compteFile(t, db) != 0 {
		t.Fatal("le message repartirait vers le webhook")
	}
}
