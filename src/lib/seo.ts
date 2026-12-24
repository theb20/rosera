import { SHOP } from '../config'
import { SHIPPING_METHODS } from '../data/cartConfig'
import type { Product } from '../data/products'

/**
 * Réglages de référencement, en un seul endroit.
 *
 * L’URL du site sert à écrire les liens canoniques et les aperçus de partage,
 * qui doivent être absolus. Elle peut être remplacée dans `.env` :
 *
 *     VITE_SITE_URL=https://ton-domaine.fr
 *
 * La valeur vient d'Infisical (dossier /boutique) ; il n'y a plus de repli
 * écrit en dur.
 */
export const SITE = {
  url: String(import.meta.env.VITE_SITE_URL ?? '').replace(/\/+$/, ''),
  locale: 'fr_FR',
  /** Image des aperçus de partage. En JPG/PNG : les réseaux refusent le SVG. */
  defaultImage: '/imgs/og-image.jpg',
  /**
   * Dimensions de `defaultImage`, déclarées aux réseaux sociaux.
   *
   * Sans elles, Facebook et WhatsApp téléchargent l'image avant de savoir s'ils
   * peuvent la mettre en grand : le premier partage d'un lien sort alors en
   * vignette, et le cache garde ce mauvais format plusieurs jours.
   */
  imageWidth: 1280,
  imageHeight: 654,
} as const

/** `/` → `https://ton-domaine.fr/`. Une URL déjà absolue est rendue telle quelle. */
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
  const { email, phone, address } = SHOP.contact

  return {
    '@context': 'https://schema.org',
    // `OnlineStore` plutôt qu'`Organization` : Google y rattache le nom du
    // marchand, le logo et les avis vendeur, qu'une organisation générique
    // n'obtient pas.
    '@type': 'OnlineStore',
    // Une identité stable, que les autres blocs peuvent citer : sans elle,
    // chaque page déclare une maison de plus portant le même nom.
    '@id': `${SITE.url}/#organisation`,
    name: SHOP.name,
    url: SITE.url,
    logo: absoluteUrl('/android-chrome-512x512.png'),
    image: absoluteUrl(SITE.defaultImage),
    slogan: SHOP.slogan,
    description: `${SHOP.name} — maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes.`,
    currenciesAccepted: SHOP.currency,
    // Les coordonnées ne sont déclarées que renseignées : un champ vide vaut
    // mieux qu'une adresse inventée, qu'un moteur confronte à ses propres
    // sources et retient contre le site.
    ...(email ? { email } : {}),
    ...(phone ? { telephone: phone } : {}),
    ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address } } : {}),
    ...(email || phone
      ? {
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer service',
            availableLanguage: ['fr'],
            ...(email ? { email } : {}),
            ...(phone ? { telephone: phone } : {}),
          },
        }
      : {}),
  }
}

/** Décrit le site et sa recherche interne, que Google peut afficher sous le résultat. */
export function websiteLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE.url}/#site`,
    name: SHOP.name,
    url: SITE.url,
    inLanguage: 'fr-FR',
    publisher: { '@id': `${SITE.url}/#organisation` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE.url}/?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  }
}

/** Les prix sont stockés en centimes pour l’euro, en unités entières pour le FCFA. */
function schemaPrice(amount: number): string {
  return SHOP.currency === 'EUR' ? (amount / 100).toFixed(2) : String(amount)
}

/**
 * Validité du prix annoncé.
 *
 * Google attend une date au-delà de laquelle l'offre n'engage plus. Sans elle,
 * la Search Console signale l'offre comme incomplète ; avec une date passée,
 * elle la rejette. Six mois glissants : assez long pour ne pas expirer entre
 * deux mises en ligne, assez court pour rester une promesse tenable.
 */
function priceValidUntil(): string {
  const date = new Date()
  date.setMonth(date.getMonth() + 6)
  return date.toISOString().slice(0, 10)
}

/**
 * Date a partir de laquelle l'offre vaut : celle de la publication.
 *
 * Le prix declare est celui que la page porte le jour ou elle est generee,
 * et chaque reconstruction la remet a jour. Rien d'invente : c'est bien de
 * ce jour-la que date le tarif affiche.
 */
