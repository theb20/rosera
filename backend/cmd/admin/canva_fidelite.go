package main

import (
	"fmt"
	"sort"
	"strings"

	xhtml "golang.org/x/net/html"
)

/*
 * Analyse de fidélité de l'import Canva.
 *
 * L'import peut « réussir » et rendre pourtant un e-mail qui ne ressemble pas
 * à la maquette : une couleur perdue, une image tombée, un titre revenu en
 * texte courant. Rien ne le signalait — le modèle était enregistré, et la
 * différence ne se voyait qu'à l'œil, après coup.
 *
 * Cette analyse compare la maquette juste après l'inlining, quand elle est
 * encore intacte, au HTML final. Tout ce qui a disparu entre les deux est
 * listé. Deux catégories, et la distinction est l'essentiel :
 *
 *   - les retraits VOULUS : `position`, `top`, `left`, `z-index`, `transform`,
 *     `overflow`, les `svg`. La conversion les remplace par une structure de
 *     tableaux ; les voir disparaître est le signe que tout va bien ;
 *   - les pertes À VÉRIFIER : une couleur, une police, une image, un texte,
 *     une marge. Là, le rendu s'écarte vraiment de la maquette.
 *
 * Mélanger les deux rendrait le rapport illisible : c'est précisément parce
 * que tout était mélangé qu'on ne voyait rien.
 */

// canvaProprietesAttendues recense les retraits que la conversion assume.
var canvaProprietesAttendues = map[string]string{
	"position":   "remplacé par la structure en tableaux",
	"top":        "remplacé par les marges hautes des cellules",
	"left":       "remplacé par les marges intérieures des cellules",
	"right":      "remplacé par les marges intérieures des cellules",
	"bottom":     "remplacé par les marges des cellules",
	"z-index":    "sans objet une fois les calques empilés",
	"transform":  "non lu par Gmail et Outlook",
	"overflow":   "non lu par Gmail et Outlook",
	"float":      "non fiable en e-mail",
	"visibility": "non lu par Gmail et Outlook",
	"box-sizing": "non lu par Outlook",
	"content":    "sans objet hors pseudo-éléments",
	"cursor":     "sans objet dans un e-mail",
	"transition": "sans objet dans un e-mail",
	"animation":  "sans objet dans un e-mail",
	"height":     "volontairement non repris : une hauteur fixe couperait un texte replié sur une autre police",
	/*
	 * `width` quitte les calques, mais ne disparaît pas.
	 *
	 * La largeur d'un calque devient celle du tableau de contenu et les marges
	 * intérieures de sa cellule. La voir chuter sur les `div` est donc normal.
	 * Pour que ce pardon ne masque pas une vraie régression, la largeur du
	 * tableau de contenu est vérifiée séparément, par `verifierStructure`.
	 */
	"width": "déplacé sur le tableau de contenu et les marges des cellules",
}

type canvaPerte struct {
	Categorie string `json:"categorie"`
	Libelle   string `json:"libelle"`
	Detail    string `json:"detail"`
}

type canvaFidelite struct {
	CalquesSource   int          `json:"calquesSource"`
	LignesProduites int          `json:"lignesProduites"`
	Attendues       []canvaPerte `json:"attendues"`
	AVerifier       []canvaPerte `json:"aVerifier"`
	Resume          string       `json:"resume"`
}

