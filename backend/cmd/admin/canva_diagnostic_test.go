package main

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

// Un diagnostic n'a d'intérêt que s'il s'arrête net sur la première étape en
// échec : poursuivre donnerait des erreurs en cascade qui masqueraient la cause.
func TestCanvaDiagnosticSArreteALaPremiereEtapeEnEchec(t *testing.T) {
	rapport := canvaRapportDiagnostic{TemplateID: "modele-1", DesignID: "DAH123"}
	executeur := &canvaDiagnosticExecuteur{rapport: &rapport}

	executeur.etape("Configuration du serveur", func() (string, error) {
		return "variables présentes", nil
	})
	executeur.etape("Jeton accepté par Canva", func() (string, error) {
		return "", errCanvaReconnect
	})
	appelee := false
	executeur.etape("Export HTML récupéré depuis Canva", func() (string, error) {
		appelee = true
		return "48 Ko reçus", nil
	})

	if appelee {
		t.Error("les étapes suivant un échec ne devraient pas être exécutées")
	}
	if len(rapport.Etapes) != 3 {
		t.Fatalf("les trois étapes devraient figurer au rapport, %d trouvée(s)", len(rapport.Etapes))
	}
	if rapport.Etapes[0].Etat != "ok" {
		t.Errorf("la première étape a réussi, état=%q", rapport.Etapes[0].Etat)
	}
	if rapport.Etapes[1].Etat != "echec" {
		t.Errorf("la deuxième étape a échoué, état=%q", rapport.Etapes[1].Etat)
	}
	if rapport.Etapes[2].Etat != "ignore" {
		t.Errorf("la troisième étape devrait être marquée ignorée, état=%q", rapport.Etapes[2].Etat)
	}
	if !executeur.arrete {
		t.Error("l’exécuteur devrait être arrêté")
	}

	// Le message doit envoyer vers le bon écran, pas afficher un code HTTP.
	detail := rapport.Etapes[1].Detail
	if !strings.Contains(detail, "CANVA_CLIENT_ID") {
		t.Errorf("un refus de jeton devrait mentionner la cause la plus fréquente : %q", detail)
	}

	rapport.Reussi = !executeur.arrete
	conclusion, aSuivre := conclureDiagnosticCanva(rapport)
	if !strings.Contains(conclusion, "étape 2") {
		t.Errorf("la conclusion devrait désigner l’étape bloquante : %q", conclusion)
	}
	if aSuivre == "" {
		t.Error("la conclusion devrait indiquer quoi faire ensuite")
	}
}

// Quand tout passe mais que le modèle enregistré ne correspond plus au design,
// le diagnostic doit le dire : c'est exactement le cas où l'aperçu semble
// « inchangé » alors que la conversion fonctionne.
func TestCanvaDiagnosticSignaleUnModeleEnregistrePerime(t *testing.T) {
	rapport := canvaRapportDiagnostic{
		TemplateID: "modele-1",
		Reussi:     true,
		Etapes: []canvaEtapeDiagnostic{
			{Etape: 1, Libelle: "Configuration du serveur", Etat: "ok"},
			{Etape: 2, Libelle: "Comparaison avec le modèle enregistré", Etat: "ok",
				Detail: "le modèle enregistré DIFFÈRE de ce que Canva renvoie aujourd’hui"},
		},
	}
	conclusion, aSuivre := conclureDiagnosticCanva(rapport)
	if !strings.Contains(conclusion, "périmé") {
		t.Errorf("la conclusion devrait signaler un modèle périmé : %q", conclusion)
	}
	if !strings.Contains(aSuivre, "Importer depuis Canva") {
		t.Errorf("la suite devrait pointer vers l’import : %q", aSuivre)
	}
}

// Les erreurs techniques doivent être traduites en cause actionnable.
func TestCanvaDiagnosticTraduitLesErreurs(t *testing.T) {
	cas := []struct {
		erreur  error
		attendu string
	}{
		{errCanvaNotConfigured, "CANVA_*"},
		{errCanvaNotConnected, "Connecter Canva"},
		{fmt.Errorf("%w: HTTP 401", errCanvaReconnect), "CANVA_CLIENT_ID"},
		{&canvaLayoutError{Problemes: []string{"« A » et « B » se superposent"}}, "se superposent"},
	}
	for _, essai := range cas {
		if detail := canvaDetailLisible(essai.erreur); !strings.Contains(detail, essai.attendu) {
			t.Errorf("pour %v, le détail devrait contenir %q, obtenu %q", essai.erreur, essai.attendu, detail)
		}
	}
}

// Le rapport journalisé doit rester lisible dans les journaux Railway : c'est
// la seule trace si le navigateur abandonne en cours de route.
func TestCanvaDiagnosticJournalEstLisible(t *testing.T) {
	rapport := canvaRapportDiagnostic{
		TemplateID: "modele-1", DesignID: "DAH123", Reussi: false,
		Conclusion: "Blocage à l’étape 2 — Jeton accepté par Canva.",
		Etapes: []canvaEtapeDiagnostic{
			{Etape: 1, Libelle: "Configuration du serveur", Etat: "ok", Detail: "variables présentes", DureeMS: 1},
			{Etape: 2, Libelle: "Jeton accepté par Canva", Etat: "echec", Detail: "Canva refuse", DureeMS: 240},
		},
	}
	journal := rapport.journal()
	for _, attendu := range []string{
		"modèle=modele-1", "design=DAH123", "réussi=false",
		"1. [ok] Configuration du serveur", "2. [echec] Jeton accepté par Canva",
		"240 ms", "Blocage à l’étape 2",
	} {
		if !strings.Contains(journal, attendu) {
			t.Errorf("le journal devrait contenir %q :\n%s", attendu, journal)
		}
	}
}

// Une erreur inconnue ne doit pas être avalée : mieux vaut son texte brut que
// rien du tout.
func TestCanvaDiagnosticConserveUneErreurInconnue(t *testing.T) {
	detail := canvaDetailLisible(errors.New("Canva API returned HTTP 503"))
	if !strings.Contains(detail, "HTTP 503") {
		t.Errorf("une erreur non reconnue devrait rester visible : %q", detail)
	}
}
