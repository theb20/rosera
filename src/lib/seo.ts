import { SHOP } from '../config'
import type { Product } from '../data/products'

/**
 * Réglages de référencement, en un seul endroit.
 *
 * L’URL du site ne peut pas être devinée : elle sert à écrire les liens
 * canoniques et les aperçus de partage, qui doivent être absolus. Mets-la dans
 * un fichier `.env` à la racine :
 *
 *     VITE_SITE_URL=https://ton-domaine.fr
 *
 * Sans cela, la valeur ci-dessous est utilisée — elle est volontairement fausse
 * pour que l’oubli se voie, plutôt que de publier des canoniques vers un
 * domaine qui n’est pas le tien.
 */
export const SITE = {
  url: String(import.meta.env.VITE_SITE_URL ?? 'https://rosera.example').replace(/\/+$/, ''),
  locale: 'fr_FR',
  /** Image des aperçus de partage. En JPG/PNG : les réseaux refusent le SVG. */
  defaultImage: '/imgs/hero/noel-trio-oud.jpg',
} as const

/** `/catalogue` → `https://ton-domaine.fr/catalogue`. Une URL déjà absolue est rendue telle quelle. */
export function absoluteUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path
  return SITE.url + (path.startsWith('/') ? path : `/${path}`)
}

/**
 * Adresse absolue utilisable ici et maintenant, pour un QR code ou un lien à
 * recopier.
 *
 * Elle diffère d’`absoluteUrl` sur un point : à défaut de `VITE_SITE_URL`,
 * elle prend l’origine réellement servie au lieu du domaine d’alerte. Un
 * canonique faux doit se voir ; un QR faux, lui, ne se voit pas — il se
 * scanne, et mène dans le vide.
 */
export function shareableUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path
  const base = import.meta.env.VITE_SITE_URL
    ? SITE.url
    : typeof window !== 'undefined'
      ? window.location.origin
      : SITE.url
  return base + (path.startsWith('/') ? path : `/${path}`)
}

/**
 * Données structurées (schema.org, format JSON-LD).
 *
 * Elles ne changent rien à l’affichage : elles disent aux moteurs ce que la
 * page contient. C’est ce qui permet le prix, la note et le fil d’Ariane sous
 * un résultat de recherche, qu’un texte seul ne suffit pas à obtenir.
 */
export function organizationLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SHOP.name,
    url: SITE.url,
    logo: absoluteUrl('/imgs/logos/logo-black-rosera.svg'),
    slogan: SHOP.slogan,
  }
}

/** Décrit le site et sa recherche interne, que Google peut afficher sous le résultat. */
export function websiteLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SHOP.name,
    url: SITE.url,
    inLanguage: 'fr-FR',
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE.url}/catalogue?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  }
}

/** Les prix sont stockés en centimes pour l’euro, en unités entières pour le FCFA. */
function schemaPrice(amount: number): string {
  return SHOP.currency === 'EUR' ? (amount / 100).toFixed(2) : String(amount)
}

export function productLd(product: Product, path: string, image: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    sku: product.id,
    image: [absoluteUrl(image)],
    brand: { '@type': 'Brand', name: product.brand },
    category: product.category,
    offers: {
      '@type': 'Offer',
      url: absoluteUrl(path),
      price: schemaPrice(product.price),
      priceCurrency: SHOP.currency,
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
    },
    // Déclarée seulement s’il y a de vrais avis : une note sans avis derrière
    // est un faux signal, et Google sanctionne les données structurées fausses.
    ...(product.reviews > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: product.rating,
            reviewCount: product.reviews,
          },
        }
      : {}),
  }
}

/** Fil d’Ariane : `[['Accueil', '/'], ['Parfum', '/catalogue?cat=parfum']]`. */
export function breadcrumbLd(trail: [label: string, path: string][]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, path], index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: absoluteUrl(path),
    })),
  }
}
