/**
 * Chemins de l’application, en un seul endroit.
 *
 * Écrits en dur dans les composants, ils se dupliquent et divergent : une route
 * renommée laisse derrière elle des liens morts qu’aucun outil ne signale, parce
 * qu’une chaîne de caractères ne se vérifie pas. Ici, TypeScript les contrôle.
 */
export const ROUTES = {
  home: '/',
  catalog: '/catalogue',
  collections: '/collections',
  product: '/produit/:id',
  cart: '/panier',
  login: '/login',
  account: '/compte',
  /* Tunnel de commande : trois pages, dans cet ordre. */
  checkoutShipping: '/commande/livraison',
  checkoutPayment: '/commande/paiement',
  orderConfirmation: '/commande/confirmation',
  /* Pages éditoriales : destinations des liens du pied de page. */
  help: '/aide',
  about: '/a-propos',
  legal: '/mentions-legales',
  privacy: '/confidentialite',
  terms: '/conditions-generales',
  accessibility: '/accessibilite',
  trackOrder: '/suivre-une-commande',
} as const

/** Lien vers la fiche d’un produit : `productPath('oud-satin')` → `/produit/oud-satin`. */
export function productPath(id: string): string {
  return ROUTES.product.replace(':id', encodeURIComponent(id))
}

/** Lien vers la création de compte, variante de la page de connexion. */
export const signupPath = `${ROUTES.login}?mode=inscription`
