package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"strings"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// E-mails de modération des avis.
//
// Déposés dans la transaction qui tranche : un avis annoncé « en ligne »
// dont la publication n'a pas abouti enverrait la cliente chercher sur la
// fiche produit quelque chose qui n'y est pas.
//
// Le refus porte toujours son motif. C'est la raison pour laquelle le
// serveur l'exige : sans lui, ce message n'aurait rien à dire, et personne
// ne saurait quoi répondre à celle qui demandera pourquoi.
var courrier = mailer.Nouveau(nil, mailer.BoutiqueDepuisEnv(), mailer.Journal{}, mailer.SecretDepuisEnv())

// mettreEnFileDecisionAvis prévient l'autrice de la décision.
func mettreEnFileDecisionAvis(ctx context.Context, tx *sql.Tx, avisID, statut, motif,
	email, auteur, produitID, produitNom string) {

	destinataire := strings.TrimSpace(email)
	if destinataire == "" {
		// Un avis peut avoir été saisi sans adresse: il n'y a personne à
		// prévenir, ce n'est pas une anomalie.
		return
	}
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	nom := produitNom
	if nom == "" {
		nom = "votre achat"
	}

	var gabarit, objet string
	var donnees mailer.DonneesAvis
	switch statut {
	case reviewPublished:
		gabarit, objet = "avis-publie", "Votre avis est en ligne"
		donnees = mailer.DonneesAvis{
			Prenom:    auteur,
			Titre:     "Votre avis est en ligne",
			SousTitre: "Merci d’avoir pris le temps de l’écrire.",
			Preheader: "Votre avis sur " + nom + " est publié.",
			Message: "votre avis sur " + nom + " est publié. Il aidera les personnes qui " +
				"hésitent devant ce produit — c’est précisément à cela qu’il sert.",
			ActionURL:   site + "/produit/" + produitID,
			ActionLabel: "Voir le produit",
		}
	case reviewRejected:
		gabarit, objet = "avis-refuse", "Votre avis n’a pas été publié"
		donnees = mailer.DonneesAvis{
			Prenom:    auteur,
			Titre:     "Avis non publié",
			SousTitre: "Voici pourquoi, et ce que vous pouvez faire.",
			Preheader: "Votre avis sur " + nom + " n’a pas été publié.",
			Message: "votre avis sur " + nom + " n’a pas été mis en ligne. Le motif est " +
				"indiqué ci-dessous. Vous pouvez en déposer un autre à tout moment.",
			ActionURL:   site + "/produit/" + produitID,
			ActionLabel: "Déposer un autre avis",
			Motif:       "Motif : " + motif,
		}
	default:
		// Remise en attente: la cliente n'a pas à suivre nos hésitations.
		return
	}

	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		// La clé porte la décision: un avis refusé puis publié produit deux
		// messages, et la même décision rejouée n'en produit qu'un.
		Cle:            gabarit + ":" + avisID,
		Gabarit:        gabarit,
		A:              destinataire,
		Nom:            auteur,
		Objet:          objet,
		Transactionnel: true,
		Donnees:        donnees,
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("e-mail %q non mis en file pour l'avis %s: %v", gabarit, avisID, err)
	}
}
