package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/geniuspay"
)

func lireAdmin[T any](t *testing.T, mux http.Handler, chemin string) T {
	t.Helper()
	requete := httptest.NewRequest(http.MethodGet, chemin, nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("%s: %d %s", chemin, reponse.Code, reponse.Body.String())
	}
	var charge T
	if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
		t.Fatalf("%s: réponse illisible: %v", chemin, err)
	}
	return charge
}

func TestLeBackOfficeDuPaiementEstReserveALAdministration(t *testing.T) {
	_, mux := setupOrderAPI(t, &faussePasserelle{})
	for _, chemin := range []string{
		"/v1/orders/paiements/status",
		"/v1/orders/paiements/intentions",
		"/v1/orders/paiements/rappels",
	} {
		requete := httptest.NewRequest(http.MethodGet, chemin, nil)
		reponse := httptest.NewRecorder()
		mux.ServeHTTP(reponse, requete)
		if reponse.Code != http.StatusUnauthorized {
			t.Errorf("%s sans session: %d, attendu 401", chemin, reponse.Code)
		}
	}
}

func TestLEtatNeLivreNiCleNiSecret(t *testing.T) {
	// Une clé affichée sur un écran est une clé qui finit dans une capture
	// d'écran. L'état dit ce qui est branché, jamais avec quoi.
	_, mux := setupOrderAPI(t, &faussePasserelle{})
	requete := httptest.NewRequest(http.MethodGet, "/v1/orders/paiements/status", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)

	corps := reponse.Body.String()
	for _, interdit := range []string{"pk_sandbox_", "sk_sandbox_", "pk_live_", "sk_live_", "whsec_", "geniuspay.ci"} {
		if strings.Contains(corps, interdit) {
			t.Errorf("l'état livre %q: %s", interdit, corps)
		}
	}

	etat := lireAdmin[EtatPaiementEnLigne](t, mux, "/v1/orders/paiements/status")
	if !etat.Actif {
		t.Error("la passerelle d'essai devrait être annoncée active")
	}
	if !etat.Sandbox {
		t.Error("des clés pk_sandbox_ devraient être annoncées comme essai")
	}
	if !etat.WebhookConfigure {
		t.Error("le secret de webhook est présent et devrait être annoncé")
	}
}

func TestLEtatSignaleLeModeReel(t *testing.T) {
	// GeniusPay n'ayant pas d'hôte d'essai, seul le préfixe des clés sépare
	// l'essai du réel : l'écran doit le dire, c'est le piège le plus cher.
	_, mux := setupOrderAPI(t, &passerelleReelle{})
	etat := lireAdmin[EtatPaiementEnLigne](t, mux, "/v1/orders/paiements/status")
	if etat.Sandbox {
		t.Fatal("des clés pk_live_ ne sont pas un bac à sable")
	}
	if etat.Avertissement != "mode-reel" {
		t.Errorf("avertissement = %q, attendu mode-reel", etat.Avertissement)
	}
}

func TestLEtatSignaleUnWebhookNonConfigure(t *testing.T) {
	// Sans secret, tous les rappels sont refusés : les encaissements
	// n'arrivent plus que par la réconciliation, avec son retard.
	_, mux := setupOrderAPI(t, &passerelleSansWebhook{})
	etat := lireAdmin[EtatPaiementEnLigne](t, mux, "/v1/orders/paiements/status")
	if etat.Avertissement != "webhook-absent" {
		t.Errorf("avertissement = %q, attendu webhook-absent", etat.Avertissement)
	}
}

