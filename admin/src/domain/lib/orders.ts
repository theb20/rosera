import type { CartLine } from '../context/CartContext'
import type { Currency } from '../config'
import type { CheckoutAddress, CheckoutContact } from './checkout'

/** Cache de lecture des commandes chargées depuis l’API pour les statistiques existantes. */
const KEY = 'rosera-commandes'

export type OrderStatus = 'en-attente' | 'confirmee' | 'expediee' | 'livree' | 'annulee'

export interface OrderTotals {
  subtotal: number
  discount: number
  giftWrap: number
  shipping: number
  fee: number
  total: number
  vat: number
  points: number
}

export interface OrderStatusEvent {
  from?: OrderStatus
  to: OrderStatus
  actor: string
  at: string
}

export interface Order {
  id: string
  /** Numéro lisible, communiqué à la cliente. */
  number: string
  /** Date de passation, au format ISO. */
  placedAt: string
  status: OrderStatus
  statusHistory: OrderStatusEvent[]
  pricingStatus: 'awaiting_confirmation' | 'confirmed'
  paymentStatus: 'not_configured' | 'pending' | 'paid' | 'failed' | 'refunded'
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
  currency: Currency
}

/** Les statistiques existantes lisent ce cache, alimenté à la connexion par l’API protégée. */
export function readOrders(): Order[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (o): o is Order =>
        Boolean(o) &&
        typeof o === 'object' &&
        typeof (o as Order).id === 'string' &&
        typeof (o as Order).number === 'string',
    )
  } catch {
    return []
  }
}

export function findOrder(number: string): Order | null {
  return readOrders().find((o) => o.number === number) ?? null
}

export function replaceOrders(orders: Order[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(orders))
  } catch {
    /* Cache local indisponible : les écrans de commandes utilisent l’API. */
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  'en-attente': 'À confirmer',
  confirmee: 'Confirmée',
  expediee: 'Expédiée',
  livree: 'Livrée',
  annulee: 'Annulée',
}
