package jasmin

import (
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"
)

/*
 * Garde en phase trois listes qui vivent dans des fichiers différents.
 *
 * Le code lit des variables d'environnement; `.env.sms.example` les documente;
 * `.env.example` les rappelle. Rien ne relie ces trois endroits, et la panne
 * qui en découle est silencieuse: une variable renommée dans le code continue
 * de figurer sous son ancien nom dans le modèle, l'exploitant la recopie, et
 * le service démarre avec une valeur vide. Ici, cela voudrait dire un mode
 * test qui s'active tout seul — aucun SMS ne part, et rien ne le dit à part
 * un bandeau que personne ne regarde.
 *
 * Le même raisonnement que cmd/railway/image_test.go, qui garde le Dockerfile
 * et le lanceur en phase pour la même raison.
 */

// variablesLues extrait les noms d'environnement que le paquet consulte.
func variablesLues(t *testing.T) map[string]bool {
	t.Helper()
	source, err := os.ReadFile("jasmin.go")
	if err != nil {
		t.Fatal(err)
	}
	noms := map[string]bool{}
	// env("X", …), entier("X", …) et os.Getenv("X").
	for _, motif := range []*regexp.Regexp{
		regexp.MustCompile(`\benv\("([A-Z0-9_]+)"`),
		regexp.MustCompile(`\bentier\("([A-Z0-9_]+)"`),
		regexp.MustCompile(`os\.Getenv\("([A-Z0-9_]+)"\)`),
	} {
		for _, correspondance := range motif.FindAllSubmatch(source, -1) {
			noms[string(correspondance[1])] = true
		}
	}
	if len(noms) == 0 {
		t.Fatal("aucune variable trouvée dans jasmin.go: le test ne vérifie plus rien")
	}
	return noms
}

// variablesDocumentees relève les affectations d'un fichier .env.
func variablesDocumentees(t *testing.T, chemin string) map[string]bool {
	t.Helper()
	contenu, err := os.ReadFile(chemin)
	if err != nil {
		t.Fatal(err)
	}
	noms := map[string]bool{}
	for _, ligne := range strings.Split(string(contenu), "\n") {
		ligne = strings.TrimSpace(ligne)
		// Les lignes d'exemple vivent dans les commentaires: elles montrent la
		// forme attendue et ne doivent pas compter comme des déclarations.
		if ligne == "" || strings.HasPrefix(ligne, "#") {
			continue
		}
		cle, _, trouve := strings.Cut(ligne, "=")
		if trouve && regexp.MustCompile(`^[A-Z][A-Z0-9_]*$`).MatchString(cle) {
			noms[cle] = true
		}
	}
	return noms
}

func TestChaqueVariableLueEstDocumentee(t *testing.T) {
	lues := variablesLues(t)
	documentees := variablesDocumentees(t, "../../.env.sms.example")

	manquantes := []string{}
	for nom := range lues {
		if !documentees[nom] {
			manquantes = append(manquantes, nom)
		}
	}
	sort.Strings(manquantes)
	if len(manquantes) > 0 {
		t.Errorf("le code lit ces variables, absentes de .env.sms.example: %v\n"+
			"un exploitant qui recopie le modèle démarrerait avec une valeur vide", manquantes)
	}
}

/*
 * L'inverse compte aussi, mais pas de la même façon.
 *
 * `.env.sms.example` documente volontairement des variables que le backend NE
 * LIT PAS: les `SMPP_*` et les dépendances de Jasmin servent à configurer la
 * passerelle elle-même, pas le backend. Les retirer du modèle laisserait
 * l'exploitant sans mode d'emploi; les traiter comme une divergence ferait
 * échouer ce test à tort. Elles sont donc nommées ici une fois pour toutes.
 */
