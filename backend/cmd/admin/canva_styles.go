package main

import (
	"fmt"
	htmltemplate "html/template"
	"regexp"
	"sort"
	"strings"

	xhtml "golang.org/x/net/html"
)

/*
 * Nettoyage des styles d'un export Canva au format e-mail.
 *
 * bluemonday valide les déclarations CSS avec sa propre grammaire, et c'est
 * une bonne grammaire — mais elle ne connaît que des propriétés standard. Or
 * un export e-mail repose sur deux familles qu'elle ignore et jette donc
 * entièrement :
 *
 *   - les directives `mso-*`, lues par le seul Outlook. `mso-table-lspace` et
 *     `mso-table-rspace` suppriment l'espacement que Outlook ajoute autour des
 *     tableaux ; sans elles, la mise en page se disloque — dans Outlook
 *     uniquement, donc sans que l'aperçu le montre ;
 *   - les propriétés à préfixe vendeur, `-webkit-text-size-adjust` en tête,
 *     qui empêchent iOS et Android de regrossir le texte.
 *
 * Elle refuse aussi des valeurs pourtant courantes : `border: 0px solid
 * transparent` (le mot-clé `transparent`) ou un fond en `url(...)`.
 *
 * On valide donc les styles ici, avant elle, et on lui demande seulement de
 * vérifier la forme du résultat. La protection ne faiblit pas, elle change de
 * main : liste blanche de propriétés, grammaire de valeurs stricte, et refus
 * de tout ce qui pourrait exécuter quoi que ce soit — `expression()`,
 * `behavior`, `-moz-binding`, `javascript:`, `@import`. Une `url()` n'est
 * acceptée qu'en HTTPS.
 */

// canvaProprietesSures liste les propriétés transmises telles quelles.
var canvaProprietesSures = map[string]bool{}

func init() {
	for _, nom := range []string{
		// Boîte et structure.
		"background", "background-color", "background-image", "background-position",
		"background-repeat", "background-size", "border", "border-bottom", "border-collapse",
		"border-color", "border-left", "border-radius", "border-right", "border-spacing",
		"border-style", "border-top", "border-width", "box-sizing", "display", "height",
		"margin", "margin-bottom", "margin-left", "margin-right", "margin-top",
		"max-height", "max-width", "min-height", "min-width", "padding", "padding-bottom",
		"padding-left", "padding-right", "padding-top", "table-layout", "vertical-align",
		"width",
		// Angles arrondis détaillés : Canva les écrit coin par coin.
		"border-bottom-left-radius", "border-bottom-right-radius",
		"border-top-left-radius", "border-top-right-radius",
		// Bordures détaillées.
		"border-bottom-color", "border-bottom-style", "border-bottom-width",
		"border-left-color", "border-left-style", "border-left-width",
		"border-right-color", "border-right-style", "border-right-width",
		"border-top-color", "border-top-style", "border-top-width",
		// Typographie.
		"color", "direction", "font", "font-family", "font-size", "font-style",
		"font-weight", "letter-spacing", "line-height", "list-style", "list-style-type",
		"opacity", "text-align", "text-decoration", "text-indent", "text-transform",
		"white-space", "word-break", "word-wrap", "overflow-wrap", "text-size-adjust",
		"box-shadow",
	} {
		canvaProprietesSures[nom] = true
	}
}

// canvaPrefixesSurs : familles acceptées au-delà de la liste nominative.
var canvaPrefixesSurs = []string{"mso-", "-webkit-text-size-adjust", "-ms-text-size-adjust"}

