package main

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/aymerick/douceur/css"
	"github.com/aymerick/douceur/parser"
	xhtml "golang.org/x/net/html"
)

/*
 * Conservation des requêtes `@media` d'un export Canva.
 *
 * L'inlining replie les règles ordinaires dans les attributs `style`, et c'est
 * tant mieux : c'est le seul endroit où tous les clients les lisent. Mais une
 * requête `@media` ne peut pas être repliée — elle ne s'applique qu'à
 * certaines tailles d'écran. Le bloc `<style>` étant retiré par le nettoyage,
 * elle disparaissait, et avec elle l'adaptation au téléphone : un tableau figé
 * à 600 px sur un écran de 375 px donne un défilement horizontal.
 *
 * On extrait donc les `@media` avant le nettoyage, on les valide avec la même
 * liste blanche que les styles en ligne, et on réinsère un unique `<style>`
 * vérifié à la fin.
 *
 * Deux différences avec les styles en ligne, et elles comptent :
 *
 *   - `!important` est conservé. Une règle de feuille ne bat pas un style en
 *     ligne sans lui ; le retirer rendrait tout le bloc décoratif ;
 *   - les sélecteurs sont validés à leur tour. Un `<style>` est un élément à
 *     contenu brut : son texte n'est pas échappé au rendu, donc rien ne doit
 *     pouvoir y refermer la balise.
 */

var (
	// Un sélecteur ne contient que de quoi viser une classe, une balise ou un
	// identifiant. Ni `<`, ni `>`, ni accolade, ni commentaire.
	canvaSelecteurSur = regexp.MustCompile(`^[-_.#:, a-zA-Z0-9\[\]="']+$`)
	// Une condition de média : `only screen and (max-width: 600px)`.
	canvaPreludeMediaSur = regexp.MustCompile(`^[-(): ,.%a-zA-Z0-9]+$`)
)

/*
 * extraireMediaCanva rend les requêtes `@media` d'un document, assainies.
 *
 * Le document est lu avant le nettoyage, quand les blocs `<style>` existent
 * encore. Tout ce qui n'est pas une `@media` est ignoré : les règles
 * ordinaires ont déjà été repliées par l'inlining, et les reprendre ici les
 * ferait s'appliquer deux fois.
 */
func extraireMediaCanva(source string) string {
	racine := arbreCanva(source)
	if racine == nil {
		return ""
	}
	var blocs []string
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode || n.Data != "style" {
			return
		}
		var brut strings.Builder
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			if enfant.Type == xhtml.TextNode {
				brut.WriteString(enfant.Data)
			}
		}
		feuille, err := parser.Parse(brut.String())
		if err != nil {
			// Une feuille illisible n'empêche pas l'import : les styles en
			// ligne, eux, sont déjà passés.
			return
		}
		for _, regle := range feuille.Rules {
			if bloc := assainirMediaCanva(regle); bloc != "" {
				blocs = append(blocs, bloc)
			}
		}
	})
	return strings.Join(blocs, "\n")
}

// assainirMediaCanva rend une requête `@media` sûre, ou la chaîne vide.
func assainirMediaCanva(regle *css.Rule) string {
	if regle.Kind != css.AtRule || !strings.EqualFold(regle.Name, "@media") {
		return ""
	}
	prelude := strings.Join(strings.Fields(regle.Prelude), " ")
	if prelude == "" || !canvaPreludeMediaSur.MatchString(prelude) {
		return ""
	}
	var internes []string
	for _, interne := range regle.Rules {
		// Pas de `@media` imbriquée : un seul niveau suffit aux e-mails, et
		// s'en tenir là évite d'avoir à raisonner sur la récursion.
		if interne.Kind != css.QualifiedRule {
			continue
		}
		selecteurs := make([]string, 0, len(interne.Selectors))
		for _, selecteur := range interne.Selectors {
			selecteur = strings.Join(strings.Fields(selecteur), " ")
			if selecteur != "" && canvaSelecteurSur.MatchString(selecteur) {
				selecteurs = append(selecteurs, selecteur)
			}
		}
		if len(selecteurs) == 0 {
			continue
		}
		declarations := assainirDeclarationsMedia(interne.Declarations)
		if declarations == "" {
			continue
		}
		internes = append(internes, fmt.Sprintf("  %s { %s }",
			strings.Join(selecteurs, ", "), declarations))
	}
	if len(internes) == 0 {
		return ""
	}
	return fmt.Sprintf("@media %s {\n%s\n}", prelude, strings.Join(internes, "\n"))
}

/*
 * assainirDeclarationsMedia applique la liste blanche des styles en ligne, en
 * gardant `!important`.
 */
func assainirDeclarationsMedia(declarations []*css.Declaration) string {
	gardees := make([]string, 0, len(declarations))
	for _, declaration := range declarations {
		nom := strings.ToLower(strings.TrimSpace(declaration.Property))
		valeur := strings.Join(strings.Fields(declaration.Value), " ")
		if nom == "" || valeur == "" {
			continue
		}
		if nom == "font-family" {
			valeur = policeSure(valeur)
		}
		if valeur == "" || !proprieteCSSSure(nom) || !valeurCSSSure(valeur) {
			continue
		}
		if declaration.Important {
			valeur += " !important"
		}
		gardees = append(gardees, nom+": "+valeur)
	}
	if len(gardees) == 0 {
		return ""
	}
	return strings.Join(gardees, "; ") + ";"
}

/*
 * reinsererMediaCanva replace un unique `<style>` dans l'en-tête du document
 * nettoyé.
 *
 * Le contenu a été validé déclaration par déclaration ; on refuse malgré tout
 * la moindre trace de `<`, par principe : un `<style>` est rendu tel quel,
 * sans échappement, et c'est la seule façon d'en sortir.
 */
func reinsererMediaCanva(htmlNettoye, feuille string) (string, error) {
	feuille = strings.TrimSpace(feuille)
	if feuille == "" {
		return htmlNettoye, nil
	}
	if strings.ContainsAny(feuille, "<>") {
		return htmlNettoye, nil
	}
	racine, err := xhtml.Parse(strings.NewReader(htmlNettoye))
	if err != nil {
		return "", err
	}
	var tete *xhtml.Node
	parcourirCanva(racine, func(n *xhtml.Node) {
		if tete == nil && n.Type == xhtml.ElementNode && n.Data == "head" {
			tete = n
		}
	})
	if tete == nil {
		return htmlNettoye, nil
	}
	bloc := &xhtml.Node{Type: xhtml.ElementNode, Data: "style",
		Attr: []xhtml.Attribute{{Key: "type", Val: "text/css"}}}
	bloc.AppendChild(&xhtml.Node{Type: xhtml.TextNode, Data: "\n" + feuille + "\n"})
	tete.AppendChild(bloc)

	var sortie strings.Builder
	if err := xhtml.Render(&sortie, racine); err != nil {
		return "", err
	}
	return sortie.String(), nil
}
