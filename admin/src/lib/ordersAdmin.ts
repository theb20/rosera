import { readOrders, type Order, type OrderStatus } from '../domain/lib/orders'

/**
 * Écriture des commandes depuis le back-office.
 *
 * La boutique ne sait qu’ajouter une commande : passer de « en attente » à
 * « expédiée » est un geste de gérant, pas de cliente, et n’avait donc pas
 * lieu d’exister côté client.
 *
 * ⚠️ Tant qu’il n’y a pas de serveur, ce changement ne quitte pas ce
 *    navigateur : la cliente ne verra rien, aucun e-mail ne part. L’écran
 *    le dit, pour qu’on ne croie pas avoir prévenu quelqu’un.
 *
 * TODO backend : remplacer le corps par l’appel au service de commande ;
 * la signature n’a pas à changer.
 */
const KEY = 'rosera-commandes'

function write(orders: Order[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(orders))
  } catch {
    /* Stockage plein ou refusé : l’écran relira l’état réel. */
  }
}

/** Change le statut d’une commande. Rend la liste à jour. */
export function setOrderStatus(number: string, status: OrderStatus): Order[] {
  const orders = readOrders().map((o) => (o.number === number ? { ...o, status } : o))
  write(orders)
  return orders
}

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