var (
	canvaNomPropriete = regexp.MustCompile(`^-?[a-zA-Z][a-zA-Z0-9-]*$`)
	// Une valeur ne contient que des caractères de mise en forme. Les
	// guillemets servent aux noms de police, les deux-points aux URL — dont le
	// schéma reste contrôlé plus bas et par la liste de mots interdits.
	canvaValeurSure = regexp.MustCompile(`^[-#%.,+/():'" a-zA-Z0-9]*$`)
	// Une url() ne pointe qu'en HTTPS, et rien d'autre.
	canvaURLDansValeur = regexp.MustCompile(`(?i)url\(\s*['"]?([^'")]*)['"]?\s*\)`)
	// Forme finale admise pour l'attribut style, vérifiée par bluemonday.
	canvaStyleFinal = regexp.MustCompile(`^[-#%.,+/()'": ;a-zA-Z0-9]*$`)
)

// canvaMotsInterdits : tout ce qui pourrait déclencher une exécution.
var canvaMotsInterdits = []string{
	"expression", "javascript:", "vbscript:", "behavior", "binding",
	"@import", "\\", "<", ">", "data:",
}

// valeurCSSSure dit si une valeur de déclaration peut être transmise.
func valeurCSSSure(valeur string) bool {
	minuscule := strings.ToLower(valeur)
	// Les mots interdits sont aussi cherchés espaces retirés : les valeurs
	// arrivent désormais avec leurs blancs ramenés à de simples espaces, et
	// `java script:` ne doit pas passer là où `javascript:` est refusé.
	compacte := strings.Join(strings.Fields(minuscule), "")
	for _, interdit := range canvaMotsInterdits {
		if strings.Contains(minuscule, interdit) || strings.Contains(compacte, interdit) {
			return false
		}
	}
	if !canvaValeurSure.MatchString(valeur) {
		return false
	}
	// Une url() doit viser HTTPS. Les parenthèses restantes (calc, rgb…) sont
	// inoffensives mais on refuse toute url() non conforme.
	if strings.Contains(minuscule, "url(") {
		correspondances := canvaURLDansValeur.FindAllStringSubmatch(valeur, -1)
		if len(correspondances) == 0 {
			return false
		}
		for _, correspondance := range correspondances {
			if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(correspondance[1])), "https://") {
				return false
			}
		}
	}
	return true
}

// proprieteCSSSure dit si un nom de propriété est admis.
func proprieteCSSSure(nom string) bool {
	if !canvaNomPropriete.MatchString(nom) {
		return false
	}
	if canvaProprietesSures[nom] {
		return true
	}
	for _, prefixe := range canvaPrefixesSurs {
		if strings.HasPrefix(nom, prefixe) {
			return true
		}
	}
	return false
}

/*
 * assainirStyleCanva réécrit une déclaration de style sous forme canonique.
 *
 * Trier les propriétés rend le résultat reproductible — utile pour les tests
 * comme pour comparer deux imports successifs.
 */
func assainirStyleCanva(brut string) string {
	gardees := map[string]string{}
	for _, declaration := range strings.Split(brut, ";") {
		nom, valeur, trouve := strings.Cut(declaration, ":")
		if !trouve {
			continue
		}
		nom = strings.ToLower(strings.TrimSpace(nom))
		/*
		 * Canva coupe certaines valeurs sur plusieurs lignes —
		 * `padding:0px⏎ 0px⏎ 24px⏎ 0px`. Pour CSS, saut de ligne et tabulation
		 * valent une espace ; la grammaire ci-dessous n'admet que l'espace, et
		 * la marge entière tombait. On ramène donc tout blanc à une espace.
		 */
		valeur = strings.Join(strings.Fields(valeur), " ")
		if nom == "" || valeur == "" {
			continue
		}
		if strings.HasSuffix(strings.ToLower(valeur), "!important") {
			valeur = strings.TrimSpace(valeur[:len(valeur)-len("!important")])
		}
		if nom == "font-family" {
			valeur = policeSure(valeur)
		}
		if valeur == "" || !proprieteCSSSure(nom) || !valeurCSSSure(valeur) {
			continue
		}
		gardees[nom] = valeur
	}
	if len(gardees) == 0 {
		return ""
	}
	noms := make([]string, 0, len(gardees))
	for nom := range gardees {
		noms = append(noms, nom)
	}
	sort.Strings(noms)
	morceaux := make([]string, 0, len(noms))
	for _, nom := range noms {
		morceaux = append(morceaux, nom+": "+gardees[nom])
	}
	return strings.Join(morceaux, "; ")
}

