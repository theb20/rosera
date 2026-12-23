package mailer

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResendLitUnMessageRecu(t *testing.T) {
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/emails/receiving/recu-1" || r.Header.Get("Authorization") != "Bearer cle-de-test" {
			t.Errorf("requête inattendue: %s %s", r.Method, r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"from":"Awa <awa@exemple.test>","subject":"Bonjour","html":"<p>Bonjour</p>","text":null,"attachments":[{"id":"a"}]}`))
	}))
	defer serveur.Close()
	client := NouveauResend("cle-de-test")
	client.url = serveur.URL + "/emails"
	recu, err := client.Recevoir(context.Background(), "recu-1")
	if err != nil {
		t.Fatal(err)
	}
	if recu != (Recu{De: "Awa <awa@exemple.test>", Objet: "Bonjour", HTML: "<p>Bonjour</p>", PiecesJointes: 1}) {
		t.Fatalf("message mal lu: %+v", recu)
	}
}

// L'erreur part au journal : elle ne doit rien citer de la réponse.
func TestUnRefusDeLectureNeCitePasLaReponse(t *testing.T) {
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"message":"contenu privé"}`))
	}))
	defer serveur.Close()
	client := NouveauResend("cle-de-test")
	client.url = serveur.URL
	if _, err := client.Recevoir(context.Background(), "recu-1"); err == nil || strings.Contains(err.Error(), "privé") {
		t.Fatalf("erreur inattendue: %v", err)
	}
}

// L'adresse de réponse doit survivre à la file et arriver au fournisseur :
// perdue en route, la maison répondrait à sa propre boutique.
func TestLAdresseDeReponseTraverseLaFile(t *testing.T) {
	var corps string
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lu, _ := io.ReadAll(r.Body)
		corps = string(lu)
		_, _ = w.Write([]byte(`{"id":"re_1"}`))
	}))
	defer serveur.Close()
	envoyeur, _, db := banc(t)
	client := NouveauResend("cle-de-test")
	client.url = serveur.URL
	envoyeur.transporteur = client

	message := bienvenue("maison@exemple.test")
	message.RepondreA = "awa@exemple.test"
	if _, err := envoyeur.Enqueue(context.Background(), db, message); err != nil {
		t.Fatal(err)
	}
	if partis, err := envoyeur.Tour(context.Background()); err != nil || partis != 1 {
		t.Fatalf("partis=%d err=%v", partis, err)
	}
	if !strings.Contains(corps, `"reply_to":"awa@exemple.test"`) {
		t.Fatal("l'adresse de réponse n'est pas partie")
	}
}