function priceValidFrom(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Livraison declaree aux moteurs, lue dans les modes reellement proposes.
 *
 * Sans ce bloc, la Search Console signale l'offre comme incomplete et le
 * resultat enrichi sort sans delai ni frais de port — deux informations que
 * la cliente cherche avant de cliquer, et que le concurrent qui les declare
 * affiche a sa place.
 *
 * Rien n'est invente : le tarif et la fenetre viennent de `SHIPPING_METHODS`,
 * les memes que ceux factures au tunnel de commande. Le mode retenu est le
 * mode ordinaire le moins cher, hors retrait en boutique — un retrait n'est
 * pas une livraison, et l'express est exclu de la gratuite.
 */
function shippingDetailsLd() {
  const ordinaires = SHIPPING_METHODS.ci.filter((mode) => !mode.pickup && !mode.alwaysPaid)
  const mode = ordinaires.reduce<(typeof ordinaires)[number] | undefined>(
    (meilleur, candidat) => (!meilleur || candidat.price < meilleur.price ? candidat : meilleur),
    undefined,
  )
  if (!mode) return undefined

  const [minimum, maximum] = mode.delay
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: {
      '@type': 'MonetaryAmount',
      value: schemaPrice(mode.price),
      currency: SHOP.currency,
    },
    shippingDestination: {
      '@type': 'DefinedRegion',
      addressCountry: 'CI',
    },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      // Preparation puis transport : les deux moities du delai que la
      // cliente lit dans le resultat de recherche. Declarer le seul transit
      // annoncait une livraison plus rapide que la vraie.
      handlingTime: {
        '@type': 'QuantitativeValue',
        minValue: SHOP.handlingDays[0],
        maxValue: SHOP.handlingDays[1],
        unitCode: 'DAY',
      },
      transitTime: {
        '@type': 'QuantitativeValue',
        minValue: minimum,
        maxValue: maximum,
        unitCode: 'DAY',
      },
      businessDays: {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: [
          'https://schema.org/Monday',
          'https://schema.org/Tuesday',
          'https://schema.org/Wednesday',
          'https://schema.org/Thursday',
          'https://schema.org/Friday',
        ],
      },
    },
  }
}

/** Acheminement du retour, tel que la page d'aide le decrit. */
function returnMethodLd(): string | string[] {
  const parMail = 'https://schema.org/ReturnByMail'
  const enBoutique = 'https://schema.org/ReturnInStore'
  if (SHOP.returns.method === 'both') return [parMail, enBoutique]
  return SHOP.returns.method === 'store' ? enBoutique : parMail
}

export function productLd(product: Product, path: string, image: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    sku: product.id,
    mpn: product.id,
    image: [absoluteUrl(image)],
    brand: { '@type': 'Brand', name: product.brand },
    category: product.category,
    inLanguage: 'fr-FR',
    // Contenance et teinte, quand la fiche en porte une : ce sont elles qui
    // distinguent deux fiches sœurs aux noms presque identiques, et sans elles
    // un moteur les prend pour la même page publiée deux fois.
    ...(product.volume ? { size: product.volume } : {}),
    ...(product.shadeLabel ? { color: product.shadeLabel } : {}),
    offers: {
      '@type': 'Offer',
      url: absoluteUrl(path),
      price: schemaPrice(product.price),
      priceCurrency: SHOP.currency,
      validFrom: priceValidFrom(),
      priceValidUntil: priceValidUntil(),
      // Le stock n'est affirmé que connu : `undefined` veut dire « non
      // renseigné », pas « épuisé » (voir `Product.stock`).
      availability:
        product.stock === undefined
          ? 'https://schema.org/InStock'
          : product.stock > 0
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@id': `${SITE.url}/#organisation` },
      ...(shippingDetailsLd() ? { shippingDetails: shippingDetailsLd() } : {}),
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'CI',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: SHOP.returnDays,
        returnMethod: returnMethodLd(),
        /*
        Le cout du renvoi depend du motif, et schema.org sait le dire.

        `returnFees` porte le cas ordinaire — changer d'avis — puis les deux
        champs suivants le detaillent. `ReturnFeesCustomerResponsibility`
        plutot que `ReturnShippingFees` : la cliente organise et paie elle
        meme l'envoi, et la maison n'a donc aucun montant a annoncer.
        */
        returnFees: SHOP.returns.remorseAtCustomerExpense
          ? 'https://schema.org/ReturnFeesCustomerResponsibility'
          : 'https://schema.org/FreeReturn',
        customerRemorseReturnFees: SHOP.returns.remorseAtCustomerExpense
          ? 'https://schema.org/ReturnFeesCustomerResponsibility'
          : 'https://schema.org/FreeReturn',
        ...(SHOP.returns.defectIsFree
          ? { itemDefectReturnFees: 'https://schema.org/FreeReturn' }
          : {}),
      },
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

/** Fil d’Ariane : `[['Accueil', '/'], ['Parfum', '/?cat=parfum']]`. */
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

/**
 * Liste de produits d'une page de rayon ou de collection.
 *
 * Elle dit au moteur que la page est une vitrine et dans quel ordre les
 * produits y figurent. C'est ce qui permet au résultat de pointer la bonne
 * fiche plutôt que le haut de la liste, et ce qui distingue un rayon d'une
 * page dupliquée de plus : sans elle, six rayons au même gabarit se
 * ressemblent trop pour être indexés séparément.
 */
export function itemListLd(
  items: { name: string; path: string }[],
  { name, path }: { name: string; path: string },
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url: absoluteUrl(path),
    numberOfItems: items.length,
    itemListOrder: 'https://schema.org/ItemListOrderAscending',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: absoluteUrl(item.path),
    })),
  }
}
