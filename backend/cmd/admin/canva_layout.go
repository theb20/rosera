package main

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	xhtml "golang.org/x/net/html"
)

/*
 * Traduction d'une maquette Canva en structure d'e-mail.
 *
 * Canva exporte une page web : une scène de taille fixe, dont chaque élément
 * est un calque en `position: absolute` placé au pixel près. Gmail, Outlook et
 * les clients mobiles suppriment ce positionnement — tout retombe alors dans le
 * flux du document, collé à gauche, et un bouton perd jusqu'à sa hauteur parce
 * qu'un `<a>` reste un élément en ligne.
 *
 * Plutôt que de rendre ces propriétés — ce qui donnerait un aperçu fidèle et un
 * message reçu faux —, on convertit la géométrie en une structure que tous les
 * clients savent lire : un tableau d'une colonne, un calque par ligne, et les
 * distances d'origine traduites en marges intérieures.
 *
 *   left: 60px, width: 480px, dans une scène de 600   →   padding: 0 60px
 *   left: 200px, width: 200px                         →   padding: 0 200px
 *
 * La position horizontale est ainsi conservée au pixel, sans un seul
 * `position`. Les écarts verticaux deviennent des marges hautes, calculées
 * d'un calque au suivant.
 *
 * Ce qui ne se traduit pas fidèlement n'est pas enregistré à moitié : la
 * conversion échoue et nomme les éléments à reprendre dans Canva. Un modèle
 * à moitié juste part quand même aux clientes.
 */

/** Hauteur de scène au-delà de laquelle on refuse : ce n'est plus un e-mail. */
const canvaLargeurMax = 900

/** Tolérance de recouvrement entre deux calques, en pixels. */
const canvaTolerance = 2.0

// canvaLayoutError énumère ce qui empêche une conversion fidèle.
//
// Un seul message par défaut constaté, écrit pour la personne qui tient la
// maquette : il doit lui dire quoi reprendre dans Canva, pas décrire l'état
// interne du convertisseur.
type canvaLayoutError struct {
	Problemes []string
}

func (e *canvaLayoutError) Error() string {
	return "maquette Canva non convertible : " + strings.Join(e.Problemes, " · ")
}

// canvaBox est la position d'un calque dans sa scène, en pixels.
type canvaBox struct {
	gauche, haut, largeur, hauteur float64
}

func (b canvaBox) bas() float64    { return b.haut + b.hauteur }
func (b canvaBox) droite() float64 { return b.gauche + b.largeur }

// canvaCalque : un élément positionné, avec sa géométrie et son style.
type canvaCalque struct {
	noeud  *xhtml.Node
	boite  canvaBox
	styles map[string]string
}

/*
 * Styles repris du calque vers sa cellule.
 *
 * Tout ce qui décrit le texte et le fond, et rien de ce qui décrit la place :
 * la place est désormais portée par la structure du tableau.
 *
 * `height` n'en fait pas partie, volontairement. La police de Canva ne se
 * charge pas dans un e-mail ; le texte se replie donc sur une autre fonte et
 * peut demander une ligne de plus. Une hauteur fixe le couperait.
 */
var canvaStylesRepris = []string{
	"background-color", "background-image", "background-position",
	"background-repeat", "background-size", "border", "border-bottom",
	"border-left", "border-radius", "border-right", "border-top", "color",
	"font", "font-family", "font-size", "font-style", "font-weight", "letter-spacing",
	"line-height", "text-align", "text-decoration", "text-transform",
}

// styleDeNoeud lit l'attribut `style` d'un élément.
func styleDeNoeud(noeud *xhtml.Node) map[string]string {
	styles := map[string]string{}
	for _, attribut := range noeud.Attr {
		if !strings.EqualFold(attribut.Key, "style") {
			continue
		}
		for _, declaration := range strings.Split(attribut.Val, ";") {
			nom, valeur, trouve := strings.Cut(declaration, ":")
			if !trouve {
				continue
			}
			cle := strings.ToLower(strings.TrimSpace(nom))
			valeur = strings.TrimSpace(valeur)
			if cle == "font-family" {
				valeur = policeSure(valeur)
			}
			styles[cle] = valeur
		}
	}
	return styles
}

