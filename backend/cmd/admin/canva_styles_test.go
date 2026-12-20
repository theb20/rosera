package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// asCanvaLayoutError raccourcit errors.As dans ce fichier.
func asCanvaLayoutError(err error, cible **canvaLayoutError) bool {
	return errors.As(err, cible)
}

/*
 * La validation des styles a quitté bluemonday : elle doit être au moins
 * aussi stricte.
 *
 * Ce test est la contrepartie de l'élargissement. Tout ce qui pourrait
 * exécuter quelque chose, charger une ressource en clair ou s'échapper de
 * l'attribut doit tomber — quelle que soit la casse ou la mise en forme.
 */
func TestStylesCanvaRejettentCeQuiEstDangereux(t *testing.T) {
	dangereux := []string{
		`width: expression(alert(1))`,
		`WIDTH: EXPRESSION(alert(1))`,
		`background: url(javascript:alert(1))`,
		`background-image: url('JavaScript:alert(1)')`,
		`behavior: url(#default#time2)`,
		`-moz-binding: url(https://x.test/xbl.xml#exec)`,
		`background-image: url('http://insecure.test/a.png')`,
		`background-image: url(//insecure.test/a.png)`,
		`background-image: url("data:text/html;base64,PHNjcmlwdD4=")`,
		`color: red; } body { background: url(https://x.test/a.png)`,
		`background-image: url(https://ok.test/a.png); behavior: url(x)`,
		`font-family: \0065xpression(alert(1))`,
	}
	for _, essai := range dangereux {
		resultat := assainirStyleCanva(essai)
		minuscule := strings.ToLower(resultat)
		for _, trace := range []string{"expression", "javascript", "behavior", "binding", "data:", "http://", "//insecure", "}"} {
			if strings.Contains(minuscule, trace) {
				t.Errorf("pour %q, %q a survécu : %q", essai, trace, resultat)
			}
		}
	}
}

// Une valeur ne doit jamais pouvoir refermer l'attribut `style`.
func TestStylesCanvaNePermettentPasDeSortirDeLAttribut(t *testing.T) {
	source := `<html><body><div style="color: red&#34; onmouseover=&#34;alert(1)">x</div></body></html>`
	safe, err := assainirStylesDuDocument(source)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.ToLower(safe), "onmouseover") {
		t.Errorf("un gestionnaire d’événement a été reconstitué :\n%s", safe)
	}
}

/*
 * Les propriétés propres à l'e-mail doivent survivre : c'est tout l'objet du
 * changement.
 *
 * `mso-table-lspace` et `mso-table-rspace` suppriment l'espacement qu'Outlook
 * ajoute autour des tableaux. Leur perte disloquait la mise en page dans
 * Outlook seulement — donc sans que l'aperçu le montre.
 */
func TestStylesCanvaConserventLesProprietesDeMessagerie(t *testing.T) {
	cas := map[string]string{
		"mso-table-lspace: 0pt":              "mso-table-lspace",
		"mso-table-rspace: 0pt":              "mso-table-rspace",
		"mso-line-height-rule: exactly":      "mso-line-height-rule",
		"mso-padding-alt: 0px":               "mso-padding-alt",
		"-webkit-text-size-adjust: 100%":     "-webkit-text-size-adjust",
		"-ms-text-size-adjust: 100%":         "-ms-text-size-adjust",
		"text-size-adjust: 100%":             "text-size-adjust",
		"word-wrap: break-word":              "word-wrap",
		"box-sizing: border-box":             "box-sizing",
		"border-top-left-radius: 8px":        "border-top-left-radius",
		"border-bottom-right-radius: 8px":    "border-bottom-right-radius",
		"border-top: 0px solid transparent":  "transparent",
		"background: #ffffff none no-repeat": "no-repeat",
	}
	for declaration, attendu := range cas {
		resultat := assainirStyleCanva(declaration)
		if !strings.Contains(resultat, attendu) {
			t.Errorf("%q devrait survivre, obtenu %q", declaration, resultat)
		}
	}
	// Une image de fond en HTTPS reste légitime.
	fond := assainirStyleCanva(`background-image: url('https://static.canva.test/f.jpg')`)
	if !strings.Contains(fond, "https://static.canva.test/f.jpg") {
		t.Errorf("une image de fond HTTPS devrait survivre, obtenu %q", fond)
	}
}

// Une propriété hors liste blanche tombe, même avec une valeur anodine.
func TestStylesCanvaEcartentLesProprietesInconnues(t *testing.T) {
	for _, declaration := range []string{
		"position: absolute", "top: 10px", "left: 10px", "z-index: 5",
		"transform: rotate(4deg)", "float: left", "overflow: hidden",
		"caret-color: red", "-moz-appearance: none",
	} {
		if resultat := assainirStyleCanva(declaration); resultat != "" {
			t.Errorf("%q ne devrait pas être transmise, obtenu %q", declaration, resultat)
		}
	}
}

// `!important` est retiré sans faire tomber la déclaration.
func TestStylesCanvaRetirentImportant(t *testing.T) {
	resultat := assainirStyleCanva("color: #430608 !important")
	if resultat != "color: #430608" {
		t.Errorf("attendu %q, obtenu %q", "color: #430608", resultat)
	}
}

