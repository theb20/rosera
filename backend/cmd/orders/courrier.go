package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/url"
	"strconv"
	"strings"

	"github.com/theb20/rosera/backend/internal/mailer"
)

// E-mails de commande.
//
// Chaque étape de la vie d'une commande a son message. Ils sont tous mis en
// file dans la transaction qui réalise l'étape : si la transition échoue au
// dernier moment, aucun message n'annonce une expédition qui n'a pas eu
// lieu. L'inverse — envoyer d'abord, écrire ensuite — produit exactement
// cette incohérence, et elle est irrattrapable une fois le message parti.
//
// Une erreur d'envoi n'interrompt jamais l'étape. Ne pas recevoir sa
// confirmation est désagréable ; se voir refuser une commande parce qu'un
// gabarit ne compile pas serait absurde.
var courrier = mailer.Nouveau(nil, mailer.BoutiqueDepuisEnv(), mailer.Journal{}, mailer.SecretDepuisEnv())

// etape décrit ce qui change d'un message de commande à l'autre : le reste
// (récapitulatif, adresse, totaux, pied d'aide) est commun.
type etape struct {
	gabarit   string
	objet     string
	titre     string
	sousTitre string
	message   string
	action    string
	lien      string
}

// Le propos de chaque étape vit ici, et non dans les gabarits : c'est ce qui
// se relit, se corrige et se teste. Les gabarits ne sont que la mise en page.
//
// Aucune promesse de délai n'y figure : la boutique n'a pas de délai
// contractuel, et une phrase comme « sous 48 h » serait un engagement pris
// par un fichier de code.
var etapes = map[string]etape{
	"en-attente": {
		gabarit:   "commande-en-attente",
		objet:     "Nous avons reçu votre commande",
		titre:     "Bien reçue",
		sousTitre: "Votre demande est enregistrée. Nous la confirmons avec son prix définitif avant tout paiement.",
		message: "nous vérifions la disponibilité de chaque article et le coût de la livraison " +
			"à votre adresse. Vous recevrez un second message avec le montant à régler ; " +
			"rien ne vous est demandé avant.",
		action: "Suivre ma commande",
		lien:   "/suivre-une-commande",
	},
	"confirmee": {
		gabarit:   "commande-confirmee",
		objet:     "Votre commande est confirmée",
		titre:     "C’est confirmé",
		sousTitre: "Les articles sont réservés et le montant ci-dessous est définitif.",
		message:   "votre commande est confirmée et passe en préparation. Le récapitulatif ci-dessous fait foi.",
		action:    "Suivre ma commande",
		lien:      "/suivre-une-commande",
	},
	"expediee": {
		gabarit:   "commande-expediee",
		objet:     "Votre commande est partie",
		titre:     "En route",
		sousTitre: "Votre colis a quitté nos mains.",
		message:   "votre commande est partie. Nous vous préviendrons de sa livraison.",
		action:    "Suivre ma commande",
		lien:      "/suivre-une-commande",
	},
	"livree": {
		gabarit:   "commande-livree",
		objet:     "Votre commande est livrée",
		titre:     "Livrée",
		sousTitre: "Votre commande vous a été remise.",
		message: "votre commande est marquée comme livrée. Si quelque chose ne va pas — un article " +
			"manquant, abîmé, ou qui n’est pas celui attendu — répondez à ce message, nous le reprenons.",
		action: "Voir ma commande",
		lien:   "/suivre-une-commande",
	},
	"annulee": {
		gabarit:   "commande-annulee",
		objet:     "Votre commande a été annulée",
		titre:     "Annulée",
		sousTitre: "Cette commande ne sera pas livrée.",
		message: "votre commande a été annulée. Si un paiement a été encaissé, il vous est " +
			"restitué ; sinon, rien ne vous a été débité.",
		action: "Retourner à la boutique",
		lien:   "/catalogue",
	},
}

