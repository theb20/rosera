import { SHOP } from '../config'
import { ROUTES } from '../routes'

/**
 * Les pages fixes du site, avec leur titre et leur résumé.
 *
 * Un seul endroit, parce qu'ils servent deux fois : la page les pose dans le
 * `<head>` une fois React chargé, et `scripts/sitemap.mjs` les écrit dans le
 * HTML servi avant lui. Tenus séparément, les deux divergent au premier
 * remaniement — et c'est la version pré-rendue, invisible dans un navigateur,
 * qui reste en cache chez les moteurs et les réseaux sociaux.
 *
 * Ce qui n'y figure pas n'est pas indexable : panier, compte, tunnel de
 * commande et mot de passe oublié n'ont rien à proposer à une visiteuse venue
 * d'une recherche, et `robots.txt` les écarte.
 */
export interface StaticPage {
  path: string
  /** Titre sans le nom de la boutique : il est ajouté par `Seo`. */
  title: string
  description: string
  /** Indications pour le plan de site. Les moteurs en font ce qu'ils veulent. */
  priority: string
  changefreq: string
}

export const STATIC_PAGES = {
  collections: {
    path: ROUTES.collections,
    title: 'Les collections',
    description: `Toutes les collections ${SHOP.name} : parfums, maquillage, soin, corps, cheveux et homme. Six univers, une même exigence.`,
    priority: '0.8',
    changefreq: 'weekly',
  },
  help: {
    path: ROUTES.help,
    title: 'Aide',
    description: 'Livraison, retours, paiement, fidélité : les réponses aux questions les plus fréquentes.',
    priority: '0.6',
    changefreq: 'monthly',
  },
  contact: {
    path: ROUTES.contact,
    title: 'Nous contacter',
    description: `Contactez l’équipe ${SHOP.name} pour une question sur un produit, une commande ou un partenariat.`,
    priority: '0.5',
    changefreq: 'monthly',
  },
  about: {
    path: ROUTES.about,
    title: 'À propos',
    description: `${SHOP.name}, parfumerie à Abidjan : la maison, ses engagements, le recrutement et la presse.`,
    priority: '0.6',
    changefreq: 'monthly',
  },
  legal: {
    path: ROUTES.legal,
    title: 'Mentions légales',
    description: `Éditeur, hébergement, propriété intellectuelle et modération du site ${SHOP.name}.`,
    priority: '0.3',
    changefreq: 'yearly',
  },
  privacy: {
    path: ROUTES.privacy,
    title: 'Confidentialité',
    description: `Ce que ${SHOP.name} recueille, ce qu’elle en fait, et comment exercer vos droits.`,
    priority: '0.3',
    changefreq: 'yearly',
  },
  terms: {
    path: ROUTES.terms,
    title: 'Conditions générales',
    description: `Conditions générales de vente de ${SHOP.name} : commande, paiement, livraison, rétractation.`,
    priority: '0.3',
    changefreq: 'yearly',
  },
  accessibility: {
    path: ROUTES.accessibility,
    title: 'Accessibilité',
    description: `Ce qui a été fait pour rendre ${SHOP.name} utilisable par tous, et ce qui reste à faire.`,
    priority: '0.3',
    changefreq: 'yearly',
  },
} as const satisfies Record<string, StaticPage>

/** Les mêmes, en liste, pour le plan de site et le pré-rendu. */
export const STATIC_PAGE_LIST: StaticPage[] = Object.values(STATIC_PAGES)