/*
 * Une balise de fusion étrangère doit faire échouer l'import.
 *
 * `html/template` refuse `{{ unsubscribe }}` — l'e-mail ne partirait pas.
 * L'enregistrer sans bruit revient à publier un modèle cassé.
 */
func TestGabaritCanvaRefuseUneBaliseInconnue(t *testing.T) {
	err := verifierGabaritCanva(`<html><body><a href="{{ promo_code }}">x</a></body></html>`)
	if err == nil {
		t.Fatal("une balise inconnue devrait faire échouer la vérification")
	}
	var defaut *canvaLayoutError
	if !asCanvaLayoutError(err, &defaut) {
		t.Fatalf("l’erreur devrait être exploitable par l’API, obtenu %T", err)
	}
	if !strings.Contains(strings.Join(defaut.Problemes, " "), "{{.FirstName}}") {
		t.Errorf("le message devrait rappeler les variables acceptées : %v", defaut.Problemes)
	}
}

// Les balises de fusion de Canva sont traduites, pas rejetées.
func TestBalisesCourrielCanvaSontTraduites(t *testing.T) {
	source := `<html><body><div style="position:relative;width:600px;height:120px">` +
		`<div style="position:absolute;left:0;top:0;width:600px;height:40px">` +
		`<a href="{{ unsubscribe }}">Se désabonner</a></div></div></body></html>`
	safe, err := sanitizeCanvaEmailHTML(source)
	if err != nil {
		t.Fatalf("la traduction devrait éviter le refus : %v", err)
	}
	if !strings.Contains(safe, "{{.UnsubscribeURL}}") {
		t.Errorf("« {{ unsubscribe }} » devrait devenir « {{.UnsubscribeURL}} » :\n%s", safe)
	}
	if strings.Contains(safe, "unsubscribe }}") {
		t.Errorf("la balise d’origine ne devrait plus subsister :\n%s", safe)
	}
}

/*
 * L'autre forme d'export : un e-mail déjà en tableaux, sans aucun calque.
 *
 * C'est celle que Canva produit le plus souvent, et celle sur laquelle le
 * convertisseur de calques ne fait rien — tout repose alors sur le nettoyage
 * des styles. Avant ce changement, cet export perdait les directives Outlook,
 * les angles arrondis détaillés, `word-wrap`, les bordures transparentes et
 * ses trois balises de fusion.
 */
func TestExportCourrielCanvaGardeSesProprietesDeMessagerie(t *testing.T) {
	brut, err := os.ReadFile(filepath.Join("testdata", "canva-export-courriel.html"))
	if err != nil {
		t.Fatal(err)
	}
	etapes, err := convertirCanvaEmailHTML(string(brut))
	if err != nil {
		t.Fatalf("cet export doit être importable : %v", err)
	}
	safe := etapes.Nettoye

	for _, attendu := range []string{
		// Directives Outlook : sans elles, la mise en page se disloque dans
		// Outlook seulement, donc sans que l’aperçu le montre.
		"mso-table-lspace", "mso-table-rspace", "mso-line-height-rule",
		"mso-line-height-alt", "mso-padding-alt",
		// Mise en forme que bluemonday refusait.
		"word-wrap: break-word", "border-top-left-radius", "border-bottom-right-radius",
		"border-top: 0px solid transparent", "box-sizing",
		// Balises de fusion traduites vers les variables de ROSERA.
		"{{.UnsubscribeURL}}", "{{.SiteURL}}", "{{.FirstName}}", "{{.ActionURL}}", "{{.ShopName}}",
	} {
		if !strings.Contains(safe, attendu) {
			t.Errorf("%q devrait survivre à l’import :\n%s", attendu, safe)
		}
	}

	// Les balises étrangères ne doivent plus exister : elles feraient échouer
	// le rendu au moment de l’envoi.
	for _, interdit := range []string{"unsubscribe }}", "view_in_browser", "update_preferences"} {
		if strings.Contains(safe, interdit) {
			t.Errorf("la balise %q ne devrait plus subsister :\n%s", interdit, safe)
		}
	}

	// Et la sécurité tient toujours.
	//
	// `<style>` ne figure plus parmi les interdits : un bloc est désormais
	// réinséré, mais réduit aux seules requêtes `@media` validées (voir
	// canva_media.go). On vérifie donc son contenu au lieu de son absence.
	for _, interdit := range []string{"<script", "javascript:", "onclick"} {
		if strings.Contains(strings.ToLower(safe), interdit) {
			t.Errorf("%q a survécu :\n%s", interdit, safe)
		}
	}
	if !strings.Contains(safe, "@media") {
		t.Errorf("la requête @media devrait survivre pour l’affichage sur téléphone :\n%s", safe)
	}
	for _, interdit := range []string{"expression(", "@import", "behavior"} {
		if strings.Contains(strings.ToLower(safe), interdit) {
			t.Errorf("%q ne devrait jamais entrer dans le bloc <style> :\n%s", interdit, safe)
		}
	}

	rapport := analyserFideliteCanva(etapes)
	if len(rapport.AVerifier) != 0 {
		t.Errorf("aucune perte inattendue n’était attendue, obtenu : %s", libelles(rapport.AVerifier))
	}
}
