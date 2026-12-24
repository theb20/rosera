/**
 * Chemins de l’application, en un seul endroit.
 *
 * Écrits en dur dans les composants, ils se dupliquent et divergent : une route
 * renommée laisse derrière elle des liens morts qu’aucun outil ne signale, parce
 * qu’une chaîne de caractères ne se vérifie pas. Ici, TypeScript les contrôle.
 */
export const ROUTES = {
  home: '/',
  /*
   * Le catalogue EST la page d'accueil : c'est lui que voit une visiteuse
   * qui tape le nom du site. L'ancienne adresse `/catalogue` continue de
   * répondre — voir `catalogLegacy` — pour ne casser ni les liens déjà
   * partagés, ni le sitemap, ni les résultats déjà indexés.
   */
  catalog: '/',
  /** Ancienne adresse du catalogue. Redirige vers `catalog`, requête comprise. */
  catalogLegacy: '/catalogue',
  collections: '/collections',
  product: '/produit/:id',
  cart: '/panier',
  login: '/login',
  passwordForgot: '/mot-de-passe',
  passwordReset: '/mot-de-passe/nouveau',
  account: '/compte',
  /* Tunnel de commande : trois pages, dans cet ordre. */
  checkoutShipping: '/commande/livraison',
  checkoutPayment: '/commande/paiement',
  orderConfirmation: '/commande/confirmation',
  /* Pages éditoriales : destinations des liens du pied de page. */
  help: '/aide',
  contact: '/contact',
  about: '/a-propos',
  legal: '/mentions-legales',
  privacy: '/confidentialite',
  terms: '/conditions-generales',
  accessibility: '/accessibilite',
  trackOrder: '/suivre-une-commande',
  /**
   * Avis sur l'achat, atteint par le lien unique du courrier de livraison.
   * Le jeton voyage en requête (`?jeton=`) et n'est jamais affiché.
   */
  shopReview: '/avis/:numero',
} as const

/** Lien vers la fiche d’un produit : `productPath('oud-satin')` → `/produit/oud-satin`. */
export function productPath(id: string): string {
  return ROUTES.product.replace(':id', encodeURIComponent(id))
}

/** Lien vers la création de compte, variante de la page de connexion. */
export const signupPath = `${ROUTES.login}?mode=inscription`

/** Lien d'invitation a donner son avis sur une commande livree. */
export function shopReviewPath(orderNumber: string): string {
  return ROUTES.shopReview.replace(':numero', encodeURIComponent(orderNumber))
}
