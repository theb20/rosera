import { TIERS, type LoyaltyTier } from '../data/loyalty'
import { readOrders, type Order } from './orders'

/**
 * État du programme de fidélité d’une cliente.
 *
 * Tout se déduit des commandes passées : rien n’est tiré au sort, rien n’est
 * posé d’avance. Sans commande, le compte est à zéro et la carte le dit —
 * un compteur inventé serait découvert au premier achat, quand le chiffre
 * cesserait de correspondre.
 */
export interface LoyaltyState {
  points: number
  /** Nombre de commandes retenues dans le calcul. */
  orders: number
  /** Montant cumulé des commandes, dans l’unité de facturation. */
  spent: number
  /** Date de la première commande, au format ISO. Absente : aucune commande. */
  since: string | null
  tier: LoyaltyTier
  /** Palier suivant, ou `null` au sommet du programme. */
  next: LoyaltyTier | null
  /** Points restants pour atteindre le palier suivant. 0 au sommet. */
  remaining: number
  /** Avancement dans le palier courant, entre 0 et 1. */
  progress: number
  /** Vrai tant qu’aucune commande n’a été passée. */
  pristine: boolean
}

/** Le palier correspondant à un cumul de points. */
export function tierFor(points: number, tiers: LoyaltyTier[] = TIERS): LoyaltyTier {
  // Parcours à rebours : le premier seuil franchi en partant du haut est le bon.
  return [...tiers].sort((a, b) => a.from - b.from).reverse().find((t) => points >= t.from) ?? tiers[0] ?? TIERS[0]
}

export function nextTier(points: number, tiers: LoyaltyTier[] = TIERS): LoyaltyTier | null {
  return [...tiers].sort((a, b) => a.from - b.from).find((t) => t.from > points) ?? null
}

/**
 * Agrège des commandes en un état de fidélité.
 *
 * Fonction pure : elle reçoit les commandes, elle n’en cherche aucune. C’est
 * ce qui permet de l’éprouver sans navigateur, et de lui donner demain les
 * commandes venues du serveur sans toucher une ligne.
 */
export function summarize(orders: Order[], tiers: LoyaltyTier[] = TIERS): LoyaltyState {
  // Les points suivent une commande payée et tarifée, pas une demande.
  const retenues = orders.filter(
    (o) => o.status !== 'annulee' && o.pricingStatus === 'confirmed' && o.paymentStatus === 'paid',
  )
  const points = retenues.reduce((n, o) => n + (o.totals.points ?? 0), 0)
  const spent = retenues.reduce((n, o) => n + (o.totals.total ?? 0), 0)
  const dates = retenues.map((o) => o.placedAt).filter(Boolean).sort()

  const tier = tierFor(points, tiers)
  const next = nextTier(points, tiers)
  const span = next ? next.from - tier.from : 0

  return {
    points,
    orders: retenues.length,
    spent,
    since: dates[0] ?? null,
    tier,
    next,
    remaining: next ? Math.max(0, next.from - points) : 0,
    progress: next && span > 0 ? Math.min(1, Math.max(0, (points - tier.from) / span)) : 1,
    pristine: retenues.length === 0,
  }
}

/** L’état de fidélité d’après les commandes gardées dans le navigateur. */
export function readLoyalty(): LoyaltyState {
  return summarize(readOrders())
}

/**
 * Numéro de carte, dérivé de l’adresse e-mail.
 *
 * Déterministe : la même adresse rend toujours le même numéro, sans qu’il
 * faille le stocker ni le faire émettre par un serveur qui n’existe pas. Ce
 * n’est pas un identifiant de compte et cela ne protège rien — c’est un
 * numéro à lire en caisse, qui sera remplacé par celui du vrai programme.
 */
export function cardNumber(email: string): string {
  const seed = email.trim().toLowerCase()
  if (!seed) return '—— ———— ————'
  // Hachage simple et stable (variante de djb2), suffisant pour un affichage.
  let hash = 5381
  for (let i = 0; i < seed.length; i += 1) hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0
  const digits = String(hash).padStart(10, '0').slice(0, 10)
  return `RO ${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`.trimEnd()
}

export { TIERS }
export type { LoyaltyTier }