// donneesCommande met en forme une commande pour ses e-mails.
//
// Tout y est résolu ici — montants, adresse, étiquettes — parce qu'un
// gabarit ne doit ni calculer ni formater.
func donneesCommande(order Order, pas etape, motif string) mailer.DonneesCommande {
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")

	lignes := make([]mailer.LigneCommande, 0, len(order.Items))
	for _, article := range order.Items {
		lignes = append(lignes, mailer.LigneCommande{
			Nom:          article.Name,
			Variante:     varianteLisible(article),
			Quantite:     article.Qty,
			PrixUnitaire: mailer.Montant(article.UnitPrice, order.Currency),
			Total:        mailer.Montant(article.UnitPrice*int64(article.Qty), order.Currency),
		})
	}

	donnees := mailer.DonneesCommande{
		Numero:      order.Number,
		Prenom:      strings.TrimSpace(order.Contact.FirstName),
		Titre:       pas.titre,
		SousTitre:   pas.sousTitre,
		Preheader:   pas.sousTitre,
		Message:     pas.message,
		Lignes:      lignes,
		Motif:       strings.TrimSpace(motif),
		ActionURL:   site + pas.lien,
		ActionLabel: pas.action,
	}
	if pas.gabarit == "commande-confirmee" {
		donnees.Image = "/imgs/mail/collection.jpg"
	}

	// Le récapitulatif chiffré n'est joint qu'une fois le prix arrêté.
	// L'annoncer tant qu'il est « à confirmer » ferait passer un montant
	// provisoire pour une facture.
	if order.PricingStatus == "confirmed" {
		donnees.Totaux = mailer.TotauxCommande(
			order.Totals.Subtotal, order.Totals.Discount,
			order.Totals.Shipping, order.Totals.Fee, order.Totals.Total, order.Currency)
	}

	if order.ShippingAddress != nil {
		donnees.Adresse = mailer.AdresseEnLignes(
			strings.TrimSpace(order.Contact.FirstName+" "+order.Contact.LastName),
			order.ShippingAddress.Address,
			order.ShippingAddress.City,
			order.ShippingAddress.Landmark,
			order.Contact.Phone,
		)
	}
	if order.ShippingMethod != nil {
		donnees.ModeLivraison = order.ShippingMethod.Label
	}
	if order.PaymentMethod != nil {
		donnees.ModePaiement = order.PaymentMethod.Label
	}
	return donnees
}

