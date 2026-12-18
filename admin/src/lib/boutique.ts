/**
 * Adresse publique de la boutique, pour les liens qui sortent du back-office.
 *
 * Même raison d'être que `API_PRODUCTION` dans `api.ts` : les liens étaient
 * écrits en dur vers `http://localhost:5173`, ce qui marche tant qu'on
 * développe et casse dès que le back-office est en ligne — « Voir la
 * boutique » renvoyait la personne vers sa propre machine.
 *
 * `VITE_SHOP_URL` reste prioritaire pour viser une préproduction.
 */
const BOUTIQUE_PRODUCTION = 'https://rosera-by-skignas.web.app'
const BOUTIQUE_DEV = 'http://localhost:5173'

export const BOUTIQUE_URL = (
  import.meta.env.VITE_SHOP_URL ?? (import.meta.env.PROD ? BOUTIQUE_PRODUCTION : BOUTIQUE_DEV)
).replace(/\/$/, '')

/** `/produit/123` → `https://rosera-by-skignas.web.app/produit/123` */
export function lienBoutique(chemin = ''): string {
  if (!chemin) return BOUTIQUE_URL
  return `${BOUTIQUE_URL}${chemin.startsWith('/') ? chemin : `/${chemin}`}`
}
