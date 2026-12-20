package main

import (
	"os"
	"strings"
	"testing"

	"github.com/aymerick/douceur/inliner"
	xhtml "golang.org/x/net/html"
)

// premierNoeud retrouve le premier élément du HTML final qui vérifie le critère.
// bluemonday retire les id : on repère les blocs par leur structure.
func premierNoeud(t *testing.T, racine *xhtml.Node, quoi string, critere func(*xhtml.Node) bool) *xhtml.Node {
	t.Helper()
	var trouve *xhtml.Node
	parcourirCanva(racine, func(n *xhtml.Node) {
		if trouve == nil && n.Type == xhtml.ElementNode && critere(n) {
			trouve = n
		}
	})
	if trouve == nil {
		t.Fatalf("%s absent du HTML final", quoi)
	}
	return trouve
}

func tableauAvec(nom, valeur string) func(*xhtml.Node) bool {
	return func(n *xhtml.Node) bool { return n.Data == "table" && attribut(n, nom) == valeur }
}

// premiereCellule rend la première cellule de la première ligne d'un tableau.
func premiereCellule(t *testing.T, tableau *xhtml.Node) *xhtml.Node {
	t.Helper()
	for _, corps := range enfantsElements(tableau) {
		for _, ligne := range enfantsElements(corps) {
			for _, cellule := range enfantsElements(ligne) {
				if cellule.Data == "td" {
					return cellule
				}
			}
		}
	}
	t.Fatalf("tableau sans cellule")
	return nil
}

func noeudParBalise(t *testing.T, racine *xhtml.Node, balise string) *xhtml.Node {
	t.Helper()
	var trouve *xhtml.Node
	parcourirCanva(racine, func(n *xhtml.Node) {
		if trouve == nil && n.Type == xhtml.ElementNode && n.Data == balise {
			trouve = n
		}
	})
	if trouve == nil {
		t.Fatalf("<%s> absent du HTML final", balise)
	}
	return trouve
}

// attendreProprietes compare des valeurs entières, après parsing du style.
func attendreProprietes(t *testing.T, n *xhtml.Node, quoi string, attendues map[string]string) {
	t.Helper()
	styles := styleDeNoeud(n)
	for nom, valeur := range attendues {
		if styles[nom] != valeur {
			t.Errorf("%s : %s = %q, attendu %q (style complet : %q)", quoi, nom, styles[nom], valeur, attribut(n, "style"))
		}
	}
}

/*
 * Régression de l'import « bienvenue » : e-mail Canva déjà en tableaux, dont
 * aucun attribut style ne finit par « ; ». douceur vidait alors la dernière
 * déclaration de chaque élément visé par la feuille — fonds, centrage,
 * largeur maximale — et le validateur CSS rejetait une marge écrite sur
 * plusieurs lignes.
 */
