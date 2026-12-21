import type { CartLine } from '../context/CartContext'
import type { CheckoutAddress, CheckoutContact } from './checkout'
import { apiRequest } from './api'
import { cartTrackingId } from './cartTracking'

/** Cache local des dernières commandes réellement enregistrées par le serveur. */
const KEY = 'rosera-commandes'
const MAX = 20
const ACCESS_KEY = 'rosera-order-access'

export type OrderStatus = 'en-attente' | 'confirmee' | 'expediee' | 'livree' | 'annulee'
export type PricingStatus = 'awaiting_confirmation' | 'confirmed'
export type PaymentStatus = 'not_configured' | 'pending' | 'paid' | 'failed' | 'refunded'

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
  pricingStatus: PricingStatus
  paymentStatus: PaymentStatus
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

function cachedServerOrder(value: unknown): Order | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const statuses: OrderStatus[] = ['en-attente', 'confirmee', 'expediee', 'livree', 'annulee']
  const payments: PaymentStatus[] = ['not_configured', 'pending', 'paid', 'failed', 'refunded']
  if (
    typeof raw.id !== 'string' ||
    typeof raw.number !== 'string' ||
    typeof raw.placedAt !== 'string' ||
    !statuses.includes(raw.status as OrderStatus) ||
    !Array.isArray(raw.items) ||
    !raw.contact ||
    typeof raw.contact !== 'object' ||
    !raw.totals ||
    typeof raw.totals !== 'object'
  ) {
    return null
  }
  if (
    raw.pricingStatus !== undefined &&
    raw.pricingStatus !== 'awaiting_confirmation' &&
    raw.pricingStatus !== 'confirmed'
  ) {
    return null
  }
  return {
    ...raw,
    pricingStatus: raw.pricingStatus === 'confirmed' ? 'confirmed' : 'awaiting_confirmation',
    paymentStatus: payments.includes(raw.paymentStatus as PaymentStatus)
      ? (raw.paymentStatus as PaymentStatus)
      : 'not_configured',
    statusHistory: Array.isArray(raw.statusHistory) ? (raw.statusHistory as OrderStatusEvent[]) : [],
  } as Order
}

/**
 * Ce que ce navigateur sait des commandes déjà passées, pour juger un code.
 *
 * ⚠️ Vérification de confort, pas de sécurité. Elle s’appuie sur le cache
 * local : vider son navigateur ou changer d’appareil la remet à zéro. Un
 * code réservé à la première commande ne tient vraiment que si le serveur
 * le vérifie aussi, sur le compte client — c’est l’étape qui reste à faire
 * côté service de promotions.
 */
export function promoContext(): { ordersPlaced: number; usedCodes: string[] } {
  const orders = readOrders()
  return {
    ordersPlaced: orders.length,
    usedCodes: orders.flatMap((o) => (typeof o.promo === 'string' && o.promo ? [o.promo.toUpperCase()] : [])),
  }
}

export function readOrders(): Order[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.flatMap((item) => {
      const order = cachedServerOrder(item)
      return order ? [order] : []
    })
  } catch {
    return []
  }
}

export function findOrder(number: string): Order | null {
  return readOrders().find((o) => o.number === number) ?? null
}

export function cacheOrders(orders: Order[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(orders.slice(0, MAX)))
    return true
  } catch {
    return false
  }
}

export function getOrderAccessToken(number: string): string | null {
  try {
    const tokens: unknown = JSON.parse(localStorage.getItem(ACCESS_KEY) ?? '{}')
    if (!tokens || typeof tokens !== 'object' || !(number in tokens)) return null
    const token = (tokens as Record<string, unknown>)[number]
    return typeof token === 'string' ? token : null
  } catch {
    return null
  }
}

export async function fetchOrder(number: string, accessToken: string): Promise<Order> {
  return apiRequest<Order>(`/v1/orders/${encodeURIComponent(number)}`, {
    headers: { 'X-Order-Access-Token': accessToken },
  })
}

export async function lookupOrder(number: string, contact: string, turnstileToken: string): Promise<Order> {
  return apiRequest<Order>('/v1/orders/track', {
    method: 'POST',
    body: JSON.stringify({ number, contact, turnstileToken }),
  })
}

export type OrderReturnReason =
  | 'produit-endommage'
  | 'article-manquant'
  | 'erreur-de-commande'
  | 'ne-convient-pas'
  | 'autre'

export async function requestOrderReturn(
  number: string,
  accessToken: string,
  reason: OrderReturnReason,
  message: string,
  turnstileToken: string,
): Promise<{ id: string; status: string }> {
  return apiRequest<{ id: string; status: string }>(`/v1/orders/${encodeURIComponent(number)}/returns`, {
    method: 'POST',
    headers: { 'X-Order-Access-Token': accessToken },
    body: JSON.stringify({ reason, message, turnstileToken }),
  })
}

export async function refreshOrder(number: string): Promise<Order | null> {
  const cached = findOrder(number)
  const accessToken = getOrderAccessToken(number)
  if (!accessToken) return cached
  const order = await fetchOrder(number, accessToken)
  cacheOrders([order, ...readOrders().filter((item) => item.number !== number)])
  return order
}

export async function placeOrder(
  turnstileToken: string,
  draft: Omit<
    Order,
    'id' | 'number' | 'placedAt' | 'status' | 'statusHistory' | 'pricingStatus' | 'paymentStatus' | 'currency'
  >,
): Promise<{ order: Order; accessToken: string; storageWarning: boolean }> {
  const response = await apiRequest<{ order: Order; accessToken: string }>('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({
      turnstileToken,
      cartId: cartTrackingId(),
      contact: draft.contact,
      shippingAddress: draft.shippingAddress,
      shippingMethod: draft.shippingMethod,
      paymentMethod: draft.paymentMethod,
      items: draft.items.map(({ productId, qty, variantId, shade, engraving }) => ({
        productId,
        qty,
        variantId,
        shade,
        engraving,
      })),
      samples: draft.samples,
      gift: draft.gift,
      promo: draft.promo,
    }),
  })
  let storageWarning = !cacheOrders([response.order, ...readOrders()])
  try {
    const tokens: unknown = JSON.parse(localStorage.getItem(ACCESS_KEY) ?? '{}')
    const stored = tokens && typeof tokens === 'object' ? (tokens as Record<string, unknown>) : {}
    localStorage.setItem(ACCESS_KEY, JSON.stringify({ ...stored, [response.order.number]: response.accessToken }))
  } catch {
    storageWarning = true
  }
  return { ...response, storageWarning }
}

export function clearOrders(): void {
  try {
    localStorage.removeItem(KEY)
    localStorage.removeItem(ACCESS_KEY)
  } catch {
    /* rien à nettoyer */
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  'en-attente': 'À confirmer',
  confirmee: 'Confirmée',
  expediee: 'Expédiée',
  livree: 'Livrée',
  annulee: 'Annulée',
}
