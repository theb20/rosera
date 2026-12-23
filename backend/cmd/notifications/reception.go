package main

import (
	"context"
	"errors"
	"fmt"
	"html"
	"log"
	"net/http"
	"net/mail"
	"strings"

	"github.com/microcosm-cc/bluemonday"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/mailer"
)

// reception réunit ce qu'il faut pour faire suivre le courrier entrant.
type reception struct {
	recepteur mailer.Recepteur
	// Vide, rien n'est réexpédié. Aucune valeur de repli : une adresse
	// devinée livrerait le courrier des clientes à un inconnu.
	vers string
}

func receptionDepuisEnv() reception {
	return reception{recepteur: mailer.RecepteurDepuisEnv(), vers: env("MAIL_INBOUND_FORWARD_TO", "")}
}

// reexpedier met en file la copie d'un message reçu, à destination de la
// maison. Un motif non vide est un échec, à rendre avec son statut.
//
// Les échecs répondent en erreur, à l'inverse des autres événements : Resend
// représente alors l'appel pendant plusieurs heures. Répondre 204 ferait
// disparaître sans bruit la question d'une cliente.
//
// Les journaux ne portent que l'identifiant : ni expéditeur, ni objet, ni
// corps. C'est du courrier privé, et l'identifiant suffit à le retrouver
// chez Resend.
func (c reception) reexpedier(ctx context.Context, db *database.DB, envoyeur *mailer.Envoyeur, id string, destinataires []string) (int, string) {
	if c.vers == "" {
		log.Printf("réception: message %s non réexpédié (MAIL_INBOUND_FORWARD_TO vide)", id)
		return http.StatusNoContent, ""
	}
	// Une adresse de réexpédition posée par mégarde sur le domaine de
	// réception reviendrait ici à chaque envoi, et la boucle ne s'arrêterait
	// qu'au quota du compte.
	for _, destinataire := range destinataires {
		if strings.EqualFold(adresseSeule(destinataire), adresseSeule(c.vers)) {
			log.Printf("réception: message %s non réexpédié (MAIL_INBOUND_FORWARD_TO revient au webhook)", id)
			return http.StatusNoContent, ""
		}
	}
	if c.recepteur == nil {
		log.Printf("réception: message %s non lu (RESEND_API_KEY vide)", id)
		return http.StatusServiceUnavailable, "inbound email not configured"
	}

	recu, err := c.recepteur.Recevoir(ctx, id)
	if err != nil {
		log.Printf("réception: message %s non lu: %v", id, err)
		return http.StatusBadGateway, "could not retrieve inbound email"
	}

	repondreA := adresseSeule(recu.De)
	if repondreA == "" {
		// Une adresse de réponse invalide ferait refuser tout l'envoi : mieux
		// vaut un message auquel on ne peut pas répondre qu'un message perdu.
		log.Printf("réception: message %s réexpédié sans adresse de réponse (expéditeur illisible)", id)
	}
	boutique := envoyeur.Boutique().Nom
	_, err = envoyeur.EnqueueRendu(ctx, db.DB, mailer.Message{
		// Resend peut livrer deux fois le même événement : l'identifiant du
		// message, lui, ne change pas.
		Cle:            "reception:" + id,
		Gabarit:        "reception",
		A:              c.vers,
		Nom:            boutique,
		Objet:          objetReexpedie(boutique, recu.Objet),
		RepondreA:      repondreA,
		Transactionnel: true,
	}, corpsReexpedie(recu))
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("réception: message %s non mis en file: %v", id, err)
		return http.StatusInternalServerError, "could not queue inbound email"
	}
	return http.StatusNoContent, ""
}

// adresseSeule écarte le nom affiché : c'est l'expéditeur qui le choisit, et
// un nom mal encodé suffirait à faire refuser l'envoi par le fournisseur.
func adresseSeule(valeur string) string {
	adresse, err := mail.ParseAddress(strings.TrimSpace(valeur))
	if err != nil {
		return ""
	}
	return adresse.Address
}

func objetReexpedie(boutique, objet string) string {
	// Un retour à la ligne est refusé dans un objet, et l'expéditeur est libre
	// d'en glisser un.
	objet = strings.Join(strings.Fields(objet), " ")
	if objet == "" {
		objet = "(sans objet)"
	}
	return "[" + boutique + "] " + objet
}

// corpsReexpedie conserve le corps reçu et fournit la version qui manque.
//
// La file exige le HTML et le texte, alors qu'un message de cliente n'a
// souvent que l'un des deux.
//
// Les pièces jointes ne sont PAS réexpédiées dans cette première version : il
// faudrait les télécharger, les borner et les ranger dans une file qui n'est
// faite que de texte. Le message le signale, pour que la maison n'ignore pas
// qu'une photo l'attend dans Resend.
func corpsReexpedie(recu mailer.Recu) mailer.Rendu {
	corpsHTML, texte := recu.HTML, recu.Texte
	if strings.TrimSpace(texte) == "" {
		// Les espaces remplacent les balises retirées, sans quoi deux
		// paragraphes voisins colleraient leurs mots.
		texte = strings.TrimSpace(html.UnescapeString(
			bluemonday.StrictPolicy().AddSpaceWhenStrippingTag(true).Sanitize(corpsHTML)))
	}
	if texte == "" {
		texte = "(message sans texte)"
	}
	if strings.TrimSpace(corpsHTML) == "" {
		corpsHTML = `<div style="white-space:pre-wrap">` + html.EscapeString(texte) + `</div>`
	}
	if recu.PiecesJointes > 0 {
		avis := fmt.Sprintf("Pièces jointes non transmises : %d. Elles se consultent dans Resend, rubrique Receiving.", recu.PiecesJointes)
		texte += "\n\n-- \n" + avis
		corpsHTML += "<hr><p>" + html.EscapeString(avis) + "</p>"
	}
	return mailer.Rendu{HTML: corpsHTML, Texte: texte}
}
