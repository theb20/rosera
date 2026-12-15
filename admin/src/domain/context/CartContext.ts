/**
 * Les types du panier, repris de la boutique.
 *
 * Côté client, ces types vivent dans `src/context/CartContext.tsx`, au
 * milieu du fournisseur React qui tient le panier. Le back-office n’a que
 * faire du fournisseur — il ne met rien au panier — mais il lit des
 * commandes, et une commande est faite de lignes de panier.
 *
 * Seules les formes sont donc recopiées ici, sous le même chemin, pour que
 * les fichiers repris de la boutique compilent sans être retouchés.
 *
 * ⚠️ Recopie. Toute évolution de `CartLine` dans la boutique doit être
 *    reportée ici, sans quoi les deux projets liront une commande
 *    différemment. Le jour où un serveur existera, ces types viendront de
 *    lui — ou d’un paquet partagé — et ce fichier disparaîtra.
 */
export interface CartLine {
  productId: string
  qty: number
  shade?: string
  /** Contenance choisie, quand le produit en propose plusieurs. */
  variantId?: string
  /** Gravure offerte, sur les parfums éligibles. */
  engraving?: string
  /** Prix unitaire au moment de la mise au panier. */
  priceAtAdd?: number
}

export interface GiftOptions {
  wrap: boolean
  message: string
  hidePrices: boolean
}