/*
poserLienAvis tire le lien unique qui invite à raconter l'achat.

Le jeton de suivi ne pouvait pas servir : il n'est rendu qu'une fois, à la
création de la commande, et seule son empreinte est gardée — il n'existe
plus nulle part au moment d'écrire le courrier de livraison. Un jeton propre
à l'avis est donc tiré ici, dans la transaction de l'étape : si le passage
en « livrée » échoue au dernier moment, aucun lien n'a été posé pour une
livraison qui n'a pas eu lieu.

Un jeton déjà posé n'est jamais remplacé, et la fonction rend alors une
chaîne vide. Le remplacer casserait le lien déjà parti, que personne ne
peut réécrire ; et le courrier, lui, est idempotent sur sa clé — un second
passage en « livrée » n'envoie pas de second message.

Un échec n'est pas une erreur fatale : le message part sans son bloc d'avis
plutôt que de retenir l'annonce de la livraison.
*/
func poserLienAvis(ctx context.Context, tx *sql.Tx, order Order) string {
	var empreinte string
	if err := tx.QueryRowContext(ctx,
		`SELECT COALESCE(review_token_hash,'') FROM orders WHERE number=?`, order.Number).
		Scan(&empreinte); err != nil {
		log.Printf("lien d'avis non posé pour la commande %s: %v", order.Number, err)
		return ""
	}
	if empreinte != "" {
		return ""
	}
	jeton, err := randomHex(32)
	if err != nil {
		log.Printf("lien d'avis non posé pour la commande %s: %v", order.Number, err)
		return ""
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE orders SET review_token_hash=? WHERE number=?`, tokenHash(jeton), order.Number); err != nil {
		log.Printf("lien d'avis non posé pour la commande %s: %v", order.Number, err)
		return ""
	}
	site := strings.TrimRight(courrier.Boutique().SiteURL, "/")
	return site + "/avis/" + url.PathEscape(order.Number) + "?jeton=" + url.QueryEscape(jeton)
}

// varianteLisible rend l'étiquette d'une variante, teinte comprise.
func varianteLisible(article OrderItem) string {
	parties := make([]string, 0, 2)
	if article.VariantLabel != "" {
		parties = append(parties, article.VariantLabel)
	}
	if article.Shade != "" {
		parties = append(parties, article.Shade)
	}
	return strings.Join(parties, " · ")
}

// mettreEnFileEtape dépose le message d'une étape de commande.
//
// La clé porte le numéro de commande et l'étape : rejouer une transition,
// ou réessayer une requête interrompue, ne produit jamais deux messages.
func mettreEnFileEtape(ctx context.Context, tx *sql.Tx, order Order, statut, motif string) {
	pas, connue := etapes[statut]
	if !connue {
		return
	}
	destinataire := strings.TrimSpace(order.Contact.Email)
	if destinataire == "" {
		// Une commande peut être prise au téléphone, sans adresse. Ce n'est
		// pas une anomalie: il n'y a simplement personne à qui écrire.
		return
	}
	donnees := donneesCommande(order, pas, motif)
	if statut == "livree" {
		donnees.AvisURL = poserLienAvis(ctx, tx, order)
	}
	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		Cle:            pas.gabarit + ":" + order.Number,
		Gabarit:        pas.gabarit,
		A:              destinataire,
		Nom:            strings.TrimSpace(order.Contact.FirstName + " " + order.Contact.LastName),
		Objet:          pas.objet + " — " + order.Number,
		Transactionnel: true,
		Donnees:        donnees,
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("e-mail %q non mis en file pour la commande %s: %v", pas.gabarit, order.Number, err)
	}
}

// E-mails d'encaissement.
//
// Ils reprennent la même mise en page que les étapes de commande : une
// cliente qui reçoit un reçu doit y retrouver le récapitulatif qu'elle
// connaît, pas une seconde présentation de la même commande.
//
// Rien n'est envoyé pour un encaissement en attente ou simplement autorisé :
// tant que l'argent n'est pas constaté, écrire « paiement reçu » serait faux,
// et écrire « paiement en cours » n'apprendrait rien à qui vient de payer.
func mettreEnFilePaiement(ctx context.Context, tx *sql.Tx, order Order, solde SoldeCommande,
	genre, statut string, montant int64, recu, note string) {

	destinataire := strings.TrimSpace(order.Contact.Email)
	if destinataire == "" {
		return
	}
	devise := order.Currency

	var pas etape
	var cle, motif string
	switch {
	case genre == mouvementRemboursement && solde.Rembourse >= solde.Encaisse && solde.Encaisse > 0:
		pas = etape{
			gabarit:   "remboursement-emis",
			objet:     "Votre remboursement est émis",
			titre:     "Remboursée",
			sousTitre: "La totalité de ce que vous aviez réglé vous est rendue.",
			message: "nous avons émis le remboursement de votre commande. Le délai de réception " +
				"dépend de votre moyen de paiement ; si rien n’arrive, répondez à ce message.",
			action: "Retourner à la boutique", lien: "/catalogue",
		}
		cle = "remboursement-total"
		motif = "Montant remboursé : " + mailer.Montant(solde.Rembourse, devise) + "."

	case genre == mouvementRemboursement:
		pas = etape{
			gabarit:   "remboursement-partiel",
			objet:     "Un remboursement partiel vous a été émis",
			titre:     "Remboursement partiel",
			sousTitre: "Une partie de ce que vous aviez réglé vous est rendue.",
			message: "nous vous remboursons une partie de votre commande. Le reste de la commande " +
				"n’est pas affecté.",
			action: "Suivre ma commande", lien: "/suivre-une-commande",
		}
		// La clé porte le montant cumulé: deux remboursements partiels
		// successifs sont deux messages, et le même rejoué n'en est qu'un.
		cle = "remboursement-partiel:" + strconv.FormatInt(solde.Rembourse, 10)
		motif = "Montant remboursé : " + mailer.Montant(montant, devise) +
			". Total remboursé à ce jour : " + mailer.Montant(solde.Rembourse, devise) + "."

	case statut == "failed":
		pas = etape{
			gabarit:   "paiement-echoue",
			objet:     "Votre paiement n’a pas abouti",
			titre:     "Paiement refusé",
			sousTitre: "Votre commande est conservée, rien ne vous a été débité.",
			message: "le paiement n’est pas passé. Votre commande reste au chaud : vous pouvez " +
				"réessayer, ou nous répondre pour convenir d’un autre moyen.",
			action: "Reprendre ma commande", lien: "/suivre-une-commande",
		}
		cle = "paiement-echoue:" + strconv.FormatInt(montant, 10)

	case statut == "paid" && solde.Etat == "paid":
		pas = etape{
			gabarit:   "paiement-confirme",
			objet:     "Votre paiement est bien reçu",
			titre:     "Paiement reçu",
			sousTitre: "Ce message vaut reçu. Conservez-le.",
			message:   "nous avons bien reçu votre règlement. Votre commande est intégralement payée.",
			action:    "Suivre ma commande", lien: "/suivre-une-commande",
		}
		cle = "paiement-confirme"
		motif = "Reçu " + recu + " · Montant réglé : " + mailer.Montant(solde.Encaisse, devise) + "."

	case statut == "paid":
		// Règlement partiel: il faut dire ce qui reste, sinon la cliente
		// croit avoir soldé sa commande.
		pas = etape{
			gabarit:   "paiement-confirme",
			objet:     "Votre acompte est bien reçu",
			titre:     "Acompte reçu",
			sousTitre: "Ce message vaut reçu pour la somme versée.",
			message:   "nous avons bien reçu votre versement. Il reste un solde à régler sur cette commande.",
			action:    "Suivre ma commande", lien: "/suivre-une-commande",
		}
		cle = "acompte:" + strconv.FormatInt(solde.Encaisse, 10)
		motif = "Reçu " + recu + " · Versé : " + mailer.Montant(solde.Encaisse, devise) +
			" · Reste à régler : " + mailer.Montant(solde.Reste, devise) + "."

	default:
		// En attente ou simplement autorisé: rien à annoncer.
		return
	}

	donnees := donneesCommande(order, pas, strings.TrimSpace(motif+" "+note))
	_, err := courrier.Enqueue(ctx, tx, mailer.Message{
		Cle:            cle + ":" + order.Number,
		Gabarit:        pas.gabarit,
		A:              destinataire,
		Nom:            strings.TrimSpace(order.Contact.FirstName + " " + order.Contact.LastName),
		Objet:          pas.objet + " — " + order.Number,
		Transactionnel: true,
		Donnees:        donnees,
	})
	if err != nil && !errors.Is(err, mailer.ErrDejaEnFile) {
		log.Printf("e-mail %q non mis en file pour la commande %s: %v", pas.gabarit, order.Number, err)
	}
}
