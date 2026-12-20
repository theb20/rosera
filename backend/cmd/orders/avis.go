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
	_, err := kundello.Enqueue(ctx, tx, kundello.Invitation{
		Cle:      "avis:" + order.Number,
		Email:    destinataire,
		Prenom:   strings.TrimSpace(order.Contact.FirstName),
		Nom:      strings.TrimSpace(order.Contact.LastName),
		Commande: order.Number,
		Produits: produitsPourAvis(order),
	})
	if err != nil && !errors.Is(err, kundello.ErrDejaEnFile) {
		log.Printf("demande d'avis non mise en file pour la commande %s: %v", order.Number, err)
	}
}

/*
 * produitsPourAvis traduit les articles de la commande.
 *
 * Le `sku` attendu par Kundello est l'identifiant catalogue du produit : les
 * lignes de commande n'en portent pas d'autre, et c'est lui qui reste stable
 * quand un nom change. Les variantes (teinte, format) ne sont pas distinguées,
 * car l'avis porte sur le produit et non sur la déclinaison achetée.
 *
 * La photo est facultative chez Kundello, et absente ici : une ligne de
 * commande ne conserve pas l'URL de l'image. L'ajouter demanderait d'aller
 * lire le catalogue au moment de la livraison, donc de risquer l'image d'un
 * autre produit si la fiche a changé depuis l'achat.
 *
 * Un même produit acheté deux fois ne donne qu'une demande d'avis : deux
 * entrées avec le même sku feraient deux demandes pour la même chose.
 */
func produitsPourAvis(order Order) []kundello.Produit {
	produits := make([]kundello.Produit, 0, len(order.Items))
	vus := make(map[string]struct{}, len(order.Items))
	for _, article := range order.Items {
		sku := strings.TrimSpace(article.ProductID)
		nom := strings.TrimSpace(article.Name)
		if sku == "" || nom == "" {
			continue
		}
		if _, deja := vus[sku]; deja {
			continue
		}
		vus[sku] = struct{}{}
		produits = append(produits, kundello.Produit{SKU: sku, Nom: nom})
	}
	return produits
}
