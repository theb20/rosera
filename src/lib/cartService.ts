import { SHOP, type Currency } from '../config'
import { CART, PROMO_CODES, SHIPPING_METHODS, type CountryCode, type PromoCode, type ShippingMethod } from '../data/cartConfig'

/**
 * Calculs du panier, sans interface.
 *
 * Tout ce qui touche à l’argent est ici, en fonctions pures : mêmes entrées,
 * mêmes sorties, aucun état caché, aucun accès au stockage. C’est ce qui
 * permet de les tester (`cartService.test.ts`) et de les relire sans ouvrir
 * un composant. L’affichage, lui, ne fait que mettre en forme ces résultats.
 */

/** Arrondi à l’unité de facturation : le franc CFA n’a pas de décimale. */
export function roundMoney(amount: number, currency: Currency = SHOP.currency): number {
  return currency === 'XOF' ? Math.round(amount) : Math.round(amount)
}

/** Ce qu’il reste à ajouter pour la livraison offerte. 0 si le seuil est franchi. */
export function freeShippingRemaining(subtotal: number): number {
  return Math.max(0, CART.freeShippingFrom - subtotal)
}

/** Avancement vers le seuil, entre 0 et 1. */
export function freeShippingProgress(subtotal: number): number {
  if (CART.freeShippingFrom <= 0) return 1
  return Math.min(1, Math.max(0, subtotal / CART.freeShippingFrom))
}

export type PromoError = 'inconnu' | 'expire' | 'minimum' | 'premiere' | 'deja-utilise' | 'aucun-article'

/**
 * Ce que la boutique sait de la cliente au moment où elle saisit un code.
 *
 * Passé en argument plutôt que lu ici : `cartService` reste une suite de
 * fonctions pures, testables sans navigateur ni commande enregistrée.
 */
export interface PromoContext {
  /** Nombre de commandes déjà passées, annulations comprises. */
  ordersPlaced?: number
  /** Codes déjà consommés par cette cliente. */
  usedCodes?: string[]
}

export interface PromoResult {
  ok: boolean
  promo?: PromoCode
  error?: PromoError
  /** Message prêt à afficher, en français. */
  message?: string
}

/**
 * Valide un code promotionnel pour un sous-total donné.
 *
 * L’ordre des refus compte : un code inconnu ne doit pas se voir reprocher un
 * montant minimum, et un code expiré n’a pas à être évalué plus loin.
 */
export function validatePromo(
  raw: string,
  subtotal: number,
  now: Date = new Date(),
  contexte: PromoContext = {},
): PromoResult {
  const code = raw.trim().toUpperCase()
  const promo = PROMO_CODES.find((p) => p.code === code)
  if (!promo) return { ok: false, error: 'inconnu', message: 'Ce code n’est pas reconnu.' }

  if (promo.expiresAt && new Date(promo.expiresAt).getTime() < now.getTime()) {
    return { ok: false, error: 'expire', message: 'Ce code a expiré.' }
  }
  if (promo.firstOrderOnly && (contexte.ordersPlaced ?? 0) > 0) {
    return {
      ok: false,
      error: 'premiere',
      message: 'Ce code est réservé à une première commande.',
    }
  }
  if (promo.oncePerCustomer && contexte.usedCodes?.includes(promo.code)) {
    return { ok: false, error: 'deja-utilise', message: 'Ce code a déjà été utilisé.' }
  }
  // Le sous-total reçu est celui des articles éligibles : un panier qui
  // n’en contient aucun ne peut pas prétendre à la remise, et le dire vaut
  // mieux que d’accepter un code qui retire zéro.
  if (subtotal <= 0) {
    return {
      ok: false,
      error: 'aucun-article',
      message: 'Aucun article de votre panier n’est éligible aux promotions.',
    }
  }
  if (promo.minSubtotal && subtotal < promo.minSubtotal) {
    return {
      ok: false,
      error: 'minimum',
      message: `Ce code s’applique dès ${formatForMessage(promo.minSubtotal, promo.currency)} d’achat éligible.`,
    }
  }
  return { ok: true, promo, message: promo.label }
}

/**
 * Remise accordée par un code.
 *
 * `subtotal` est le sous-total **éligible** : les articles exclus des
 * promotions n’y figurent pas. La remise est bornée deux fois — par son
 * plafond éventuel, puis par ce sous-total éligible, pour qu’un code ne
 * puisse jamais financer un article qui en est exclu ni rendre un total
 * négatif.
 */
export function discountFor(promo: PromoCode | null, subtotal: number): number {
  if (!promo) return 0
  if (subtotal <= 0) return 0
  if (promo.minSubtotal && subtotal < promo.minSubtotal) return 0
  const raw = promo.kind === 'percent' ? (subtotal * promo.value) / 100 : promo.value
  const plafonne = promo.maxDiscount ? Math.min(raw, promo.maxDiscount) : raw
  return Math.min(subtotal, roundMoney(plafonne))
}

/**
 * Coût de la livraison.
 *
 * Le seuil s’apprécie après remise : une remise qui fait repasser sous le
 * seuil retire la gratuité, sinon le code financerait aussi le transport.
 */
export function shippingCost(method: ShippingMethod | null, payable: number): number {
  if (!method) return 0
  if (method.price === 0) return 0
  if (method.alwaysPaid) return method.price
  return payable >= CART.freeShippingFrom ? 0 : method.price
}

/** Points de fidélité gagnés sur le montant réellement payé. */
export function loyaltyPoints(total: number): number {
  return Math.floor(Math.max(0, total) / CART.pointsPerUnit)
}

