import { SHOP } from '../config'
import type { CartLine } from '../context/CartContext'
import type { CheckoutAddress, CheckoutContact } from './checkout'

/**
 * Commandes passées, gardées dans le navigateur.
 *
 * ⚠️ Ce n’est pas un carnet de commandes : rien n’est transmis à la boutique,
 * aucun paiement n’est encaissé, aucun stock n’est décrémenté. C’est la trace
 * locale de ce que la cliente a validé, pour que la page de confirmation et
 * l’onglet « Mes commandes » montrent la commande qui vient d’être faite au
 * lieu d’un état vide — et pour que la forme des données soit celle que le
 * futur service recevra.
 *
 * À brancher : `placeOrder` est le seul point à remplacer par un appel au
 * serveur. Il rend déjà une commande complète ; il suffira qu’elle vienne de
 * la réponse plutôt que d’ici.
 */
const KEY = 'rosera-commandes'
const MAX = 20

export type OrderStatus = 'en-attente' | 'confirmee' | 'expediee' | 'livree' | 'annulee'

export interface OrderTotals {
  subtotal: number
  discount: number
  giftWrap: number
  shipping: number
  fee: number
  total: number
  points: number
}

export interface Order {
  /** Numéro lisible, communiqué à la cliente. */
  number: string
  /** Date de passation, au format ISO. */
  placedAt: string
  status: OrderStatus
  contact: CheckoutContact
  shippingAddress: CheckoutAddress | null
  /** Identifiant du mode de livraison et son libellé au moment de la commande. */
  shippingMethod: { id: string; label: string } | null
  paymentMethod: { id: string; label: string } | null
  /** Articles tels qu’ils étaient, prix compris : un tarif qui changera plus tard ne doit pas réécrire l’histoire. */
  items: Array<CartLine & { name: string; brand: string; unitPrice: number; variantLabel?: string }>
  samples: string[]
  gift: { wrap: boolean; message: string; hidePrices: boolean }
  promo: string | null
  totals: OrderTotals
  /** Fenêtre de livraison annoncée, au format ISO. */
  deliveryWindow: [string, string] | null
  currency: string
}

/**
 * Numéro de commande.
 *
 * Préfixe, date, puis quatre caractères tirés au sort : lisible au téléphone,
 * et suffisamment distinct pour que deux commandes du même jour ne se
 * confondent pas. Le vrai numéro viendra du serveur — celui-ci n’engage rien.
 */
export function orderNumber(now: Date = new Date(), random: () => number = Math.random): string {
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')
  // Sans I, O, 0 ni 1 : elles se confondent à l’oral comme à l’écrit.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let suffix = ''
  for (let i = 0; i < 4; i += 1) suffix += alphabet[Math.floor(random() * alphabet.length)]
  return `RO-${date}-${suffix}`
}

export function readOrders(): Order[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((o): o is Order => Boolean(o) && typeof o === 'object' && typeof (o as Order).number === 'string')
  } catch {
    return []
  }
}

export function findOrder(number: string): Order | null {
  return readOrders().find((o) => o.number === number) ?? null
}

/**
 * Enregistre une commande et la rend.
 *
 * TODO backend : remplacer le corps par l’appel au service de commande. La
 * signature n’a pas à changer — l’appelant attend déjà une commande numérotée.
 */
export function placeOrder(draft: Omit<Order, 'number' | 'placedAt' | 'status' | 'currency'>): Order {
  const order: Order = {
    ...draft,
    number: orderNumber(),
    placedAt: new Date().toISOString(),
    // « En attente » et non « confirmée » : sans paiement encaissé, annoncer
    // une commande confirmée serait faux.
    status: 'en-attente',
    currency: SHOP.currency,
  }
  try {
    localStorage.setItem(KEY, JSON.stringify([order, ...readOrders()].slice(0, MAX)))
  } catch {
    /* stockage indisponible : la commande reste affichée, sans historique */
  }
  return order
}

export function clearOrders(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* rien à nettoyer */
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  'en-attente': 'En attente de paiement',
  confirmee: 'Confirmée',
  expediee: 'Expédiée',
  livree: 'Livrée',
  annulee: 'Annulée',
}