func TestCanvaCourrielStylesFinauxConserves(t *testing.T) {
	source, err := os.ReadFile("testdata/canva-export-courriel-styles-finaux.html")
	if err != nil {
		t.Fatal(err)
	}
	etapes, err := convertirCanvaEmailHTML(string(source))
	if err != nil {
		t.Fatalf("conversion refusée : %v", err)
	}
	if strings.Contains(etapes.Inline, ": ;") {
		t.Fatalf("l'inlining a encore vidé une déclaration")
	}
	racine := arbreCanva(etapes.Nettoye)

	attendreProprietes(t, noeudParBalise(t, racine, "body"), "body", map[string]string{
		"background-color": "#f0f1f5", "margin": "0", "padding": "0",
	})
	attendreProprietes(t, premierNoeud(t, racine, "tableau de fond", tableauAvec("bgcolor", "#f0f1f5")), "tableau de fond", map[string]string{
		"background-color": "#f0f1f5", "width": "100%",
	})

	// Centrage : align pour Outlook ET margin auto pour les autres clients.
	contenu := premierNoeud(t, racine, "tableau de contenu", tableauAvec("width", "600"))
	if attribut(contenu, "align") != "center" || attribut(contenu, "width") != "600" {
		t.Errorf("tableau de contenu : align=%q width=%q", attribut(contenu, "align"), attribut(contenu, "width"))
	}
	attendreProprietes(t, contenu, "tableau de contenu", map[string]string{
		"margin": "0 auto", "max-width": "600px", "width": "600px",
	})

	attendreProprietes(t, premiereCellule(t, contenu), "cellule à marge multiligne",
		map[string]string{"padding": "0px 0px 24px 0px", "vertical-align": "top"})

	// Bouton : fond, coins et marges intérieures du lien.
	attendreProprietes(t, premierNoeud(t, racine, "bouton", tableauAvec("bgcolor", "#c2185b")), "bouton", map[string]string{
		"background-color": "#c2185b", "border-radius": "6px",
	})
	lien := noeudParBalise(t, racine, "a")
	attendreProprietes(t, lien, "lien du bouton", map[string]string{
		"padding-top": "11px", "padding-bottom": "11px", "padding-left": "8px",
		"padding-right": "8px", "display": "block", "color": "#ffffff",
	})
	if href := attribut(lien, "href"); href != "{{.ActionURL}}" {
		t.Errorf("lien du bouton : href = %q", href)
	}

	attendreProprietes(t, premierNoeud(t, racine, "titre", func(n *xhtml.Node) bool {
		return n.Data == "span" && n.FirstChild != nil && n.FirstChild.Data == "Bienvenue chez ROSERA"
	}), "titre", map[string]string{"white-space": "pre-wrap"})
	attendreProprietes(t, premierNoeud(t, racine, "pied de page", tableauAvec("bgcolor", "#000000")), "pied de page", map[string]string{"background-color": "#000000"})

	if fidelite := analyserFideliteCanva(etapes); len(fidelite.AVerifier) > 0 {
		t.Errorf("pertes inattendues : %+v", fidelite.AVerifier)
	}
}

// Le défaut de douceur que terminerStylesEnLigne contourne. Si ce test échoue,
// une mise à jour de douceur l'a corrigé : la parade reste inoffensive.
func TestDouceurVideLaDerniereDeclarationSansPointVirgule(t *testing.T) {
	brut := `<html><head><style>body{margin:0}</style></head><body style="margin:0;padding:0"></body></html>`
	sortie, err := inliner.Inline(brut)
	if err != nil {
		t.Fatal(err)
	}
	if styleDeNoeud(noeudParBalise(t, arbreCanva(sortie), "body"))["padding"] != "" {
		t.Skip("douceur ne vide plus la dernière déclaration")
	}
	prepare, err := terminerStylesEnLigne(brut)
	if err != nil {
		t.Fatal(err)
	}
	sortie, err = inliner.Inline(prepare)
	if err != nil {
		t.Fatal(err)
	}
	if got := styleDeNoeud(noeudParBalise(t, arbreCanva(sortie), "body"))["padding"]; got != "0" {
		t.Fatalf("padding après parade = %q, attendu \"0\"", got)
	}
}

func TestDeclarationsPerduesNommeLesProprietesVidees(t *testing.T) {
	avant := declarationsVides(`<p style="color:red;margin:;"></p>`)
	apres := declarationsVides(`<p style="color: ;margin:;"></p><div style="padding: ;"></div>`)
	got := strings.Join(declarationsPerdues(avant, apres), ", ")
	if got != "color (1), padding (1)" {
		t.Fatalf("declarationsPerdues = %q", got)
	}
}

func TestAssainirStyleCanvaRameneLesBlancs(t *testing.T) {
	cas := map[string]string{
		"padding:0px\n           0px\n\t24px\r\n 0px": "padding: 0px 0px 24px 0px",
		"font-size:\n16px;color:#111":                 "color: #111; font-size: 16px",
		// Les protections ne faiblissent pas avec les blancs.
		"background:url(java\nscript:alert(1))":               "",
		"width:expr\nession(alert(1))":                        "",
		"background-image:url( https://x.example/a.png )":     "background-image: url( https://x.example/a.png )",
		"background-image:url(\nhttp://x.example/a.png)":      "",
		"color:red\n;behav\tior:url(https://x.example/b.htc)": "color: red",
	}
	for brut, attendu := range cas {
		if got := assainirStyleCanva(brut); got != attendu {
			t.Errorf("assainirStyleCanva(%q) = %q, attendu %q", brut, got, attendu)
		}
	}
}