// canvaPolicesGeneriques recense les familles génériques de CSS.
var canvaPolicesGeneriques = map[string]bool{
	"serif": true, "sans-serif": true, "monospace": true,
	"cursive": true, "fantasy": true, "system-ui": true,
}

// canvaNomDePolice n'accepte qu'un nom de famille simple : lettres, chiffres,
// espaces et traits d'union.
var canvaNomDePolice = regexp.MustCompile(`^[A-Za-z0-9 -]+$`)

/*
 * policeSure réécrit une pile de polices pour qu'elle traverse le nettoyage.
 *
 * Canva exporte `font-family: "Canva Sans", sans-serif`. Les guillemets font
 * rejeter la déclaration entière par la politique de nettoyage : le texte
 * perdrait alors jusqu'à son repli `sans-serif` et hériterait de la fonte par
 * défaut du client, souvent une serif. On retire donc les guillemets, on écarte
 * les noms que la politique refuserait de toute façon, et on garantit une
 * famille générique en fin de pile.
 */
func policeSure(valeur string) string {
	noms := make([]string, 0, 4)
	generique := false
	for _, nom := range strings.Split(valeur, ",") {
		nom = strings.TrimSpace(nom)
		nom = strings.Trim(nom, `"'`)
		nom = strings.TrimSpace(nom)
		if nom == "" || !canvaNomDePolice.MatchString(nom) {
			continue
		}
		if canvaPolicesGeneriques[strings.ToLower(nom)] {
			generique = true
		}
		noms = append(noms, nom)
	}
	if len(noms) == 0 {
		return ""
	}
	if !generique {
		noms = append(noms, "sans-serif")
	}
	return strings.Join(noms, ", ")
}

// styleEnTexte rend une déclaration de style, triée pour être reproductible.
func styleEnTexte(styles map[string]string) string {
	noms := make([]string, 0, len(styles))
	for nom, valeur := range styles {
		if strings.TrimSpace(valeur) != "" {
			noms = append(noms, nom)
		}
	}
	sort.Strings(noms)
	morceaux := make([]string, 0, len(noms))
	for _, nom := range noms {
		morceaux = append(morceaux, nom+": "+styles[nom])
	}
	return strings.Join(morceaux, "; ")
}

// pixels lit une longueur CSS exprimée en pixels.
func pixels(valeur string) (float64, bool) {
	valeur = strings.TrimSpace(strings.ToLower(valeur))
	if valeur == "0" {
		return 0, true
	}
	if !strings.HasSuffix(valeur, "px") {
		return 0, false
	}
	nombre, err := strconv.ParseFloat(strings.TrimSpace(strings.TrimSuffix(valeur, "px")), 64)
	if err != nil {
		return 0, false
	}
	return nombre, true
}

func attribut(noeud *xhtml.Node, nom string) string {
	for _, a := range noeud.Attr {
		if strings.EqualFold(a.Key, nom) {
			return a.Val
		}
	}
	return ""
}

// element construit un élément, les attributs donnés par paires nom/valeur.
func element(nom string, paires ...string) *xhtml.Node {
	noeud := &xhtml.Node{Type: xhtml.ElementNode, Data: nom}
	for i := 0; i+1 < len(paires); i += 2 {
		if paires[i+1] == "" {
			continue
		}
		noeud.Attr = append(noeud.Attr, xhtml.Attribute{Key: paires[i], Val: paires[i+1]})
	}
	return noeud
}

func enfantsElements(noeud *xhtml.Node) []*xhtml.Node {
	var liste []*xhtml.Node
	for enfant := noeud.FirstChild; enfant != nil; enfant = enfant.NextSibling {
		if enfant.Type == xhtml.ElementNode {
			liste = append(liste, enfant)
		}
	}
	return liste
}

// deplacerEnfants transfère les enfants de `source` dans `cible`.
func deplacerEnfants(source, cible *xhtml.Node) {
	for enfant := source.FirstChild; enfant != nil; {
		suivant := enfant.NextSibling
		source.RemoveChild(enfant)
		cible.AppendChild(enfant)
		enfant = suivant
	}
}

