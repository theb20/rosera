package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"strings"

	"github.com/theb20/rosera/backend/internal/kundello"
)

/*
 * Demandes d'avis : la boutique, et chaque produit acheté.
 *
 * Elles sont mises en file à la livraison, et non à l'achat. Kundello sait
 * attendre un délai réglable après réception des données, mais ce délai part
 * du moment où la boutique transmet : compté depuis l'achat, il tomberait
 * avant l'arrivée du colis pour une livraison lente et après plusieurs
 * relances inutiles pour une livraison rapide. Demander un avis sur un produit
 * qu'on n'a pas encore reçu n'appelle aucune réponse utile, et une commande
 * annulée entre-temps aurait déjà reçu sa demande.
 *
 * Conséquence à connaître : une commande qui n'est jamais passée en « livrée »
 * ne déclenche aucune demande. C'est voulu — la boutique ne prétend pas qu'une
 * livraison a eu lieu — mais cela suppose que les commandes soient bien
 * marquées livrées.
 *
 * La mise en file a lieu dans la transaction de l'étape, comme les e-mails :
 * si la transition échoue au dernier moment, aucune demande d'avis ne part
 * pour une livraison qui n'a pas eu lieu.
 */

// configurationAvis est lue une fois : les variables d'environnement ne
// changent pas en cours de vie du processus.
var configurationAvis = kundello.ConfigurationDepuisEnv()

func mettreEnFileDemandeAvis(ctx context.Context, tx *sql.Tx, order Order, statut string) {
	if statut != "livree" || !configurationAvis.Active() {
		return
	}
	destinataire := strings.TrimSpace(order.Contact.Email)
	if destinataire == "" {
		// Commande prise au téléphone : il n'y a personne à qui écrire.
		return
	}
	/*
	 * Les produits sont relus depuis la commande enregistrée, et non depuis
	 * la structure en mémoire : les règles (photo obligatoire, doublons,
	 * URL utilisable) vivent dans le paquet kundello, au même endroit que
	 * celles employées à la relance. Deux implémentations finiraient par
	 * diverger, et une demande relancée ne vaudrait alors plus la demande
	 * d'origine sans que rien ne le signale.
	 *
	 * La transaction a déjà écrit le nouveau statut et la charge de la
	 * commande avant cet appel : la lecture voit donc bien la commande telle
	 * qu'elle sera après validation.
	 */
	produits, err := kundello.ProduitsDeLaCommande(ctx, tx, order.Number)
	if err != nil {
		log.Printf("produits illisibles pour la demande d’avis %s: %v", order.Number, err)
		return
	}
	_, err = kundello.Enqueue(ctx, tx, kundello.Invitation{
		Cle:      "avis:" + order.Number,
		Email:    destinataire,
		Prenom:   strings.TrimSpace(order.Contact.FirstName),
		Nom:      strings.TrimSpace(order.Contact.LastName),
		Commande: order.Number,
		Produits: produits,
	})
	if err != nil && !errors.Is(err, kundello.ErrDejaEnFile) {
		log.Printf("demande d'avis non mise en file pour la commande %s: %v", order.Number, err)
	}
}
