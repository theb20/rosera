/**
 * Adresse publique de la boutique, pour les liens sortants du back-office
 * (« Voir la boutique », « voir ce produit »).
 *
 * Vient d'Infisical (`VITE_SHOP_URL`, dossier /back-office). Ces liens étaient
 * autrefois écrits en dur vers localhost, ce qui renvoyait la personne vers sa
 * propre machine une fois le back-office en ligne.
 */
export const BOUTIQUE_URL = (import.meta.env.VITE_SHOP_URL ?? '').replace(/\/$/, '')

if (import.meta.env.PROD && !BOUTIQUE_URL) {
  throw new Error('VITE_SHOP_URL doit pointer vers la boutique pour un build de production.')
}

/** `/produit/123` → `https://rosera-by-skignas.web.app/produit/123` */
export function lienBoutique(chemin = ''): string {
  if (!chemin) return BOUTIQUE_URL
  return `${BOUTIQUE_URL}${chemin.startsWith('/') ? chemin : `/${chemin}`}`
}