// analyserFideliteCanva compare la maquette intacte au HTML final.
func analyserFideliteCanva(etapes canvaEtapesConversion) canvaFidelite {
	/*
	 * Les variables Go sont masquées par des URL temporaires pendant le
	 * nettoyage, puis rétablies. Comparer sans rétablir les mêmes marqueurs des
	 * deux côtés ferait passer chaque variable pour un lien perdu.
	 */
	avant := arbreCanva(canvaTemplateURLsAfterSanitizer.Replace(
		canvaTemplateURLsForSanitizer.Replace(etapes.Inline)))
	apres := arbreCanva(etapes.Nettoye)
	rapport := canvaFidelite{
		CalquesSource:   compterCalquesAbsolus(avant),
		LignesProduites: compterElements(apres, "tr"),
	}

	// Contenu : ce qui doit absolument se retrouver à l'arrivée.
	rapport.ajouterManquants("Image", "les images absentes de l’e-mail final",
		valeursAttribut(avant, "img", "src"), valeursAttribut(apres, "img", "src"))
	rapport.ajouterManquants("Lien", "les destinations perdues",
		valeursAttribut(avant, "a", "href"), valeursAttribut(apres, "a", "href"))
	rapport.ajouterManquants("Texte", "les textes absents de l’e-mail final",
		textesSignificatifs(avant), textesSignificatifs(apres))
	rapport.ajouterManquants("Couleur", "les couleurs qui ne sont plus appliquées",
		couleursCanva(avant), couleursCanva(apres))
	rapport.ajouterManquants("Police", "les familles de police perdues",
		policesCanva(avant), policesCanva(apres))

	// Éléments entièrement retirés.
	for _, balise := range []string{"svg", "video", "iframe", "script", "style", "canvas"} {
		avantN, apresN := compterElements(avant, balise), compterElements(apres, balise)
		if avantN <= apresN {
			continue
		}
		perte := canvaPerte{
			Categorie: "Élément",
			Libelle:   fmt.Sprintf("%d × <%s> retiré(s)", avantN-apresN, balise),
		}
		switch balise {
		case "svg":
			perte.Detail = "les formes vectorielles ne s’affichent pas dans Gmail ni Outlook ; " +
				"les cercles et rectangles unis sont convertis en cellules colorées, les autres doivent " +
				"devenir des images dans Canva"
			rapport.Attendues = append(rapport.Attendues, perte)
		case "style":
			perte.Detail = "les règles ordinaires sont repliées dans les attributs ; " +
				"seules les requêtes @media sont réinsérées, dans un bloc validé"
			rapport.Attendues = append(rapport.Attendues, perte)
		case "script", "iframe", "canvas", "video":
			perte.Detail = "retiré par sécurité ou faute de support en e-mail"
			rapport.Attendues = append(rapport.Attendues, perte)
		}
	}

	// Propriétés CSS : le cœur du sujet.
	avantProps, apresProps := compterProprietes(avant), compterProprietes(apres)
	noms := make([]string, 0, len(avantProps))
	for nom := range avantProps {
		noms = append(noms, nom)
	}
	sort.Strings(noms)
	for _, nom := range noms {
		perdues := avantProps[nom] - apresProps[nom]
		if perdues <= 0 {
			continue
		}
		perte := canvaPerte{
			Categorie: "Style",
			Libelle:   fmt.Sprintf("%s — %d déclaration(s) en moins", nom, perdues),
		}
		if raison, attendu := canvaProprietesAttendues[nom]; attendu {
			perte.Detail = raison
			rapport.Attendues = append(rapport.Attendues, perte)
			continue
		}
		perte.Detail = "retirée au nettoyage et non reprise par la conversion ; " +
			"si le rendu s’écarte de la maquette, regardez ici en premier"
		rapport.AVerifier = append(rapport.AVerifier, perte)
	}

	rapport.verifierStructure(apres)
	rapport.Resume = resumerFidelite(rapport)
	return rapport
}

/*
 * verifierStructure contrôle ce qui tient le rendu une fois les calques partis.
 *
 * Les comparaisons avant/après pardonnent certains retraits parce que la
 * structure est censée en reprendre la charge. Encore faut-il qu'elle l'ait
 * fait : sans tableau de contenu à largeur fixe et centré, l'e-mail s'étale
 * sur toute la fenêtre et le pardon accordé à `width` masquerait la panne.
 */
func (r *canvaFidelite) verifierStructure(apres *xhtml.Node) {
	var contenu *xhtml.Node
	parcourirCanva(apres, func(n *xhtml.Node) {
		if contenu != nil || n.Type != xhtml.ElementNode || n.Data != "table" {
			return
		}
		if strings.TrimSpace(attribut(n, "width")) != "100%" {
			contenu = n
		}
	})
	if contenu == nil {
		r.AVerifier = append(r.AVerifier, canvaPerte{
			Categorie: "Structure",
			Libelle:   "aucun tableau de contenu à largeur fixe",
			Detail:    "sans lui, l’e-mail s’étale sur toute la largeur de la fenêtre",
		})
		return
	}
	if strings.TrimSpace(attribut(contenu, "width")) == "" {
		r.AVerifier = append(r.AVerifier, canvaPerte{
			Categorie: "Structure",
			Libelle:   "le tableau de contenu n’a pas de largeur",
			Detail:    "la largeur de la page Canva n’a pas été reportée",
		})
	}
	centre := strings.EqualFold(strings.TrimSpace(attribut(contenu, "align")), "center")
	marge := strings.Contains(styleDeNoeud(contenu)["margin"], "auto")
	if !centre || !marge {
		r.AVerifier = append(r.AVerifier, canvaPerte{
			Categorie: "Structure",
			Libelle:   "le tableau de contenu n’est pas centré",
			Detail:    "il faut à la fois align=\"center\" pour Outlook et margin: 0 auto pour les autres",
		})
	}
}

