package mailer

import (
	"context"
	"io/fs"
	"sort"
	"strings"
	"testing"
)

// Chaque gabarit doit traverser la chaîne entière : rendu, mise en file,
// dépilage, remise au transporteur.
//
// La liste des gabarits est lue sur le disque et non recopiée ici : ajouter
// un fichier sans lui donner de données d'essai fait tomber ce test. C'est
// voulu — un gabarit qu'aucun test n'exerce est un message qui échouera au
// rendu le jour où une cliente le déclenchera, et personne ne le saura
// avant qu'elle s'en plaigne.

// gabaritsDuDisque rend les noms des gabarits livrés, hors enveloppes.
//
// Chaque message est désormais un trio « <nom>-layout.html », « <nom>.html »
// et « <nom>.txt » : seul le corps nomme le gabarit, et les fichiers en
// « -layout » sont écartés.
func gabaritsDuDisque(t *testing.T) []string {
	t.Helper()
	entrees, err := fs.Glob(gabarits, "templates/*.html")
	if err != nil {
		t.Fatal(err)
	}
	noms := make([]string, 0, len(entrees))
	for _, chemin := range entrees {
		nom := strings.TrimSuffix(strings.TrimPrefix(chemin, "templates/"), ".html")
		if strings.HasSuffix(nom, "-layout") {
			continue
		}
		noms = append(noms, nom)
	}
	sort.Strings(noms)
	return noms
}

// donneesDessai rend des données plausibles pour chaque gabarit, dans le
// type que le service correspondant lui passe réellement.
func donneesDessai(gabarit string) any {
	commande := DonneesCommande{
		Numero: "ROS-1042", Prenom: "Awa",
		Titre: "Bien reçue", SousTitre: "Votre demande est enregistrée.",
		Message: "nous vérifions la disponibilité de chaque article.",
		Lignes: []LigneCommande{
			{Nom: "Eau de parfum Oud", Variante: "50 ml", Quantite: 2,
				PrixUnitaire: Montant(45000, "XOF"), Total: Montant(90000, "XOF")},
		},
		Totaux:        TotauxCommande(90000, 0, 2000, 0, 92000, "XOF"),
		Adresse:       AdresseEnLignes("Awa Koné", "Rue des Jardins", "Abidjan"),
		ModeLivraison: "Livraison à domicile", ModePaiement: "Espèces à la livraison",
		ActionURL: "https://rosera.test/suivre-une-commande", ActionLabel: "Suivre ma commande",
	}
	securite := DonneesSecurite{
		Prenom: "Awa", Titre: "Nouveau mot de passe",
		SousTitre:   "Vous avez demandé à en choisir un nouveau.",
		Message:     "suivez le lien ci-dessous.",
		ActionURL:   "https://rosera.test/mot-de-passe/nouveau#jeton=abc",
		ActionLabel: "Choisir un mot de passe", Validite: "une heure",
		SiCeNestPasVous: "Si vous n’avez pas demandé ce changement, ignorez ce message.",
	}
	avis := DonneesAvis{
		Prenom: "Awa", Titre: "Votre avis est en ligne",
		SousTitre: "Merci d’avoir pris le temps de l’écrire.",
		Message:   "votre avis sur l’Eau de parfum Oud est publié.",
		Motif:     "Motif : votre avis cite un autre commerçant.",
		ActionURL: "https://rosera.test/produit/oud", ActionLabel: "Voir le produit",
	}

	catalogueMarchand := DonneesCatalogueMarchand{
		Nom: "Awa Koné", Titre: "Votre catalogue n’a pas été validé",
		SousTitre: "Voici pourquoi, et ce que vous pouvez faire.",
		Message:   "la version 3 de votre catalogue n’a pas été retenue.",
		Version:   3, Produits: 12,
		Motif:     "Trois fiches n’ont pas de visuel et deux prix promo dépassent le prix de vente.",
		ActionURL: "https://marchand.rosera.test", ActionLabel: "Ouvrir le portail marchand",
	}

	switch {
	case strings.HasPrefix(gabarit, "catalogue-marchand-"):
		return catalogueMarchand
	case gabarit == "bienvenue":
		return DonneesBienvenue{
			Prenom: "Awa", Titre: "Bienvenue", SousTitre: "Votre espace est prêt.",
			ActionURL: "https://rosera.test/compte", ActionLabel: "Voir mon espace",
		}
	case strings.HasPrefix(gabarit, "commande-"),
		strings.HasPrefix(gabarit, "paiement-"),
		strings.HasPrefix(gabarit, "remboursement-"):
		return commande
	case strings.HasPrefix(gabarit, "avis-"):
		return avis
	case strings.HasPrefix(gabarit, "mot-de-passe-"),
		strings.HasPrefix(gabarit, "compte-"),
		gabarit == "email-modifie",
		gabarit == "connexion-nouvel-appareil":
		return securite
	default:
		return nil
	}
}