export interface TotalsInput {
  subtotal: number
  /**
   * Sous-total des articles ouverts aux promotions.
   *
   * Absent, il vaut le sous-total entier. La page panier le fournit en
   * retirant les articles marqués « hors promotions » : sans cela, un code
   * de 10 % s’appliquerait aussi aux coffrets qui en sont exclus — la
   * boutique afficherait l’exclusion sur la ligne et accorderait la remise
   * quand même.
   */
  eligibleSubtotal?: number
  promo?: PromoCode | null
  method?: ShippingMethod | null
  giftWrap?: boolean
  giftWrapPrice?: number
  /**
   * Frais du moyen de paiement, connus seulement à la dernière étape. Ils ne
   * comptent pas dans le seuil de livraison offerte : ce seuil porte sur ce
   * que la cliente achète, pas sur la façon dont elle règle.
   */
  fee?: number
}

export interface Totals {
  subtotal: number
  /** Part du sous-total ouverte aux promotions. */
  eligibleSubtotal: number
  discount: number
  giftWrap: number
  shipping: number
  fee: number
  total: number
  points: number
  /** Reste à atteindre pour la livraison offerte, après remise. */
  remainingForFreeShipping: number
  /**
   * Part de TVA contenue dans le total, extraite et non ajoutée.
   * Donnée pour mémoire sur la facture ; elle ne change pas le total.
   */
  vat: number
  /** Ce qu’il manque pour atteindre le minimum de commande. 0 si atteint. */
  missingForMinOrder: number
  /** Total au-delà du plafond de commande en ligne. */
  aboveMaxOrder: boolean
}

export function computeTotals({
  subtotal,
  eligibleSubtotal,
  promo = null,
  method = null,
  giftWrap = false,
  giftWrapPrice = CART.giftWrapPrice,
  fee = 0,
}: TotalsInput): Totals {
  const eligible = Math.min(eligibleSubtotal ?? subtotal, subtotal)
  const discount = discountFor(promo, eligible)
  const wrap = giftWrap ? giftWrapPrice : 0
  const payable = subtotal - discount
  const shipping = shippingCost(method, payable)
  const base = Math.max(0, payable + wrap + shipping + fee)
  const tax = vatPart(base)
  const total = SHOP.vat.included ? base : base + tax
  return {
    subtotal,
    eligibleSubtotal: eligible,
    discount,
    giftWrap: wrap,
    shipping,
    fee,
    total,
    points: loyaltyPoints(total),
    remainingForFreeShipping: freeShippingRemaining(payable),
    vat: tax,
    // Le minimum s’apprécie sur les articles payés, livraison exclue : une
    // commande ne devient pas acceptable parce qu’on a choisi le transport
    // le plus cher.
    missingForMinOrder: Math.max(0, CART.minOrder - payable),
    aboveMaxOrder: total > CART.maxOrder,
  }
}

/**
 * Part de TVA contenue dans un montant toutes taxes comprises.
 *
 * Extraction, pas addition : le prix affiché est déjà celui qui sera payé.
 * Retourne 0 si la maison n’est pas assujettie.
 */
export function vatPart(totalTtc: number): number {
  const { rate, included } = SHOP.vat
  if (rate <= 0) return 0
  if (!included) return roundMoney(totalTtc * rate / 100)
  return roundMoney(totalTtc - totalTtc / (1 + rate / 100))
}

/** Modes de livraison proposés pour un pays. */
export function shippingMethodsFor(country: CountryCode): ShippingMethod[] {
  return SHIPPING_METHODS[country]
}

export function findShippingMethod(country: CountryCode, id: string | null): ShippingMethod | null {
  if (!id) return null
  return SHIPPING_METHODS[country].find((m) => m.id === id) ?? null
}

/**
 * Fenêtre de livraison annoncée, en jours ouvrés.
 *
 * Préparation puis transport : la commande doit d'abord être préparée et
 * remise au livreur, et ce délai-là compte autant que la route. N'annoncer
 * que le transport promettait une date que la maison ne pouvait pas tenir,
 * et chaque jour d'écart revient en message « où est ma commande ».
 *
 * Le retrait en boutique fait exception et n'est pas passé ici : son délai
 * est écrit sur le mode lui-même.
 *
 * Les week-ends sont sautés : promettre un samedi quand personne ne livre le
 * samedi est le genre de détail qui se paie en service client.
 */
export function deliveryWindow(method: ShippingMethod | null, from: Date = new Date()): [Date, Date] | null {
  if (!method) return null
  const [preparationMin, preparationMax] = SHOP.handlingDays
  return [
    addBusinessDays(from, preparationMin + method.delay[0]),
    addBusinessDays(from, preparationMax + method.delay[1]),
  ]
}

export function addBusinessDays(from: Date, days: number): Date {
  const date = new Date(from.getTime())
  let left = days
  while (left > 0) {
    date.setDate(date.getDate() + 1)
    const day = date.getDay()
    if (day !== 0 && day !== 6) left -= 1
  }
  return date
}

/** « mer. 17 – jeu. 18 déc. », ou un seul jour quand la fenêtre est d’un jour. */
export function formatDeliveryWindow(window: [Date, Date] | null): string {
  if (!window) return ''
  const [start, end] = window
  const day = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' })
  const full = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
  if (start.toDateString() === end.toDateString()) return full.format(start)
  return `${day.format(start)} – ${full.format(end)}`
}

function formatForMessage(amount: number, currency: Currency = SHOP.currency): string {
  return currency === 'XOF'
    ? `${new Intl.NumberFormat('fr-FR').format(amount)} FCFA`
    : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(amount / 100)
}
