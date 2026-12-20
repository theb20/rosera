package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fideliteDe convertit une source et rend son analyse.
func fideliteDe(t *testing.T, source string) canvaFidelite {
	t.Helper()
	etapes, err := convertirCanvaEmailHTML(source)
	if err != nil {
		t.Fatalf("conversion impossible : %v", err)
	}
	return analyserFideliteCanva(etapes)
}

// categories rassemble les libellés d'une liste de pertes.
func libelles(pertes []canvaPerte) string {
	morceaux := make([]string, 0, len(pertes))
	for _, perte := range pertes {
		morceaux = append(morceaux, perte.Categorie+" / "+perte.Libelle)
	}
	return strings.Join(morceaux, " | ")
}

/*
 * Sur une maquette que la conversion sait traiter, le rapport doit être vide
 * de pertes inattendues.
 *
 * C'est la moitié qui donne sa valeur à l'autre : un rapport qui signalerait
 * quelque chose à chaque import serait ignoré dès la deuxième fois.
 */
func TestFideliteNeSignaleRienSurUneMaquetteConvertible(t *testing.T) {
	brut, err := os.ReadFile(filepath.Join("testdata", "canva-export-calques.html"))
	if err != nil {
		t.Fatal(err)
	}
	rapport := fideliteDe(t, string(brut))

	if len(rapport.AVerifier) != 0 {
		t.Errorf("aucune perte inattendue n’était attendue, obtenu : %s", libelles(rapport.AVerifier))
	}
	if rapport.CalquesSource == 0 {
		t.Error("les calques de la maquette devraient être comptés")
	}
	if rapport.LignesProduites == 0 {
		t.Error("les lignes de tableau produites devraient être comptées")
	}
	if !strings.Contains(rapport.Resume, "Aucune perte inattendue") {
		t.Errorf("le résumé devrait être rassurant : %q", rapport.Resume)
	}

	// Les retraits voulus doivent être expliqués, pas tus : c'est ce qui
	// évite de les confondre avec une panne.
	attendues := libelles(rapport.Attendues)
	for _, nom := range []string{"position", "top", "left", "z-index"} {
		if !strings.Contains(attendues, nom) {
			t.Errorf("le retrait voulu de %q devrait figurer au rapport : %s", nom, attendues)
		}
	}
	for _, perte := range rapport.Attendues {
		if strings.TrimSpace(perte.Detail) == "" {
			t.Errorf("le retrait %q devrait être expliqué", perte.Libelle)
		}
	}
}

// Une propriété que le nettoyage retire sans que la conversion la reprenne est
// exactement ce que l'on cherche à voir.
func TestFideliteSignaleUnePropriétéPerdue(t *testing.T) {
	source := `<html><head><style>
	.page{position:relative;width:600px;height:200px;background-color:#FFF}
	.layer{position:absolute}
	.titre{left:60px;top:40px;width:480px;height:40px;
	       text-shadow:0 2px 4px rgba(0,0,0,.3);color:#430608}
	</style></head><body><div class="page">
	<div class="layer titre">Bonjour</div></div></body></html>`
	rapport := fideliteDe(t, source)

	if !strings.Contains(libelles(rapport.AVerifier), "text-shadow") {
		t.Errorf("la perte de text-shadow devrait être signalée : %s", libelles(rapport.AVerifier))
	}
	if !strings.Contains(rapport.Resume, "perte(s) inattendue(s)") {
		t.Errorf("le résumé devrait alerter : %q", rapport.Resume)
	}
}

/*
 * Une couleur qui n'arrive pas jusqu'à l'e-mail est une panne visible.
 *
 * L'analyse est éprouvée directement sur ses deux entrées : c'est elle que
 * l'on teste ici, pas la chaîne de conversion, qui a ses propres tests.
 */
func TestFideliteSignaleUneCouleurPerdue(t *testing.T) {
	rapport := analyserFideliteCanva(canvaEtapesConversion{
		Inline: `<html><body><table width="100%"><tr><td style="background-color: #430608">` +
			`<span style="color: #FFFFFF">Soldes</span></td></tr></table></body></html>`,
		Nettoye: `<html><body><table width="100%"><tr><td>` +
			`<span style="color: #FFFFFF">Soldes</span></td></tr></table></body></html>`,
	})
	if !strings.Contains(libelles(rapport.AVerifier), "Couleur") {
		t.Errorf("une couleur non transmise devrait être signalée : %s", libelles(rapport.AVerifier))
	}
	if !strings.Contains(libelles(rapport.AVerifier), "#430608") {
		t.Errorf("la couleur perdue devrait être nommée : %s", libelles(rapport.AVerifier))
	}
}

/*
 * Les variables Go ne sont pas des liens perdus.
 *
 * Elles sont masquées par une URL temporaire pendant le nettoyage puis
 * rétablies. Sans précaution, chaque variable apparaîtrait comme une
 * destination disparue, et le rapport crierait au loup à chaque import.
 */
func TestFideliteNeConfondPasLesVariablesAvecDesLiensPerdus(t *testing.T) {
	source := `<html><head><style>
	.page{position:relative;width:600px;height:200px;background-color:#FFF}
	.layer{position:absolute}
	.bouton{left:200px;top:40px;width:200px;height:48px;background-color:#430608;text-align:center}
	</style></head><body><div class="page">
	<a class="layer bouton" href="{{.ActionURL}}">Voir</a></div></body></html>`
	rapport := fideliteDe(t, source)
	if strings.Contains(libelles(rapport.AVerifier), "Lien") {
		t.Errorf("une variable Go ne devrait pas compter comme lien perdu : %s", libelles(rapport.AVerifier))
	}
}

// Le pardon accordé à `width` ne doit pas masquer une structure manquante.
func TestFideliteVerifieLeTableauDeContenu(t *testing.T) {
	rapport := canvaFidelite{}
	rapport.verifierStructure(arbreCanva(
		`<html><body><table width="100%"><tr><td>sans tableau de contenu</td></tr></table></body></html>`))
	if !strings.Contains(libelles(rapport.AVerifier), "Structure") {
		t.Errorf("l’absence de tableau de contenu devrait être signalée : %s", libelles(rapport.AVerifier))
	}

	decentre := canvaFidelite{}
	decentre.verifierStructure(arbreCanva(
		`<html><body><table width="100%"><tr><td><table width="600"><tr><td>x</td></tr></table></td></tr></table></body></html>`))
	if !strings.Contains(libelles(decentre.AVerifier), "n’est pas centré") {
		t.Errorf("un tableau de contenu non centré devrait être signalé : %s", libelles(decentre.AVerifier))
	}
}
