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
		Produits: produitsPourAvis(ctx, tx, order),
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
 * La photo, elle, est documentée comme facultative par Kundello — mais ne
 * l'est pas : un diagnostic a montré que la même requête passe avec elle
 * (HTTP 200) et échoue sans elle (HTTP 500, corps vide). Elle est donc
 * obligatoire en pratique, et va la chercher dans le catalogue.
 *
 * Une ligne de commande ne conserve pas l'URL de l'image : elle est relue
 * dans la fiche produit au moment de la livraison. Le risque est connu — une
 * fiche modifiée entre l'achat et la livraison montrera sa nouvelle image —
 * mais il est préférable à l'alternative, qui était de ne rien envoyer du tout.
 *
 * Un produit sans image est écarté de la liste plutôt qu'envoyé avec une image
 * de remplacement : montrer la photo d'autre chose dans une demande d'avis
 * ferait noter le mauvais produit. Si aucun n'a d'image, la liste est vide et
 * seule la demande d'avis boutique part — ce que Kundello accepte.
 *
 * Un même produit acheté deux fois ne donne qu'une demande d'avis : deux
 * entrées avec le même sku feraient deux demandes pour la même chose.
 */
func produitsPourAvis(ctx context.Context, tx *sql.Tx, order Order) []kundello.Produit {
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
		photo := photoProduit(ctx, tx, sku)
		if photo == "" {
			log.Printf("demande d’avis %s: produit %s sans image, écarté de la liste", order.Number, sku)
			continue
		}
		produits = append(produits, kundello.Produit{SKU: sku, Nom: nom, Photo: photo})
	}
	return produits
}

/*
 * photoProduit rend la première image de la fiche, ou rien.
 *
 * Seules les URL absolues en HTTPS sont retenues. Une URL relative serait
 * inexploitable chez un tiers qui ne connaît pas le domaine de la boutique,
 * et une URL en clair serait bloquée par la plupart des messageries.
 *
 * L'absence d'image n'est pas une erreur : elle écarte le produit, et la
 * demande part quand même pour les autres.
 */
func photoProduit(ctx context.Context, tx *sql.Tx, productID string) string {
	var image sql.NullString
	err := tx.QueryRowContext(ctx,
		`SELECT json_extract(payload_json,'$.images[0]') FROM products WHERE id=?`,
		productID).Scan(&image)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		log.Printf("image du produit %s illisible: %v", productID, err)
		return ""
	}
	url := strings.TrimSpace(image.String)
	if !strings.HasPrefix(url, "https://") {
		return ""
	}
	return url
}
