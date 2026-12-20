import { adminApi } from './api'
import { readOrders, replaceOrders, type Order, type OrderStatus } from '../domain/lib/orders'

export async function fetchOrders(): Promise<Order[]> {
  const response = await adminApi<{ items: Order[] }>('/v1/orders')
  if (!Array.isArray(response.items)) throw new Error('Réponse des commandes invalide')
  replaceOrders(response.items)
  return response.items
}

export async function fetchOrder(number: string): Promise<Order> {
  return adminApi<Order>(`/v1/orders/${encodeURIComponent(number)}`)
}

/** Le serveur valide les transitions et réserve ou restitue le stock. */
export async function setOrderStatus(number: string, status: OrderStatus): Promise<Order> {
  const updated = await adminApi<Order>(`/v1/orders/${encodeURIComponent(number)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
  replaceOrders(readOrders().map((order) => (order.number === number ? updated : order)))
  return updated
}

export interface OrderInternalNote {
  id: string
  author: string
  note: string
  createdAt: string
}

export async function fetchOrderNotes(number: string): Promise<OrderInternalNote[]> {
  const response = await adminApi<{ items: OrderInternalNote[] }>(
    `/v1/orders/${encodeURIComponent(number)}/notes`,
  )
  if (!Array.isArray(response.items)) throw new Error('Réponse des notes de commande invalide')
  return response.items
}

export const addOrderNote = (number: string, note: string) =>
  adminApi<OrderInternalNote>(`/v1/orders/${encodeURIComponent(number)}/notes`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  })

/**
 * Enchaînement normal d’une commande.
 *
 * L’annulation n’y figure pas : elle est possible depuis n’importe quel
 * état, mais ce n’est pas une étape, c’est une sortie de route. Et rien ne
 * suit « livrée » — une commande livrée est terminée.
 */
export const SUITE: Record<OrderStatus, OrderStatus | null> = {
  'en-attente': 'confirmee',
  confirmee: 'expediee',
  expediee: 'livree',
  livree: null,
  annulee: null,
}

/* ------------------------------------------------------------------ */
/* Tarification                                                        */
/* ------------------------------------------------------------------ */

export interface Tarification {
  /** Montants dans l’unité de facturation, comme partout ailleurs. */
  shipping: number
  discount: number
  fee: number
  /** Mot joint à la confirmation, repris dans l’e-mail de la cliente. */
  note?: string
}

/**
 * Arrête le prix d’une commande et la confirme.
 *
 * Un seul geste côté serveur : prix fixé, stock réservé, commande
 * confirmée, confirmation chiffrée envoyée. Les séparer laisserait des
 * commandes tarifées que personne n’a confirmées.
 *
 * Les prix unitaires ne sont pas modifiables : ils viennent du catalogue,
 * vérifiés à la création. Seuls livraison, remise et frais se décident ici.
 */
export async function confirmerTarification(number: string, prix: Tarification): Promise<Order> {
  const updated = await adminApi<Order>(`/v1/orders/${encodeURIComponent(number)}/tarification`, {
    method: 'POST',
    body: JSON.stringify(prix),
  })
  replaceOrders(readOrders().map((order) => (order.number === number ? updated : order)))
  return updated
}

/* ------------------------------------------------------------------ */
/* Registre d’encaissement                                             */
/* ------------------------------------------------------------------ */

export type EtatPaiement = 'unpaid' | 'partial' | 'paid' | 'refunded'

export interface Mouvement {
  id: string
  kind: 'encaissement' | 'remboursement'
  provider: string
  reference?: string
  status: string
  amount: number
  currency: string
  /** Numéro de reçu, pour un encaissement constaté seulement. */
  receipt?: string
  note?: string
  recordedBy: string
  createdAt: string
}

export interface Registre {
  total: number
  paid: number
  refunded: number
  due: number
  status: EtatPaiement
  currency: string
  movements: Mouvement[]
}

export const lireRegistre = (number: string) =>
  adminApi<Registre>(`/v1/orders/${encodeURIComponent(number)}/paiements`)

export interface SaisieMouvement {
  provider: string
  amount: number
  reference?: string
  /** Pour un encaissement seulement. Un remboursement n’a pas d’état. */
  status?: 'paid' | 'pending' | 'authorized' | 'failed'
  note?: string
}

export const enregistrerEncaissement = (number: string, saisie: SaisieMouvement) =>
  adminApi<Registre>(`/v1/orders/${encodeURIComponent(number)}/paiements`, {
    method: 'POST',
    body: JSON.stringify(saisie),
  })

export const enregistrerRemboursement = (number: string, saisie: SaisieMouvement) =>
  adminApi<Registre>(`/v1/orders/${encodeURIComponent(number)}/remboursements`, {
    method: 'POST',
    body: JSON.stringify(saisie),
  })

/** Ce que la gérante lit, plutôt que les mots du serveur. */
export const ETAT_PAIEMENT: Record<EtatPaiement, string> = {
  unpaid: 'Rien d’encaissé',
  partial: 'Partiellement réglée',
  paid: 'Réglée',
  refunded: 'Remboursée',
}

export const ETAT_MOUVEMENT: Record<string, string> = {
  paid: 'Encaissé',
  pending: 'En attente',
  authorized: 'Autorisé',
  failed: 'Refusé',
  refunded: 'Remboursé',
}
