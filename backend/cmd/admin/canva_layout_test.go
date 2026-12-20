package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	xhtml "golang.org/x/net/html"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// chargerFixtureCanva lit un export Canva reconstitué.
func chargerFixtureCanva(t *testing.T, nom string) string {
	t.Helper()
	brut, err := os.ReadFile(filepath.Join("testdata", nom))
	if err != nil {
		t.Fatal(err)
	}
	return string(brut)
}

// analyser rend l'arbre du HTML nettoyé, pour interroger sa structure plutôt
// que d'y chercher des morceaux de texte.
func analyser(t *testing.T, html string) *xhtml.Node {
	t.Helper()
	racine, err := xhtml.Parse(strings.NewReader(html))
	if err != nil {
		t.Fatal(err)
	}
	return racine
}

// chercher collecte les éléments portant un nom de balise donné.
func chercher(racine *xhtml.Node, balise string) []*xhtml.Node {
	var trouves []*xhtml.Node
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode && n.Data == balise {
			trouves = append(trouves, n)
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return trouves
}

// attr lit un attribut d'un élément.
func attr(noeud *xhtml.Node, nom string) string {
	for _, a := range noeud.Attr {
		if strings.EqualFold(a.Key, nom) {
			return a.Val
		}
	}
	return ""
}

// styles découpe l'attribut `style` d'un élément.
func styles(noeud *xhtml.Node) map[string]string {
	resultat := map[string]string{}
	for _, declaration := range strings.Split(attr(noeud, "style"), ";") {
		nom, valeur, trouve := strings.Cut(declaration, ":")
		if !trouve {
			continue
		}
		resultat[strings.ToLower(strings.TrimSpace(nom))] = strings.TrimSpace(valeur)
	}
	return resultat
}

// texteNormalise concatène le texte de l'arbre, espaces réduits.
func texteNormalise(racine *xhtml.Node) string {
	var morceaux []string
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.TextNode {
			morceaux = append(morceaux, n.Data)
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return strings.Join(strings.Fields(strings.Join(morceaux, " ")), " ")
}

/*
 * La conversion d'une maquette Canva doit rendre la même composition avec les
 * seuls moyens qu'un e-mail accepte.
 *
 * On vérifie la structure, pas la présence de chaînes CSS : c'est la structure
 * qui tient le centrage une fois que Gmail et Outlook ont retiré tout ce qu'ils
 * refusent. Un test qui se contenterait de chercher « text-align: center »
 * passerait sur un rendu cassé, parce que centrer un bloc dans un conteneur
 * collé à gauche ne centre rien.
 */
func TestCanvaLayoutConvertitLesCalquesEnTableauxEmail(t *testing.T) {
	safe, err := sanitizeCanvaEmailHTML(chargerFixtureCanva(t, "canva-export-calques.html"))
	if err != nil {
		t.Fatal(err)
	}
	racine := analyser(t, safe)

	tableaux := chercher(racine, "table")
	if len(tableaux) < 2 {
		t.Fatalf("la maquette devrait donner au moins un tableau extérieur et un tableau de contenu, %d trouvé(s) :\n%s",
			len(tableaux), safe)
	}

	// Le tableau extérieur porte le fond sur toute la largeur de la fenêtre.
	exterieur := tableaux[0]
	if largeur := attr(exterieur, "width"); largeur != "100%" {
		t.Errorf("le tableau extérieur devrait occuper toute la largeur, width=%q", largeur)
	}
	if bg := attr(exterieur, "bgcolor"); !strings.EqualFold(bg, "#FCE4E3") {
		t.Errorf("le fond de page devrait être repris en attribut bgcolor pour les vieux Outlook, bgcolor=%q", bg)
	}
	if styles(exterieur)["background-color"] == "" {
		t.Error("le fond devrait aussi exister en style inline, pour les clients qui ignorent bgcolor")
	}

	// Le tableau de contenu est centré, et par la structure : largeur fixe,
	// `align` pour Outlook, marges automatiques pour les autres.
	interieur := tableaux[1]
	if largeur := attr(interieur, "width"); largeur != "600" {
		t.Errorf("le tableau de contenu devrait faire 600 px comme la page Canva, width=%q", largeur)
	}
	if align := attr(interieur, "align"); !strings.EqualFold(align, "center") {
		t.Errorf("le tableau de contenu devrait porter align=center, align=%q", align)
	}
	if marge := styles(interieur)["margin"]; marge != "0 auto" {
		t.Errorf("le tableau de contenu devrait être centré par margin: 0 auto, margin=%q", marge)
	}

	// Aucun calque ne doit disparaître en silence : un bloc perdu, c'est un
	// message envoyé incomplet.
	cellules := chercher(interieur, "td")
	if len(cellules) < 7 {
		t.Fatalf("les 7 calques de contenu devraient donner 7 cellules au moins, %d trouvée(s) :\n%s",
			len(cellules), safe)
	}
	texte := texteNormalise(racine)
	for _, attendu := range []string{
		"Bienvenue, {{.FirstName}}",
		"Votre compte est ouvert",
		"Voir mon espace",
		"{{.ShopName}} — {{.ContactEmail}}",
	} {
		if !strings.Contains(texte, attendu) {
			t.Errorf("contenu perdu à la conversion : %q", attendu)
		}
	}

	// Le bouton : la panne visible sur les captures. En Canva c'est un `<a>`
	// posé en absolu ; dans un e-mail, un `<a>` reste en ligne, donc sans
	// largeur ni hauteur — d'où un bouton aplati et collé à gauche. Il lui faut
	// un tableau à lui, dont la cellule porte le fond et la hauteur.
	var bouton *xhtml.Node
	for _, lien := range chercher(racine, "a") {
		if strings.Contains(texteNormalise(lien), "Voir mon espace") {
			bouton = lien
		}
	}
	if bouton == nil {
		t.Fatalf("le bouton a disparu :\n%s", safe)
	}
	if href := attr(bouton, "href"); href != "{{.ActionURL}}" {
		t.Errorf("le bouton devrait garder sa destination, href=%q", href)
	}
	if affichage := styles(bouton)["display"]; affichage != "block" {
		t.Errorf("le lien du bouton devrait être en bloc pour remplir sa cellule, display=%q", affichage)
	}
	if hauteur := styles(bouton)["line-height"]; hauteur != "48px" {
		t.Errorf("la hauteur de ligne devrait centrer le libellé sur les 48 px du bouton, line-height=%q", hauteur)
	}

	celluleBouton := bouton.Parent
	for celluleBouton != nil && celluleBouton.Data != "td" {
		celluleBouton = celluleBouton.Parent
	}
	if celluleBouton == nil {
		t.Fatal("le bouton devrait vivre dans une cellule de tableau")
	}
	if bg := attr(celluleBouton, "bgcolor"); !strings.EqualFold(bg, "#430608") {
		t.Errorf("la cellule du bouton devrait porter son aplat en bgcolor, bgcolor=%q", bg)
	}
	if h := attr(celluleBouton, "height"); h != "48" {
		t.Errorf("la cellule du bouton devrait porter sa hauteur en attribut, height=%q", h)
	}
	if arrondi := styles(celluleBouton)["border-radius"]; arrondi != "24px" {
		t.Errorf("l’arrondi du bouton devrait survivre, border-radius=%q", arrondi)
	}

	tableauBouton := celluleBouton.Parent
	for tableauBouton != nil && tableauBouton.Data != "table" {
		tableauBouton = tableauBouton.Parent
	}
	if tableauBouton == nil || !strings.EqualFold(attr(tableauBouton, "align"), "center") {
		t.Error("le bouton devrait être centré par son propre tableau align=center, et non par un positionnement absolu")
	}
	if largeur := attr(tableauBouton, "width"); largeur != "200" {
		t.Errorf("le bouton devrait garder sa largeur de 200 px, width=%q", largeur)
	}

	// Le logo était centré dans Canva par `left: 225px` sur une page de 600 :
	// la marge intérieure doit reproduire ce centrage des deux côtés.
	var celluleLogo *xhtml.Node
	for _, cellule := range cellules {
		for _, image := range chercher(cellule, "img") {
			if strings.Contains(attr(image, "src"), "rosera-logo") {
				celluleLogo = cellule
			}
		}
	}
	if celluleLogo == nil {
		t.Fatal("le logo a disparu")
	}
	if marge := styles(celluleLogo)["padding"]; marge != "48px 225px 0px 225px" {
		t.Errorf("le logo devrait rester centré par ses marges, padding=%q", marge)
	}

	// Les images doivent se réduire sur un écran de téléphone.
	for _, image := range chercher(racine, "img") {
		style := styles(image)
		if style["display"] != "block" || style["max-width"] != "100%" || style["height"] != "auto" {
			t.Errorf("l’image %q devrait être fluide (display:block, max-width:100%%, height:auto), style=%q",
				attr(image, "src"), attr(image, "style"))
		}
	}

	// L'icône : un `<svg>` ne s'affiche ni dans Gmail ni dans Outlook. Un cercle
	// de couleur unie se rend par une cellule arrondie — un repli sûr, plutôt
	// qu'un trou dans la maquette.
	if len(chercher(racine, "svg")) != 0 {
		t.Error("aucun svg ne devrait subsister : plusieurs clients ne l’affichent pas")
	}
	var pastille *xhtml.Node
	for _, cellule := range chercher(racine, "td") {
		if attr(cellule, "width") == "24" && strings.EqualFold(attr(cellule, "bgcolor"), "#430608") {
			pastille = cellule
		}
	}
	if pastille == nil {
		t.Errorf("le cercle devrait devenir une cellule colorée au lieu de disparaître :\n%s", safe)
	} else if styles(pastille)["border-radius"] == "" {
		t.Error("la cellule de remplacement devrait rester ronde")
	}

	// La pile de polices doit traverser le nettoyage : sans elle, le client
	// retombe sur sa fonte par défaut, souvent une serif.
	var titre *xhtml.Node
	for _, cellule := range cellules {
		if strings.Contains(texteNormalise(cellule), "Bienvenue, {{.FirstName}}") {
			titre = cellule
		}
	}
	if titre == nil {
		t.Fatal("le titre a disparu")
	}
	styleTitre := styles(titre)
	if !strings.Contains(styleTitre["font-family"], "sans-serif") {
		t.Errorf("le titre devrait garder un repli sans-serif, font-family=%q", styleTitre["font-family"])
	}
	for nom, attendu := range map[string]string{
		"text-align":     "center",
		"text-transform": "uppercase",
		"letter-spacing": "0.14em",
		"color":          "#430608",
		"font-size":      "34px",
	} {
		if styleTitre[nom] != attendu {
			t.Errorf("le titre a perdu %s : %q au lieu de %q", nom, styleTitre[nom], attendu)
		}
	}
	// Une hauteur fixe couperait le texte replié sur une autre fonte.
	if styleTitre["height"] != "" {
		t.Errorf("la hauteur fixe du calque ne devrait pas être reprise, height=%q", styleTitre["height"])
	}

	// Enfin, plus aucun mécanisme de calque : c'est ce qui rendait l'aperçu
	// fidèle et le message reçu faux. On interroge les propriétés déclarées,
	// pas le texte brut : « transform » se retrouve dans « text-transform »,
	// et « position » dans « background-position », qui doivent rester.
	interdites := map[string]bool{
		"position": true, "top": true, "left": true, "right": true, "bottom": true,
		"z-index": true, "transform": true, "float": true,
	}
	var verifier func(*xhtml.Node)
	verifier = func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode {
			for nom, valeur := range styles(n) {
				if interdites[nom] {
					t.Errorf("<%s> garde %s: %s, que les clients de messagerie suppriment :\n%s",
						n.Data, nom, valeur, safe)
				}
			}
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			verifier(enfant)
		}
	}
	verifier(racine)
}

// Une superposition n'a pas de traduction honnête en e-mail : l'import doit
// échouer en nommant les calques fautifs, jamais enregistrer un rendu dégradé.
func TestCanvaLayoutRefuseLesCalquesSuperposes(t *testing.T) {
	_, err := sanitizeCanvaEmailHTML(chargerFixtureCanva(t, "canva-export-superposition.html"))
	if err == nil {
		t.Fatal("une maquette à calques superposés devrait être refusée")
	}
	var defaut *canvaLayoutError
	if !errors.As(err, &defaut) {
		t.Fatalf("l’erreur devrait être exploitable par l’API, obtenu %T : %v", err, err)
	}
	if len(defaut.Problemes) == 0 {
		t.Fatal("l’erreur devrait nommer ce qu’il faut corriger dans Canva")
	}
	message := strings.Join(defaut.Problemes, " ")
	if !strings.Contains(message, "superposent") {
		t.Errorf("le message devrait expliquer la superposition : %q", message)
	}
	// Le message doit désigner les deux calques par ce que l'utilisateur voit
	// dans Canva, et non par une référence interne.
	for _, nom := range []string{"Offre", "-30%"} {
		if !strings.Contains(message, nom) {
			t.Errorf("le message devrait nommer le calque %q : %q", nom, message)
		}
	}
}

func TestCanvaLayoutConserveLaTailleDansLaProprieteFontRaccourcie(t *testing.T) {
	source := `<html><head><style>` +
		`.page { position: relative; width: 600px; height: 160px; }` +
		`.titre { position: absolute; left: 40px; top: 32px; width: 520px; height: 44px;` +
		` font: 700 34px/1.2 Arial, sans-serif; }` +
		`</style></head><body><div class="page"><div class="titre">Titre ROSERA</div></div></body></html>`

	safe, err := sanitizeCanvaEmailHTML(source)
	if err != nil {
		t.Fatal(err)
	}
	racine := analyser(t, safe)
	var titre *xhtml.Node
	for _, cellule := range chercher(racine, "td") {
		if texteNormalise(cellule) == "Titre ROSERA" && strings.Contains(attr(cellule, "style"), "font:") {
			titre = cellule
			break
		}
	}
	if titre == nil {
		t.Fatalf("le titre a disparu à l'import :\n%s", safe)
	}
	if police := styles(titre)["font"]; !strings.Contains(police, "34px") {
		t.Errorf("la taille 34 px du raccourci font devrait être conservée, font=%q :\n%s", police, safe)
	}
}

// La réécriture de la mise en page ne doit rien assouplir : le HTML dangereux
// tombe comme avant, et un lien impossible à sécuriser fait échouer l'import.
func TestCanvaLayoutNeLaissePasPasserDeContenuDangereux(t *testing.T) {
	safe, err := sanitizeCanvaEmailHTML(chargerFixtureCanva(t, "canva-export-hostile.html"))
	if err != nil {
		t.Fatalf("la maquette est convertible : elle doit être nettoyée, pas refusée (%v)", err)
	}
	for _, interdit := range []string{
		"<script", "<iframe", "javascript:", "onload", "onclick", "onerror", "alert(",
	} {
		if strings.Contains(strings.ToLower(safe), strings.ToLower(interdit)) {
			t.Errorf("%q a survécu au nettoyage :\n%s", interdit, safe)
		}
	}
	racine := analyser(t, safe)
	for _, lien := range chercher(racine, "a") {
		href := strings.ToLower(strings.TrimSpace(attr(lien, "href")))
		if href != "" && !strings.HasPrefix(href, "https://") && !strings.HasPrefix(href, "mailto:") &&
			!strings.HasPrefix(href, "{{") {
			t.Errorf("destination de lien non sûre conservée : %q", href)
		}
	}
	for _, image := range chercher(racine, "img") {
		if src := attr(image, "src"); src != "" && !strings.HasPrefix(src, "https://") {
			t.Errorf("image chargée hors HTTPS : %q", src)
		}
	}
}

// Une ressource en clair est refusée avant même la conversion : elle ferait
// afficher un avertissement de sécurité dans la boîte de réception.
func TestCanvaLayoutRefuseUneRessourceEnClair(t *testing.T) {
	source := `<html><body><div style="position:relative;width:600px;height:200px">` +
		`<div style="position:absolute;left:0;top:0;width:600px;height:120px">` +
		`<img src="http://static.exemple.invalid/pixel.gif" alt="" width="600" height="120"></div>` +
		`</div></body></html>`
	if _, err := sanitizeCanvaEmailHTML(source); err == nil {
		t.Fatal("une image en HTTP devrait faire échouer l’import")
	}
}

// Une page trop large ne se replie pas : mieux vaut le dire à l'import que de
// laisser un message déborder sur un téléphone.
func TestCanvaLayoutRefuseUnePageTropLarge(t *testing.T) {
	source := `<html><body><div style="position:relative;width:1400px;height:300px">` +
		`<div style="position:absolute;left:0;top:0;width:1400px;height:60px">Titre</div>` +
		`</div></body></html>`
	_, err := sanitizeCanvaEmailHTML(source)
	var defaut *canvaLayoutError
	if !errors.As(err, &defaut) {
		t.Fatalf("une page de 1400 px devrait être refusée, obtenu %v", err)
	}
	if !strings.Contains(strings.Join(defaut.Problemes, " "), "900") {
		t.Errorf("le message devrait donner la largeur maximale admise : %v", defaut.Problemes)
	}
}

// Une forme que l'on ne sait pas traduire ne doit pas s'évaporer en silence.
func TestCanvaLayoutRefuseUneFormeNonConvertible(t *testing.T) {
	source := `<html><body><div style="position:relative;width:600px;height:200px">` +
		`<div style="position:absolute;left:0;top:0;width:600px;height:120px">` +
		`<svg viewBox="0 0 600 120"><path d="M0 0 L600 120" fill="#430608"/></svg></div>` +
		`</div></body></html>`
	_, err := sanitizeCanvaEmailHTML(source)
	var defaut *canvaLayoutError
	if !errors.As(err, &defaut) {
		t.Fatalf("un tracé vectoriel devrait être refusé, obtenu %v", err)
	}
	if len(defaut.Problemes) == 0 {
		t.Fatal("le refus devrait nommer la forme à remplacer dans Canva")
	}
}

/*
 * L'aperçu et l'envoi doivent partir du même HTML.
 *
 * Les deux appellent `RendreCanva` sur le même contenu stocké : rien n'est
 * assoupli pour l'iframe du back-office. Ce test vérifie que le rendu final
 * conserve bien la structure construite à l'import — `html/template` échappe
 * selon le contexte, et pourrait abîmer un style ou une URL en chemin.
 */
func TestCanvaLayoutStructureSurvitAuRenduFinal(t *testing.T) {
	safe, err := sanitizeCanvaEmailHTML(chargerFixtureCanva(t, "canva-export-calques.html"))
	if err != nil {
		t.Fatal(err)
	}
	boutique := mailer.Boutique{
		Nom: "ROSERA", SiteURL: "https://rosera.example", ContactEmail: "bonjour@rosera.example",
	}
	message := mailer.Message{
		Gabarit: "canva", A: "cliente@exemple.invalid", Nom: "Awa",
		Objet: "Bienvenue", Transactionnel: true,
		Donnees: mailer.DonneesBienvenue{
			Prenom: "Awa", ActionURL: "https://rosera.example/compte", ActionLabel: "Voir mon espace",
		},
	}
	envoyeur := mailer.Nouveau(nil, boutique, nil, []byte("secret-de-test"))
	rendu, err := envoyeur.RendreCanva(message, safe, "Bienvenue Awa")
	if err != nil {
		t.Fatal(err)
	}
	racine := analyser(t, rendu.HTML)

	tableaux := chercher(racine, "table")
	if len(tableaux) < 2 {
		t.Fatalf("la structure en tableaux devrait survivre au rendu :\n%s", rendu.HTML)
	}
	if attr(tableaux[1], "width") != "600" || !strings.EqualFold(attr(tableaux[1], "align"), "center") {
		t.Error("le tableau de contenu devrait rester centré et à sa largeur après rendu")
	}
	if styles(tableaux[1])["margin"] != "0 auto" {
		t.Errorf("le centrage par marges devrait survivre à l’échappement, style=%q", attr(tableaux[1], "style"))
	}

	// Les variables deviennent de vraies valeurs, et le bouton garde sa cible.
	var bouton *xhtml.Node
	for _, lien := range chercher(racine, "a") {
		if strings.Contains(texteNormalise(lien), "Voir mon espace") {
			bouton = lien
		}
	}
	if bouton == nil {
		t.Fatal("le bouton a disparu au rendu")
	}
	if href := attr(bouton, "href"); href != "https://rosera.example/compte" {
		t.Errorf("la destination du bouton devrait être substituée, href=%q", href)
	}
	if styles(bouton)["display"] != "block" {
		t.Error("le bouton devrait rester en bloc après rendu")
	}
	texte := texteNormalise(racine)
	if !strings.Contains(texte, "Bienvenue, Awa") {
		t.Errorf("le prénom devrait être substitué :\n%s", texte)
	}
	if strings.Contains(rendu.HTML, "{{.") {
		t.Errorf("aucune variable ne devrait subsister dans le message envoyé :\n%s", rendu.HTML)
	}
}