// texteDe rend le texte d'un sous-arbre, espaces normalisés.
func texteDe(noeud *xhtml.Node) string {
	var out strings.Builder
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.TextNode {
			out.WriteString(n.Data)
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(noeud)
	return strings.TrimSpace(strings.Join(strings.Fields(out.String()), " "))
}

// trouverPremier renvoie le premier descendant portant ce nom de balise.
func trouverPremier(racine *xhtml.Node, nom string) *xhtml.Node {
	var trouve *xhtml.Node
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if trouve != nil {
			return
		}
		if n.Type == xhtml.ElementNode && strings.EqualFold(n.Data, nom) {
			trouve = n
			return
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return trouve
}

func compterBalises(racine *xhtml.Node, noms ...string) int {
	total := 0
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode {
			for _, nom := range noms {
				if strings.EqualFold(n.Data, nom) {
					total++
					break
				}
			}
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return total
}

/*
 * normalizeCanvaLayout convertit les scènes en calques d'un export Canva en
 * tableaux d'e-mail.
 *
 * Appelée après l'inlining — la géométrie est alors sur chaque élément — et
 * avant le nettoyage, qui retire ensuite ce qui resterait de `position`.
 *
 * Un export sans calque traverse la fonction sans y être touché : toutes les
 * maquettes Canva ne sont pas composées ainsi, et il n'y a rien à reprendre
 * quand la structure est déjà dans le flux.
 */
func normalizeCanvaLayout(source string) (string, error) {
	document, err := xhtml.Parse(strings.NewReader(source))
	if err != nil {
		return "", fmt.Errorf("lecture de l'export Canva : %w", err)
	}

	var problemes []string
	for _, scene := range scenesDe(document) {
		if err := convertirScene(scene, &problemes); err != nil {
			return "", err
		}
	}
	if len(problemes) > 0 {
		return "", &canvaLayoutError{Problemes: problemes}
	}

	var rendu strings.Builder
	if err := xhtml.Render(&rendu, document); err != nil {
		return "", fmt.Errorf("écriture de l'export Canva : %w", err)
	}
	return rendu.String(), nil
}

// scenesDe repère les éléments qui contiennent des calques positionnés.
//
// Les scènes les plus profondes d'abord : convertir une scène mère avant sa
// fille remplacerait la fille par un tableau avant qu'on ait pu la lire.
func scenesDe(racine *xhtml.Node) []*xhtml.Node {
	var scenes []*xhtml.Node
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
		if n.Type != xhtml.ElementNode {
			return
		}
		for _, enfant := range enfantsElements(n) {
			if styleDeNoeud(enfant)["position"] == "absolute" {
				scenes = append(scenes, n)
				return
			}
		}
	}
	parcourir(racine)
	return scenes
}

/*
 * convertirScene remplace une scène par un tableau d'une colonne.
 *
 * `problemes` recueille ce qui n'est pas convertible. La fonction ne renvoie
 * une erreur que sur une panne technique ; un défaut de maquette est ajouté à
 * la liste, pour que l'import les signale tous d'un coup plutôt qu'un par un.
 */
func convertirScene(scene *xhtml.Node, problemes *[]string) error {
	stylesScene := styleDeNoeud(scene)
	largeurScene, ok := pixels(stylesScene["width"])
	if !ok {
		if largeurAttr := attribut(scene, "width"); largeurAttr != "" {
			if valeur, err := strconv.ParseFloat(largeurAttr, 64); err == nil {
				largeurScene, ok = valeur, true
			}
		}
	}
	if !ok || largeurScene <= 0 {
		*problemes = append(*problemes,
			"la page Canva n’annonce pas de largeur fixe en pixels ; donnez-lui une taille de page définie")
		return nil
	}
	// La hauteur de la page donne la marge sous le dernier calque. Elle est
	// facultative : sans elle, le dernier bloc touche simplement le bas.
	hauteurScene, _ := pixels(stylesScene["height"])

	if largeurScene > canvaLargeurMax {
		*problemes = append(*problemes, fmt.Sprintf(
			"la page Canva fait %.0f px de large ; un e-mail ne dépasse pas %d px — réduisez la taille de la page",
			largeurScene, canvaLargeurMax))
		return nil
	}

	var calques []canvaCalque
	for _, enfant := range enfantsElements(scene) {
		styles := styleDeNoeud(enfant)
		if styles["position"] != "absolute" {
			// Un élément déjà dans le flux au milieu de calques : l'ordre
			// d'empilement devient indécidable.
			if texteDe(enfant) != "" || compterBalises(enfant, "img", "svg") > 0 {
				*problemes = append(*problemes,
					"un élément de la page n’est pas un calque positionné ; aplatissez la maquette dans Canva")
			}
			continue
		}
		if compterCalquesImbriques(enfant) > 0 {
			*problemes = append(*problemes, fmt.Sprintf(
				"l’élément « %s » contient lui-même des calques superposés ; dégroupez-le dans Canva",
				nomLisible(enfant)))
			continue
		}
		boite, err := boiteDe(styles)
		if err != nil {
			*problemes = append(*problemes, fmt.Sprintf(
				"l’élément « %s » n’a pas de position exprimée en pixels ; %s",
				nomLisible(enfant), err.Error()))
			continue
		}
		calques = append(calques, canvaCalque{noeud: enfant, boite: boite, styles: styles})
	}
	if len(*problemes) > 0 {
		return nil
	}
	if len(calques) == 0 {
		return nil
	}

	// Un calque qui couvre toute la scène et ne porte ni texte ni image est un
	// fond : il devient la couleur du tableau au lieu d'une ligne vide.
	fond := stylesScene["background-color"]
	imageFond := stylesScene["background-image"]
	restants := calques[:0]
	for _, calque := range calques {
		couvreTout := calque.boite.gauche <= canvaTolerance && calque.boite.haut <= canvaTolerance &&
			calque.boite.largeur >= largeurScene-canvaTolerance
		vide := texteDe(calque.noeud) == "" && compterBalises(calque.noeud, "img", "svg") == 0
		if couvreTout && vide {
			if couleur := calque.styles["background-color"]; couleur != "" {
				fond = couleur
			}
			if image := calque.styles["background-image"]; image != "" {
				imageFond = image
			}
			continue
		}
		restants = append(restants, calque)
	}
	calques = restants

	sort.SliceStable(calques, func(i, j int) bool {
		if calques[i].boite.haut != calques[j].boite.haut {
			return calques[i].boite.haut < calques[j].boite.haut
		}
		return calques[i].boite.gauche < calques[j].boite.gauche
	})

	// Deux calques de contenu qui se chevauchent ne peuvent pas être empilés :
	// l'un passerait sous l'autre, et le message partirait faux.
	for i := 1; i < len(calques); i++ {
		precedent, courant := calques[i-1], calques[i]
		chevauchementVertical := courant.boite.haut < precedent.boite.bas()-canvaTolerance
		chevauchementHorizontal := courant.boite.gauche < precedent.boite.droite()-canvaTolerance &&
			precedent.boite.gauche < courant.boite.droite()-canvaTolerance
		if chevauchementVertical && chevauchementHorizontal {
			*problemes = append(*problemes, fmt.Sprintf(
				"« %s » et « %s » se superposent ; un e-mail empile les blocs, séparez-les verticalement dans Canva",
				nomLisible(precedent.noeud), nomLisible(courant.noeud)))
		}
	}
	if len(*problemes) > 0 {
		return nil
	}

	tableau := construireTableau(calques, largeurScene, hauteurScene, fond, imageFond, problemes)
	if len(*problemes) > 0 {
		return nil
	}

	parent := scene.Parent
	if parent == nil {
		return nil
	}
	parent.InsertBefore(tableau, scene)
	parent.RemoveChild(scene)
	return nil
}

// compterCalquesImbriques compte les descendants eux-mêmes positionnés.
func compterCalquesImbriques(racine *xhtml.Node) int {
	total := 0
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			if enfant.Type == xhtml.ElementNode && styleDeNoeud(enfant)["position"] == "absolute" {
				total++
			}
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return total
}

// boiteDe lit la géométrie d'un calque.
func boiteDe(styles map[string]string) (canvaBox, error) {
	gauche, okGauche := pixels(styles["left"])
	haut, okHaut := pixels(styles["top"])
	largeur, okLargeur := pixels(styles["width"])
	hauteur, okHauteur := pixels(styles["height"])
	if !okGauche || !okHaut {
		return canvaBox{}, fmt.Errorf("sa position dépend de la fenêtre plutôt que de la page")
	}
	if !okLargeur {
		return canvaBox{}, fmt.Errorf("sa largeur n’est pas fixée")
	}
	if !okHauteur {
		hauteur = 0
	}
	return canvaBox{gauche: gauche, haut: haut, largeur: largeur, hauteur: hauteur}, nil
}

// nomLisible désigne un calque dans un message d'erreur, sans jargon.
func nomLisible(noeud *xhtml.Node) string {
	if texte := texteDe(noeud); texte != "" {
		if len([]rune(texte)) > 42 {
			return string([]rune(texte)[:42]) + "…"
		}
		return texte
	}
	if image := trouverPremier(noeud, "img"); image != nil {
		if alt := strings.TrimSpace(attribut(image, "alt")); alt != "" {
			return "image " + alt
		}
		return "une image"
	}
	if trouverPremier(noeud, "svg") != nil {
		return "une forme vectorielle"
	}
	return "un bloc sans texte"
}

/*
 * construireTableau rend la scène sous la forme attendue d'un e-mail.
 *
 * Deux tableaux emboîtés, c'est la charpente que tous les clients savent
 * lire : celui du dehors tient toute la largeur et porte le fond, celui du
 * dedans est centré à la largeur de la page Canva. Le centrage vient du
 * `align="center"` et de `margin: 0 auto` — Outlook lit le premier, les autres
 * le second — et jamais d'un `position`.
 */
func construireTableau(calques []canvaCalque, largeurScene, hauteurScene float64, fond, imageFond string, problemes *[]string) *xhtml.Node {
	largeur := strconv.FormatFloat(largeurScene, 'f', -1, 64)

	stylesExterieur := map[string]string{}
	if fond != "" {
		stylesExterieur["background-color"] = fond
	}
	if imageFond != "" {
		stylesExterieur["background-image"] = imageFond
		stylesExterieur["background-size"] = "cover"
		stylesExterieur["background-position"] = "center"
	}
	exterieur := element("table",
		"role", "presentation", "width", "100%", "cellpadding", "0", "cellspacing", "0",
		"border", "0", "bgcolor", couleurAttribut(fond), "style", styleEnTexte(stylesExterieur))
	ligneExterieure := element("tr")
	celluleExterieure := element("td", "align", "center", "style", "padding: 0")
	exterieur.AppendChild(element("tbody"))
	exterieur.LastChild.AppendChild(ligneExterieure)
	ligneExterieure.AppendChild(celluleExterieure)

	interieur := element("table",
		"role", "presentation", "width", largeur, "cellpadding", "0", "cellspacing", "0",
		"border", "0", "align", "center",
		"style", "width: "+largeur+"px; max-width: "+largeur+"px; margin: 0 auto")
	corps := element("tbody")
	interieur.AppendChild(corps)
	celluleExterieure.AppendChild(interieur)

	basPrecedent := 0.0
	for index, calque := range calques {
		// Sous le dernier calque, la marge est celle que la page laisse
		// jusqu'à son bord ; ailleurs, la cellule suivante porte l'écart.
		margeBasse := 0.0
		if index == len(calques)-1 && hauteurScene > 0 {
			margeBasse = arrondiPositif(hauteurScene - calque.boite.bas())
		}
		cellule := celluleDeCalque(calque, largeurScene, basPrecedent, margeBasse, problemes)
		if cellule == nil {
			continue
		}
		ligne := element("tr")
		ligne.AppendChild(cellule)
		corps.AppendChild(ligne)
		basPrecedent = calque.boite.bas()
	}
	return exterieur
}

// couleurAttribut n'accepte qu'une couleur littérale pour l'attribut `bgcolor`.
//
// Une fonction CSS (`var()`, `rgba()`) n'a pas sa place dans un attribut que
// lisent les vieux Outlook ; elle reste dans le style, où le nettoyage la
// contrôle.
func couleurAttribut(valeur string) string {
	valeur = strings.TrimSpace(valeur)
	if valeur == "" || strings.ContainsAny(valeur, "(){}\"'") {
		return ""
	}
	return valeur
}

/*
 * celluleDeCalque rend un calque en cellule de tableau.
 *
 * La position horizontale devient une marge intérieure : un calque posé à
 * `left: 60px` et large de 480 dans une page de 600 donne `padding: 0 60px`.
 * La distance au calque précédent devient la marge haute. Le résultat tient
 * la même place qu'en Canva, sans positionnement.
 */
func celluleDeCalque(calque canvaCalque, largeurScene, basPrecedent, margeBasse float64, problemes *[]string) *xhtml.Node {
	marges := [4]float64{
		arrondiPositif(calque.boite.haut - basPrecedent),
		arrondiPositif(largeurScene - calque.boite.droite()),
		margeBasse,
		arrondiPositif(calque.boite.gauche),
	}

	styles := map[string]string{"padding": margesEnTexte(marges)}
	for _, nom := range canvaStylesRepris {
		if valeur := calque.styles[nom]; valeur != "" {
			styles[nom] = valeur
		}
	}
	// Un bouton porte son fond sur sa propre cellule, pas sur la pleine
	// largeur : laissé ici, l'aplat s'étendrait d'un bord à l'autre.
	estBouton := boutonDe(calque.noeud) != nil
	if estBouton {
		delete(styles, "background-color")
		delete(styles, "border-radius")
	}

	alignement := alignementDe(calque, largeurScene)
	cellule := element("td", "align", alignement, "valign", "top", "style", styleEnTexte(styles))

	switch {
	case estBouton:
		cellule.AppendChild(construireBouton(calque, alignement))
	case trouverPremier(calque.noeud, "svg") != nil:
		contenu := convertirForme(calque, problemes)
		if contenu == nil {
			return nil
		}
		cellule.AppendChild(contenu)
	default:
		preparerImages(calque.noeud)
		deplacerEnfants(calque.noeud, cellule)
	}
	return cellule
}

func arrondiPositif(valeur float64) float64 {
	if valeur < 0 {
		return 0
	}
	return float64(int(valeur + 0.5))
}

func margesEnTexte(marges [4]float64) string {
	morceaux := make([]string, 0, 4)
	for _, marge := range marges {
		morceaux = append(morceaux, strconv.FormatFloat(marge, 'f', -1, 64)+"px")
	}
	return strings.Join(morceaux, " ")
}

/*
 * alignementDe retrouve l'intention d'alignement depuis la géométrie.
 *
 * Un calque dont les marges gauche et droite sont égales était centré ; collé
 * au bord gauche, il était aligné à gauche. L'attribut `align` double le
 * `text-align` du style : Outlook pour Windows ignore le second sur une
 * cellule, pas le premier.
 */
func alignementDe(calque canvaCalque, largeurScene float64) string {
	gauche := calque.boite.gauche
	droite := largeurScene - calque.boite.droite()
	tolerance := largeurScene * 0.02
	switch {
	case gauche <= canvaTolerance && droite <= canvaTolerance:
		if texteAlign := calque.styles["text-align"]; texteAlign != "" {
			return texteAlign
		}
		return "center"
	case abs(gauche-droite) <= tolerance:
		return "center"
	case gauche < droite:
		return "left"
	default:
		return "right"
	}
}

func abs(valeur float64) float64 {
	if valeur < 0 {
		return -valeur
	}
	return valeur
}

// boutonDe reconnaît un calque qui est un lien à fond coloré.
func boutonDe(noeud *xhtml.Node) *xhtml.Node {
	if strings.EqualFold(noeud.Data, "a") && attribut(noeud, "href") != "" {
		return noeud
	}
	enfants := enfantsElements(noeud)
	if len(enfants) == 1 && strings.EqualFold(enfants[0].Data, "a") && attribut(enfants[0], "href") != "" {
		return enfants[0]
	}
	return nil
}

/*
 * construireBouton rend un bouton que Gmail et Outlook affichent.
 *
 * Un `<a>` reste un élément en ligne : une largeur et une hauteur posées
 * dessus sont ignorées, et le fond se réduit à la hauteur du texte — c'est
 * exactement le bouton « aplati » que produisait l'import. Le remède tient
 * depuis toujours dans un tableau d'une cellule : c'est la cellule qui porte
 * le fond, la taille et les coins, et le lien y est rendu en bloc pour que
 * toute la surface soit cliquable.
 *
 * Outlook pour Windows ignore `border-radius` : le bouton y sera à angles
 * droits, dans la bonne couleur et à la bonne taille. C'est le repli voulu.
 */
func construireBouton(calque canvaCalque, alignement string) *xhtml.Node {
	lien := boutonDe(calque.noeud)
	largeur := strconv.FormatFloat(calque.boite.largeur, 'f', -1, 64)
	hauteur := strconv.FormatFloat(calque.boite.hauteur, 'f', -1, 64)

	fond := calque.styles["background-color"]
	if interne := styleDeNoeud(lien)["background-color"]; interne != "" {
		fond = interne
	}
	rayon := calque.styles["border-radius"]
	if interne := styleDeNoeud(lien)["border-radius"]; interne != "" {
		rayon = interne
	}

	stylesCellule := map[string]string{"text-align": "center"}
	if fond != "" {
		stylesCellule["background-color"] = fond
	}
	if rayon != "" {
		stylesCellule["border-radius"] = rayon
	}
	if calque.boite.hauteur > 0 {
		stylesCellule["height"] = hauteur + "px"
	}

	tableau := element("table",
		"role", "presentation", "width", largeur, "cellpadding", "0", "cellspacing", "0",
		"border", "0", "align", alignement,
		"style", "width: "+largeur+"px; max-width: 100%")
	corps := element("tbody")
	ligne := element("tr")
	cellule := element("td",
		"align", "center", "valign", "middle", "bgcolor", couleurAttribut(fond),
		"height", hauteurAttribut(calque.boite.hauteur),
		"style", styleEnTexte(stylesCellule))
	tableau.AppendChild(corps)
	corps.AppendChild(ligne)
	ligne.AppendChild(cellule)

	// Le lien devient un bloc à la hauteur de la cellule : la ligne de texte y
	// est centrée verticalement sans dépendre de `vertical-align`, que les
	// clients de messagerie traitent chacun à leur façon.
	stylesLien := map[string]string{"display": "block", "text-decoration": "none"}
	for _, nom := range []string{"color", "font-family", "font-size", "font-weight",
		"letter-spacing", "text-transform"} {
		if valeur := styleDuTexte(lien, nom); valeur != "" {
			stylesLien[nom] = valeur
		}
	}
	if calque.boite.hauteur > 0 {
		stylesLien["line-height"] = hauteur + "px"
	}
	nouveauLien := element("a", "href", attribut(lien, "href"), "style", styleEnTexte(stylesLien))
	nouveauLien.AppendChild(&xhtml.Node{Type: xhtml.TextNode, Data: texteDe(lien)})
	cellule.AppendChild(nouveauLien)
	return tableau
}

func hauteurAttribut(hauteur float64) string {
	if hauteur <= 0 {
		return ""
	}
	return strconv.FormatFloat(hauteur, 'f', -1, 64)
}

// styleDuTexte cherche une propriété sur l'élément puis sur ses descendants :
// Canva pose souvent la typographie sur un `<span>` intérieur.
func styleDuTexte(racine *xhtml.Node, nom string) string {
	var trouve string
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if trouve != "" {
			return
		}
		if n.Type == xhtml.ElementNode {
			if valeur := styleDeNoeud(n)[nom]; valeur != "" {
				trouve = valeur
				return
			}
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
	return trouve
}

/*
 * convertirForme traite les formes vectorielles de Canva.
 *
 * Gmail et Outlook n'affichent pas de SVG. Une forme pleine — un rond, un
 * rectangle — se rend néanmoins fidèlement par une cellule colorée, et c'est ce
 * qu'on fait. Toute forme plus riche (tracés, dégradés, texte vectoriel) n'a
 * pas d'équivalent sûr : plutôt que de la faire disparaître en silence, on
 * demande de la remplacer par une image dans Canva.
 */
func convertirForme(calque canvaCalque, problemes *[]string) *xhtml.Node {
	forme := trouverPremier(calque.noeud, "svg")
	enfants := enfantsElements(forme)
	if len(enfants) != 1 || compterBalises(forme, "path", "text", "image", "lineargradient", "radialgradient") > 0 {
		*problemes = append(*problemes, fmt.Sprintf(
			"« %s » est une forme vectorielle que les messageries n’affichent pas ; remplacez-la par une image dans Canva",
			nomLisible(calque.noeud)))
		return nil
	}
	forme2 := enfants[0]
	couleur := attribut(forme2, "fill")
	if couleur == "" {
		couleur = styleDeNoeud(forme2)["fill"]
	}
	if couleur == "" || couleur == "none" {
		*problemes = append(*problemes, fmt.Sprintf(
			"« %s » est une forme sans remplissage uni ; remplacez-la par une image dans Canva",
			nomLisible(calque.noeud)))
		return nil
	}

	cote := calque.boite.largeur
	if calque.boite.hauteur > 0 && calque.boite.hauteur < cote {
		cote = calque.boite.hauteur
	}
	taille := strconv.FormatFloat(cote, 'f', -1, 64)
	styles := map[string]string{
		"background-color": couleur,
		"width":            taille + "px",
		"height":           taille + "px",
		"font-size":        "1px",
		"line-height":      taille + "px",
	}
	if strings.EqualFold(forme2.Data, "circle") || strings.EqualFold(forme2.Data, "ellipse") {
		styles["border-radius"] = taille + "px"
	}

	tableau := element("table", "role", "presentation", "cellpadding", "0", "cellspacing", "0",
		"border", "0", "align", "center", "style", "margin: 0 auto")
	corps := element("tbody")
	ligne := element("tr")
	cellule := element("td",
		"width", taille, "height", taille, "bgcolor", couleurAttribut(couleur),
		"style", styleEnTexte(styles))
	// Une cellule vide est effondrée par certains clients : une espace
	// insécable lui garde sa hauteur.
	cellule.AppendChild(&xhtml.Node{Type: xhtml.TextNode, Data: "\u00a0"})
	tableau.AppendChild(corps)
	corps.AppendChild(ligne)
	ligne.AppendChild(cellule)
	return tableau
}

/*
 * preparerImages rend les images d'un calque utilisables en e-mail.
 *
 * `display: block` supprime l'espace qu'un navigateur réserve sous une image
 * en ligne — l'origine des filets blancs entre deux blocs. `max-width: 100%`
 * et `height: auto` lui permettent de rétrécir sur un téléphone, où la fenêtre
 * est plus étroite que la page Canva.
 */
func preparerImages(racine *xhtml.Node) {
	var parcourir func(*xhtml.Node)
	parcourir = func(n *xhtml.Node) {
		if n.Type == xhtml.ElementNode && strings.EqualFold(n.Data, "img") {
			styles := styleDeNoeud(n)
			styles["display"] = "block"
			styles["max-width"] = "100%"
			styles["height"] = "auto"
			styles["border"] = "0"
			remplacerStyle(n, styleEnTexte(styles))
		}
		for enfant := n.FirstChild; enfant != nil; enfant = enfant.NextSibling {
			parcourir(enfant)
		}
	}
	parcourir(racine)
}

func remplacerStyle(noeud *xhtml.Node, style string) {
	for i := range noeud.Attr {
		if strings.EqualFold(noeud.Attr[i].Key, "style") {
			noeud.Attr[i].Val = style
			return
		}
	}
	noeud.Attr = append(noeud.Attr, xhtml.Attribute{Key: "style", Val: style})
}
