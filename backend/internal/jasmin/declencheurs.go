package jasmin

import (
	"context"
	"fmt"
	"strings"
)

/*
 * Déclencheurs automatiques — décrits, outillés, et volontairement éteints.
 *
 * Cinq usages sont prévus pour le SMS dans la boutique. Aucun n'est branché:
 * ce fichier déclare ce qu'il faudrait écrire, et la fonction qui l'écrirait,
 * mais rien n'appelle `Declencher` depuis les services métier.
 *
 * C'est un choix, pas un travail inachevé. Un déclencheur automatique envoie
 * des messages facturés, à de vraies personnes, sans que personne appuie sur
 * un bouton. Le brancher sans décision explicite exposerait la boutique à
 * trois dégâts qu'aucun correctif ultérieur ne rattrape:
 *
 *   1. la dépense — une boucle fautive dans un service vide le crédit en une
 *      nuit, et le crédit SMS n'est pas remboursable;
 *   2. le consentement — un message commercial envoyé sans accord préalable
 *      est une infraction, et l'infraction est consommée dès l'envoi;
 *   3. la confiance — une cliente qui reçoit trois SMS pour une seule
 *      commande ne distingue pas la boutique d'un envoyeur indésirable.
 *
 * Pour activer l'un d'eux, il faut trois gestes, dans cet ordre, et le
 * troisième seulement:
 *
 *   a. vérifier que `SMS_TEST_MODE` est à `false` et que la passerelle répond
 *      (écran SMS du back-office, bouton « Tester la passerelle »);
 *   b. décider si le message est transactionnel ou commercial — voir
 *      `Declencheur.Transactionnel`, et lire le commentaire de `Demande`
 *      avant de trancher;
 *   c. appeler `Declencher` depuis le service concerné, dans la transaction
 *      de l'étape qui le provoque, et ajouter un test qui vérifie qu'une
 *      étape annulée n'a prévenu personne.
 *
 * Le gabarit du texte est ici, et non dans le service appelant: un message
 * envoyé à des clientes se relit, et le relire suppose de savoir où il est
 * écrit.
 */

// Declencheur décrit un envoi automatique prévu.
type Declencheur struct {
	// Cle identifie l'événement. Elle entre dans la clé d'idempotence, ce
	// qui rend un rejeu inoffensif.
	Cle string
	// Libelle est le nom lu au back-office.
	Libelle string
	// Gabarit est le texte, avec ses marques de substitution.
	Gabarit string
	// Transactionnel décide si la liste de suppression s'applique. Lire le
	// commentaire de `Demande`: se tromper de sens est soit un envoi
	// indésirable, soit une commande livrée sans prévenir personne.
	Transactionnel bool
	// Consentement dit quel accord est requis avant d'envoyer. Les messages
	// commerciaux exigent la case `customers.sms`; les transactionnels, non.
	Consentement string
	// Actif reste faux tant qu'une demande explicite n'a pas été formulée.
	Actif bool
}

/*
 * Declencheurs rend la liste, telle que l'écran SMS l'affiche.
 *
 * Les gabarits sont courts à dessein. Un SMS bascule en UCS-2 — 70 caractères
 * par segment au lieu de 160 — dès la première lettre hors de l'alphabet GSM,
 * et « é » n'en fait pas partie. Un texte de 150 caractères accentué coûte
 * trois segments; le même sans accents, un seul. D'où l'absence d'accents
 * dans les gabarits, qui n'est pas une faute d'orthographe mais une division
 * de la facture par trois.
 */
