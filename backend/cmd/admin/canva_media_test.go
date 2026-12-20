package main

import (
	"os"
	"strings"
	"testing"
)

// styleDuDocument rend le contenu du bloc <style> réinséré, s'il existe.
func styleDuDocument(html string) string {
	debut := strings.Index(html, "<style")
	if debut < 0 {
		return ""
	}
	ouvrant := strings.Index(html[debut:], ">")
	fin := strings.Index(html[debut:], "</style>")
	if ouvrant < 0 || fin < 0 {
		return ""
	}
	return html[debut+ouvrant+1 : debut+fin]
}

/*
 * Les requêtes `@media` doivent survivre à l'import.
 *
 * Une `@media` ne peut pas être repliée dans un attribut `style` : elle ne
 * vaut qu'à certaines tailles d'écran. Retirée avec le bloc `<style>`, elle
 * laissait un tableau figé à 600 px sur un téléphone de 375 px, donc un
 * défilement horizontal.
 */
func TestCanvaMediaSurvitAImport(t *testing.T) {
	source, err := os.ReadFile("testdata/canva-export-courriel-styles-finaux.html")
	if err != nil {
		t.Fatal(err)
	}
	etapes, err := convertirCanvaEmailHTML(string(source))
	if err != nil {
		t.Fatal(err)
	}
	feuille := styleDuDocument(etapes.Nettoye)
	if feuille == "" {
		t.Fatalf("aucun bloc <style> réinséré :\n%s", etapes.Nettoye)
	}

	for _, attendu := range []string{
		"@media (max-width:599px)", ".ecw", "width: 100% !important",
		"@media (max-width:550px)", ".ers-fs-280", "font-size: 22px !important",
	} {
		if !strings.Contains(feuille, attendu) {
			t.Errorf("la feuille devrait contenir %q :\n%s", attendu, feuille)
		}
	}

	/*
	 * `!important` est vital : sans lui, la règle ne bat pas le style en
	 * ligne du même élément et la largeur resterait figée.
	 */
	if strings.Contains(feuille, "width: 100%;") && !strings.Contains(feuille, "width: 100% !important") {
		t.Error("« !important » a été retiré : la règle ne battrait pas le style en ligne")
	}

	/*
	 * Et surtout : les classes visées doivent exister dans le corps du
	 * message. Une feuille sans cible serait purement décorative, et donnerait
	 * l'illusion d'un e-mail adaptatif.
	 */
	for _, classe := range []string{`class="ecw`, "ers-fs-280"} {
		if !strings.Contains(etapes.Nettoye, classe) {
			t.Errorf("la classe %q devrait subsister, sinon la règle @media ne cible rien :\n%s",
				classe, etapes.Nettoye)
		}
	}

	// Seules les `@media` sont reprises : les règles ordinaires ont déjà été
	// repliées par l'inlining, les réintroduire les appliquerait deux fois.
	if strings.Contains(feuille, "a[x-apple-data-detectors]") || strings.Contains(feuille, "#MessageViewBody") {
		t.Errorf("seules les requêtes @media devraient être reprises :\n%s", feuille)
	}
}

/*
 * Le bloc `<style>` est rendu sans échappement : rien ne doit pouvoir en
 * sortir, ni s'y exécuter.
 */
func TestCanvaMediaRejetteCeQuiEstDangereux(t *testing.T) {
	cas := []string{
		`@media screen { .a { background: url(javascript:alert(1)) } }`,
		`@media screen { .a { width: expression(alert(1)) } }`,
		`@media screen { .a { behavior: url(https://x.test/b.htc) } }`,
		`@media screen { .a { background-image: url(http://x.test/a.png) } }`,
		`@media screen { .a</style><script>alert(1)</script> { color: red } }`,
		`@media screen { .a { position: absolute; top: 0 } }`,
		`@import url(https://x.test/a.css);`,
		`@media screen { .a { color: red } } </style><img src=x onerror=alert(1)>`,
	}
	for _, essai := range cas {
		feuille := extraireMediaCanva(`<html><head><style>` + essai + `</style></head><body></body></html>`)
		minuscule := strings.ToLower(feuille)
		for _, interdit := range []string{
			"javascript", "expression", "behavior", "http://", "<", ">",
			"script", "onerror", "@import", "position", "top:",
		} {
			if strings.Contains(minuscule, interdit) {
				t.Errorf("pour %q, %q a survécu : %q", essai, interdit, feuille)
			}
		}
	}
}

// Une feuille sans `@media` ne doit pas faire apparaître de bloc vide.
func TestCanvaMediaNAjouteRienSansRegle(t *testing.T) {
	source := `<html><head><style>body{margin:0}p{color:red}</style></head>` +
		`<body style="margin:0"><p>Bonjour</p></body></html>`
	etapes, err := convertirCanvaEmailHTML(source)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(etapes.Nettoye, "<style") {
		t.Errorf("aucun bloc <style> ne devrait être ajouté :\n%s", etapes.Nettoye)
	}
}

// Une requête valide dont toutes les déclarations tombent ne laisse pas de
// bloc vide derrière elle.
func TestCanvaMediaIgnoreUneRequeteEntierementRejetee(t *testing.T) {
	feuille := extraireMediaCanva(
		`<html><head><style>@media screen { .a { position: absolute; z-index: 3 } }</style></head><body></body></html>`)
	if strings.TrimSpace(feuille) != "" {
		t.Errorf("une requête vidée de ses déclarations ne devrait rien produire : %q", feuille)
	}
}