func TestLeModeleNeDocumentePasDeVariableFantome(t *testing.T) {
	lues := variablesLues(t)
	documentees := variablesDocumentees(t, "../../.env.sms.example")

	// Ce qui s'adresse à Jasmin ou au fournisseur, et non au backend.
	pourLaPasserelle := map[string]bool{
		"SMPP_HOST": true, "SMPP_PORT": true, "SMPP_USERNAME": true,
		"SMPP_PASSWORD": true, "SMPP_BIND_TYPE": true, "SMPP_THROUGHPUT": true,
		"SMPP_SOURCE_ADDR": true, "AMQP_BROKER_HOST": true,
		"REDIS_CLIENT_HOST": true, "JCLI_ADMIN_PASSWORD": true,
	}

	fantomes := []string{}
	for nom := range documentees {
		if !lues[nom] && !pourLaPasserelle[nom] {
			fantomes = append(fantomes, nom)
		}
	}
	sort.Strings(fantomes)
	if len(fantomes) > 0 {
		t.Errorf("le modèle documente ces variables que personne ne lit: %v\n"+
			"soit le code a cessé de les lire, soit elles relèvent de la passerelle "+
			"et doivent être déclarées comme telles dans ce test", fantomes)
	}
}

// Le rappel de .env.example ne doit pas contredire le modèle détaillé.
func TestLeRappelDEnvExampleEstCoherent(t *testing.T) {
	rappel := variablesDocumentees(t, "../../.env.example")
	modele := variablesDocumentees(t, "../../.env.sms.example")

	divergentes := []string{}
	for nom := range rappel {
		if !strings.HasPrefix(nom, "JASMIN_") && !strings.HasPrefix(nom, "SMS_") {
			continue
		}
		if !modele[nom] {
			divergentes = append(divergentes, nom)
		}
	}
	sort.Strings(divergentes)
	if len(divergentes) > 0 {
		t.Errorf(".env.example cite ces variables SMS, absentes de .env.sms.example: %v",
			divergentes)
	}
}

/*
 * Le script de configuration jCli doit réclamer ce qu'il emploie.
 *
 * Sans ce contrôle, une variable ajoutée à la session jCli sans être ajoutée
 * au contrôle de présence produirait une configuration muette et incomplète:
 * jCli accepte une valeur vide sans broncher, et la panne n'apparaît qu'au
 * premier envoi, sous la forme d'un « No route found » qui n'en désigne pas
 * la cause.
 */
func TestLeScriptJCliReclameCeQuIlEmploie(t *testing.T) {
	source, err := os.ReadFile("../../scripts/jasmin-configurer.sh")
	if err != nil {
		t.Fatal(err)
	}
	script := string(source)

	// Les variables que le script contrôle avant de parler à jCli.
	controle := regexp.MustCompile(`for variable in ([A-Z0-9_ ]+); do`).FindStringSubmatch(script)
	if controle == nil {
		t.Fatal("boucle de contrôle des variables introuvable dans le script")
	}
	exigees := map[string]bool{}
	for _, nom := range strings.Fields(controle[1]) {
		exigees[nom] = true
	}

	// Sans elles, la passerelle ne peut pas joindre le fournisseur: ce sont
	// celles dont l'absence produit la panne la plus difficile à diagnostiquer.
	for _, indispensable := range []string{
		"JASMIN_HTTP_USER", "JASMIN_HTTP_PASSWORD",
		"SMPP_HOST", "SMPP_USERNAME", "SMPP_PASSWORD",
	} {
		if !exigees[indispensable] {
			t.Errorf("le script n’exige pas %s", indispensable)
		}
	}

	// La route par défaut et le figement sont les deux oublis classiques.
	for extrait, raison := range map[string]string{
		"mtrouter -a":  "sans route, chaque envoi répond « No route found »",
		"DefaultRoute": "le type de route doit être posé",
		"persist":      "sans persist, tout est perdu au redémarrage",
		"smppccm -1":   "le connecteur doit être démarré",
	} {
		if !strings.Contains(script, extrait) {
			t.Errorf("le script ne contient pas %q: %s", extrait, raison)
		}
	}

	// Et il doit vérifier son propre travail plutôt que se fier à son
	// déroulement: jCli accepte des commandes incomplètes sans erreur.
	if !strings.Contains(script, "user -l") || !strings.Contains(script, "mtrouter -l") {
		t.Error("le script ne relit pas la configuration qu’il vient d’appliquer")
	}
}