// ajouterManquants liste les valeurs présentes avant et absentes après.
func (r *canvaFidelite) ajouterManquants(categorie, detail string, avant, apres map[string]int) {
	manquants := make([]string, 0, 4)
	for valeur, nombre := range avant {
		if apres[valeur] < nombre {
			manquants = append(manquants, valeur)
		}
	}
	if len(manquants) == 0 {
		return
	}
	sort.Strings(manquants)
	for _, valeur := range limiterListe(manquants, 8) {
		r.AVerifier = append(r.AVerifier, canvaPerte{
			Categorie: categorie, Libelle: valeur, Detail: detail,
		})
	}
}

func resumerFidelite(r canvaFidelite) string {
	if len(r.AVerifier) == 0 {
		return fmt.Sprintf(
			"%d calque(s) converti(s) en %d ligne(s) de tableau. Aucune perte inattendue : "+
				"tout ce qui a été retiré l’a été volontairement.",
			r.CalquesSource, r.LignesProduites)
	}
	return fmt.Sprintf(
		"%d calque(s) converti(s) en %d ligne(s) de tableau, mais %d perte(s) inattendue(s) — "+
			"c’est là qu’il faut regarder si le rendu diffère de la maquette.",
		r.CalquesSource, r.LignesProduites, len(r.AVerifier))
}

// --- lecture de l'arbre ---

func arbreCanva(source string) *xhtml.Node {
	if strings.TrimSpace(source) == "" {
		return nil
	}
	racine, err := xhtml.Parse(strings.NewReader(source))
	if err != nil {
		return nil
	}
	return racine
}

func parcourirCanva(racine *xhtml.Node, visite func(*xhtml.Node)) {
	if racine == nil {
		return
	}
	var marcher func(*xhtml.Node)
	marcher = func(n *xhtml.Node) {
		visite(n)
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			marcher(enfant)
		}
	}
	marcher(racine)
}

func compterElements(racine *xhtml.Node, balise string) int {
	total := 0
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode && n.Data == balise {
			total++
		}
	})
	return total
}

func compterCalquesAbsolus(racine *xhtml.Node) int {
	total := 0
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode && styleDeNoeud(n)["position"] == "absolute" {
			total++
		}
	})
	return total
}

func valeursAttribut(racine *xhtml.Node, balise, nom string) map[string]int {
	valeurs := map[string]int{}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode || n.Data != balise {
			return
		}
		if valeur := strings.TrimSpace(attribut(n, nom)); valeur != "" {
			valeurs[valeur]++
		}
	})
	return valeurs
}

/*
 * textesSignificatifs ne retient que les fragments assez longs pour être
 * reconnaissables.
 *
 * La conversion réécrit les espaces et les sauts de ligne : comparer le texte
 * mot à mot produirait un bruit permanent. On compare donc des phrases
 * normalisées, et on ignore ce qui est trop court pour être identifiable.
 */
func textesSignificatifs(racine *xhtml.Node) map[string]int {
	textes := map[string]int{}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.TextNode {
			return
		}
		if parent := n.Parent; parent != nil && (parent.Data == "style" || parent.Data == "script") {
			return
		}
		fragment := strings.Join(strings.Fields(n.Data), " ")
		if len([]rune(fragment)) < 4 {
			return
		}
		textes[fragment]++
	})
	return textes
}

func couleursCanva(racine *xhtml.Node) map[string]int {
	couleurs := map[string]int{}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode {
			return
		}
		styles := styleDeNoeud(n)
		for _, nom := range []string{"color", "background-color"} {
			if valeur := strings.ToLower(strings.TrimSpace(styles[nom])); valeur != "" {
				couleurs[valeur]++
			}
		}
		if valeur := strings.ToLower(strings.TrimSpace(attribut(n, "bgcolor"))); valeur != "" {
			couleurs[valeur]++
		}
	})
	return couleurs
}

func policesCanva(racine *xhtml.Node) map[string]int {
	polices := map[string]int{}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode {
			return
		}
		valeur := strings.TrimSpace(styleDeNoeud(n)["font-family"])
		if valeur == "" {
			return
		}
		// Seule la première famille compte : c'est celle que Canva a choisie.
		premiere := strings.TrimSpace(strings.Trim(strings.Split(valeur, ",")[0], `"'`))
		if premiere != "" {
			polices[premiere]++
		}
	})
	return polices
}

func compterProprietes(racine *xhtml.Node) map[string]int {
	total := map[string]int{}
	parcourirCanva(racine, func(n *xhtml.Node) {
		if n.Type != xhtml.ElementNode {
			return
		}
		for nom, valeur := range styleDeNoeud(n) {
			if strings.TrimSpace(valeur) != "" {
				total[nom]++
			}
		}
	})
	return total
}

func limiterListe(valeurs []string, maximum int) []string {
	if len(valeurs) <= maximum {
		return valeurs
	}
	coupe := append([]string{}, valeurs[:maximum]...)
	return append(coupe, fmt.Sprintf("… et %d autre(s)", len(valeurs)-maximum))
}