func TestLaListeDesTentativesDistingueAbouteEtEncaisse(t *testing.T) {
	// Le cas qui justifie cet écran : une tentative « aboutie » dont rien
	// n'est entré au registre. C'est exactement ce qu'un montant divergent
	// produit, et il faut pouvoir le voir.
	passerelle := &faussePasserelle{
		lire: func(reference string) (geniuspay.Paiement, error) {
			return geniuspay.Paiement{
				Reference: reference, Statut: geniuspay.StatutAbouti, Montant: 100, Devise: "XOF",
			}, nil
		},
	}
	_, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	if reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total)); reponse.Code != http.StatusOK {
		t.Fatalf("rappel: %d %s", reponse.Code, reponse.Body.String())
	}

	page := lireAdmin[PageTentatives](t, mux, "/v1/orders/paiements/intentions")
	if len(page.Tentatives) != 1 {
		t.Fatalf("tentatives = %d, attendu 1", len(page.Tentatives))
	}
	tentative := page.Tentatives[0]
	if tentative.Statut != intentionAbouti {
		t.Errorf("statut = %q, attendu %q", tentative.Statut, intentionAbouti)
	}
	if tentative.Encaisse {
		t.Error("la tentative est annoncée encaissée alors que le registre est vide")
	}
	if tentative.CodeErreur != issueDivergence {
		t.Errorf("code = %q, attendu %q", tentative.CodeErreur, issueDivergence)
	}
	if tentative.Commande != numero {
		t.Errorf("commande = %q, attendu %q", tentative.Commande, numero)
	}
	if page.ParStatut[intentionAbouti] != 1 {
		t.Errorf("compte par statut = %v", page.ParStatut)
	}
}

func TestUnePaiementEncaisseEstAnnonceCommeTel(t *testing.T) {
	var montant int64
	passerelle := &faussePasserelle{}
	_, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montant = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montant), Devise: "XOF",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	if reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total)); reponse.Code != http.StatusOK {
		t.Fatalf("rappel: %d %s", reponse.Code, reponse.Body.String())
	}

	page := lireAdmin[PageTentatives](t, mux, "/v1/orders/paiements/intentions")
	if len(page.Tentatives) != 1 || !page.Tentatives[0].Encaisse {
		t.Fatalf("la tentative devrait être annoncée encaissée: %+v", page.Tentatives)
	}
}

func TestLaListeDesTentativesFiltreEtRefuseUnStatutInconnu(t *testing.T) {
	passerelle := &faussePasserelle{}
	_, mux := setupOrderAPI(t, passerelle)
	numero, jeton, _ := commandeAPayer(t, mux)
	demanderPaiement(t, mux, numero, jeton, "")

	enCours := lireAdmin[PageTentatives](t, mux, "/v1/orders/paiements/intentions?status=en-cours")
	if len(enCours.Tentatives) != 1 {
		t.Errorf("filtre en-cours: %d tentative(s)", len(enCours.Tentatives))
	}
	abouties := lireAdmin[PageTentatives](t, mux, "/v1/orders/paiements/intentions?status=abouti")
	if len(abouties.Tentatives) != 0 {
		t.Errorf("filtre abouti: %d tentative(s), attendu 0", len(abouties.Tentatives))
	}

	requete := httptest.NewRequest(http.MethodGet, "/v1/orders/paiements/intentions?status=inventé", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusBadRequest {
		t.Errorf("statut inventé: %d, attendu 400", reponse.Code)
	}
}

func TestLesRappelsRecusSontConsultables(t *testing.T) {
	var montant int64
	passerelle := &faussePasserelle{}
	_, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montant = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montant), Devise: "XOF",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total))

	page := lireAdmin[struct {
		Items []RappelRecu `json:"items"`
	}](t, mux, "/v1/orders/paiements/rappels")
	if len(page.Items) != 1 {
		t.Fatalf("rappels = %d, attendu 1", len(page.Items))
	}
	rappel := page.Items[0]
	if rappel.Issue != issueEncaisse {
		t.Errorf("issue = %q, attendu %q", rappel.Issue, issueEncaisse)
	}
	if rappel.TraiteLe == "" {
		t.Error("un rappel traité devrait porter sa date de traitement")
	}
	if rappel.Reference != "MTX-ESSAI" {
		t.Errorf("référence = %q", rappel.Reference)
	}
}

// passerelleReelle porte des clés « live »: rien ne la distingue d'une
// passerelle d'essai sauf le préfixe, et c'est tout le problème.
type passerelleReelle struct{ faussePasserelle }

func (p *passerelleReelle) Configuration() geniuspay.Configuration {
	config := p.faussePasserelle.Configuration()
	config.ClePublique = "pk_live_exemple"
	config.CleSecrete = "sk_live_exemple"
	return config
}

type passerelleSansWebhook struct{ faussePasserelle }

func (p *passerelleSansWebhook) Configuration() geniuspay.Configuration {
	config := p.faussePasserelle.Configuration()
	config.SecretWebhook = ""
	return config
}