func TestEveryTemplateSurvivesTheWholeChain(t *testing.T) {
	envoyeur, transporteur, db := banc(t)
	ctx := context.Background()

	noms := gabaritsDuDisque(t)
	if len(noms) == 0 {
		t.Fatal("aucun gabarit trouvé: le test ne prouverait rien")
	}

	for _, nom := range noms {
		donnees := donneesDessai(nom)
		if donnees == nil {
			t.Errorf("le gabarit %q n'a pas de données d'essai: ajoutez-les à donneesDessai", nom)
			continue
		}
		if _, err := envoyeur.Enqueue(ctx, envoyeur.db, Message{
			Cle:            "essai:" + nom,
			Gabarit:        nom,
			A:              "awa@exemple.test",
			Nom:            "Awa Koné",
			Objet:          "Essai " + nom,
			Transactionnel: true,
			Confidentiel:   nom == "mot-de-passe-oublie",
			Donnees:        donnees,
		}); err != nil {
			t.Errorf("mise en file de %q: %v", nom, err)
		}
	}

	partis, err := envoyeur.Tour(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if partis != len(noms) {
		t.Fatalf("%d message(s) partis sur %d gabarits", partis, len(noms))
	}

	// Aucun n'est resté en file, et aucun n'a échoué.
	var enAttente, abandonnes int
	if err := db.QueryRow(`SELECT
		COALESCE(sum(status='en-attente'),0), COALESCE(sum(status='abandonne'),0) FROM email_outbox`).
		Scan(&enAttente, &abandonnes); err != nil {
		t.Fatal(err)
	}
	if enAttente != 0 || abandonnes != 0 {
		t.Fatalf("%d en attente, %d abandonné(s) après un tour", enAttente, abandonnes)
	}

	// Et chaque envoi est un message complet: les deux versions, un objet,
	// aucun reste de gabarit.
	for i, envoi := range transporteur.envois {
		nom := noms[i]
		if strings.TrimSpace(envoi.Objet) == "" {
			t.Errorf("%s: objet vide", nom)
		}
		if strings.TrimSpace(envoi.HTML) == "" || strings.TrimSpace(envoi.Texte) == "" {
			t.Errorf("%s: une des deux versions est vide", nom)
		}
		if strings.Contains(envoi.Texte, "<table") || strings.Contains(envoi.Texte, "<td") {
			t.Errorf("%s: la version texte contient du HTML", nom)
		}
		for _, reste := range []string{"{{", "<no value>", "ZgotmplZ"} {
			if strings.Contains(envoi.HTML, reste) || strings.Contains(envoi.Texte, reste) {
				t.Errorf("%s: %q a survécu au rendu", nom, reste)
			}
		}
		// Le nom de la boutique et un lien de retour: un message qui n'en
		// porte pas ne se rattache à rien pour qui le reçoit.
		if !strings.Contains(envoi.HTML, "ROSERA") || !strings.Contains(envoi.Texte, "ROSERA") {
			t.Errorf("%s: le nom de la boutique n’est pas rendu dans les deux versions", nom)
		}
		if !strings.Contains(envoi.HTML, "Awa") || !strings.Contains(envoi.Texte, "Awa") {
			t.Errorf("%s: le prénom n’est pas rendu dans les deux versions", nom)
		}
		if !strings.Contains(envoi.Texte, "https://rosera.test") {
			t.Errorf("%s: la version texte ne porte aucun lien vers la boutique", nom)
		}
		if strings.HasPrefix(nom, "commande-") || strings.HasPrefix(nom, "paiement-") ||
			strings.HasPrefix(nom, "remboursement-") {
			if !strings.Contains(envoi.HTML, "ROS-1042") || !strings.Contains(envoi.Texte, "ROS-1042") {
				t.Errorf("%s: le numéro de commande n’est pas rendu dans les deux versions", nom)
			}
		}

		// Chaque gabarit porte sa propre enveloppe : le rendu doit donc être
		// un document complet à lui seul. Oublier le fichier « -layout » d'un
		// message ne lèverait aucune erreur de rendu — il sortirait un
		// fragment de lignes de tableau, qu'un client de messagerie afficherait
		// en vrac.
		for _, marque := range []string{"<!DOCTYPE html>", "<html", "</html>"} {
			if !strings.Contains(envoi.HTML, marque) {
				t.Errorf("%s: le HTML n'est pas un document complet, %q manque", nom, marque)
			}
		}

		// Et son enveloppe est bien la sienne : un gabarit qui emprunterait
		// celle d'un autre passerait les contrôles ci-dessus sans broncher.
		if !strings.Contains(envoi.HTML, "<title>Essai "+nom+"</title>") {
			t.Errorf("%s: le document ne porte pas l'objet du message en titre", nom)
		}
	}
}

func TestCatalogueListsVariablesForEachTemplateType(t *testing.T) {
	items, err := CatalogueGabarits()
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		tags := make(map[string]bool, len(item.VariablesDisponibles))
		for _, variable := range item.VariablesDisponibles {
			if variable.Tag == "" || variable.Description == "" {
				t.Errorf("%s: variable incomplète: %+v", item.ID, variable)
			}
			tags[variable.Tag] = true
		}
		for _, common := range []string{"{{.FirstName}}", "{{.ShopName}}", "{{.SiteURL}}"} {
			if !tags[common] {
				t.Errorf("%s: variable commune absente: %s", item.ID, common)
			}
		}
		commande := strings.HasPrefix(item.ID, "commande-") ||
			strings.HasPrefix(item.ID, "paiement-") ||
			strings.HasPrefix(item.ID, "remboursement-")
		if tags["{{.Data.Numero}}"] != commande {
			t.Errorf("%s: disponibilité incorrecte de {{.Data.Numero}}", item.ID)
		}
	}
}