func Declencheurs() []Declencheur {
	return []Declencheur{
		{
			Cle:            "commande-confirmee",
			Libelle:        "Confirmation de commande",
			Gabarit:        "ROSERA: votre commande {numero} est confirmee. Suivi: {lien}",
			Transactionnel: true,
			Consentement:   "aucun — le message accompagne un acte de la cliente",
		},
		{
			Cle:            "commande-statut",
			Libelle:        "Changement de statut de commande",
			Gabarit:        "ROSERA: votre commande {numero} est {statut}. Details: {lien}",
			Transactionnel: true,
			Consentement:   "aucun — le message accompagne un acte de la cliente",
		},
		{
			Cle:     "mot-de-passe",
			Libelle: "Recuperation de mot de passe",
			Gabarit: "ROSERA: votre code de verification est {code}. Il expire dans 15 minutes." +
				" Si vous n'avez rien demande, ignorez ce message.",
			Transactionnel: true,
			// Ce déclencheur-ci mérite une mise en garde propre. Un code
			// envoyé par SMS s'affiche sur un écran verrouillé: il ne vaut
			// que comme second facteur, jamais comme unique moyen de reprise
			// d'un compte. Le branchement suppose donc de décider d'abord ce
			// que le code permet de faire.
			Consentement: "aucun — mais lire la mise en garde ci-dessus avant de brancher",
		},
		{
			Cle:            "alerte-securite",
			Libelle:        "Alerte compte ou securite",
			Gabarit:        "ROSERA: nouvelle connexion a votre compte depuis {appareil}. Ce n'etait pas vous? {lien}",
			Transactionnel: true,
			Consentement:   "aucun — le message protege le compte de la cliente",
		},
		{
			Cle:            "campagne",
			Libelle:        "Campagne commerciale",
			Gabarit:        "ROSERA: {message} Repondez STOP pour ne plus recevoir nos SMS.",
			Transactionnel: false,
			// La mention STOP n'est pas une politesse: un message commercial
			// sans moyen de refus est irrégulier partout, et c'est le seul
			// gabarit où elle figure parce que c'est le seul message
			// commercial de la liste.
			Consentement: "obligatoire — case `customers.sms` cochée, et numéro absent de sms_suppressions",
		},
	}
}

// Declencheur retrouve un déclencheur par sa clé.
func DeclencheurParCle(cle string) (Declencheur, bool) {
	for _, declencheur := range Declencheurs() {
		if declencheur.Cle == cle {
			return declencheur, true
		}
	}
	return Declencheur{}, false
}

/*
 * Rendre remplit un gabarit.
 *
 * Les marques absentes de `valeurs` sont laissées telles quelles plutôt que
 * vidées: « votre commande  est confirmee » ressemble à un message normal et
 * partirait sans que personne le remarque, là où « votre commande {numero}
 * est confirmee » saute aux yeux au premier essai.
 */
func Rendre(gabarit string, valeurs map[string]string) string {
	rendu := gabarit
	for marque, valeur := range valeurs {
		rendu = strings.ReplaceAll(rendu, "{"+marque+"}", valeur)
	}
	return rendu
}

/*
 * Declencher enregistre un envoi automatique.
 *
 * Elle refuse tant que le déclencheur n'est pas marqué actif. Le refus est
 * une erreur et non un silence: un service qui croit prévenir ses clientes
 * doit apprendre qu'il ne le fait pas, au premier test plutôt qu'au premier
 * reproche.
 *
 * Elle n'appelle pas la passerelle. L'envoi est laissé à `Transmettre`, pour
 * que l'enregistrement puisse vivre dans la transaction de l'étape de
 * commande qui le provoque: une commande annulée ne doit pas avoir prévenu
 * la cliente.
 */
func Declencher(ctx context.Context, db Base, cle string, destinataire Numero,
	valeurs map[string]string, maxSegments int) (string, error) {
	declencheur, connu := DeclencheurParCle(cle)
	if !connu {
		return "", fmt.Errorf("déclencheur SMS inconnu: %q", cle)
	}
	if !declencheur.Actif {
		return "", fmt.Errorf(
			"le déclencheur SMS %q n’est pas activé; voir internal/jasmin/declencheurs.go", cle)
	}
	contenu := Rendre(declencheur.Gabarit, valeurs)
	if err := VerifierContenu(contenu, maxSegments); err != nil {
		return "", err
	}
	reference := valeurs["numero"]
	if reference == "" {
		reference = destinataire.E164
	}
	return Enregistrer(ctx, db, Demande{
		Cle:            cle + ":" + reference,
		Destinataire:   destinataire,
		Contenu:        contenu,
		Nature:         NatureAutomatique,
		Auteur:         "declencheur:" + cle,
		Transactionnel: declencheur.Transactionnel,
	})
}