// assainirStylesDuDocument applique le nettoyage à tout l'arbre.
func assainirStylesDuDocument(source string) (string, error) {
	racine, err := xhtml.Parse(strings.NewReader(source))
	if err != nil {
		return "", err
	}
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode {
			for index, attribut := range n.Attr {
				if !strings.EqualFold(attribut.Key, "style") {
					continue
				}
				n.Attr[index].Val = assainirStyleCanva(attribut.Val)
			}
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	var sortie strings.Builder
	if err := xhtml.Render(&sortie, racine); err != nil {
		return "", err
	}
	return sortie.String(), nil
}

/*
 * terminerStylesEnLigne ajoute le « ; » final à chaque attribut `style`.
 *
 * C'est la parade au défaut de douceur décrit dans convertirCanvaEmailHTML :
 * avec le point-virgule, la dernière déclaration est lue comme les autres. Le
 * contenu des déclarations n'est pas touché ; leur validation reste celle
 * d'assainirStylesDuDocument.
 */
func terminerStylesEnLigne(source string) (string, error) {
	racine, err := xhtml.Parse(strings.NewReader(source))
	if err != nil {
		return "", err
	}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode {
			return
		}
		for index, attribut := range n.Attr {
			if !strings.EqualFold(attribut.Key, "style") {
				continue
			}
			valeur := strings.TrimSpace(attribut.Val)
			if valeur != "" && !strings.HasSuffix(valeur, ";") {
				valeur += ";"
			}
			n.Attr[index].Val = valeur
		}
	})
	var sortie strings.Builder
	if err := xhtml.Render(&sortie, racine); err != nil {
		return "", err
	}
	return sortie.String(), nil
}

// declarationsVides compte, par propriété, les déclarations écrites sans
// valeur (`padding: ;`) dans les attributs `style` du document.
func declarationsVides(source string) map[string]int {
	vides := map[string]int{}
	parcourirCanva(arbreCanva(source), func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode {
			return
		}
		for _, attribut := range n.Attr {
			if !strings.EqualFold(attribut.Key, "style") {
				continue
			}
			for _, declaration := range strings.Split(attribut.Val, ";") {
				nom, valeur, trouve := strings.Cut(declaration, ":")
				nom = strings.ToLower(strings.TrimSpace(nom))
				if trouve && nom != "" && strings.TrimSpace(valeur) == "" {
					vides[nom]++
				}
			}
		}
	})
	return vides
}

// declarationsPerdues liste les propriétés vidées entre deux états.
func declarationsPerdues(avant, apres map[string]int) []string {
	perdues := []string{}
	for nom, nombre := range apres {
		if nombre > avant[nom] {
			perdues = append(perdues, fmt.Sprintf("%s (%d)", nom, nombre-avant[nom]))
		}
	}
	sort.Strings(perdues)
	return perdues
}

/*
 * verifierGabaritCanva s'assure que le HTML final est un gabarit Go valide.
 *
 * Sans ce contrôle, une balise de fusion étrangère est enregistrée sans bruit
 * et ne se manifeste qu'à l'envoi, sur un e-mail qui ne part pas. L'erreur est
 * rendue sous la même forme que les autres refus d'import, pour que le
 * back-office l'affiche avec la marche à suivre.
 */
func verifierGabaritCanva(html string) error {
	if _, err := htmltemplate.New("canva-verification").Parse(html); err != nil {
		return &canvaLayoutError{Problemes: []string{
			"le design contient une balise que ROSERA ne sait pas interpréter — " +
				"n’utilisez que les variables documentées, par exemple {{.FirstName}} " +
				"ou {{.ActionURL}} (détail : " + err.Error() + ")",
		}}
	}
	return nil
}
