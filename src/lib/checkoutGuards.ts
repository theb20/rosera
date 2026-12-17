import { formatPrice } from '../config'
import { CART } from '../data/cartConfig'
import type { Totals } from './cartService'

/**
 * Ce qui empêche une commande de partir.
 *
 * Rassemblé ici parce que trois écrans posent la même question — le
 * récapitulatif du panier, la barre collante du mobile, et chaque étape du
 * tunnel. Trois copies du test divergeraient à la première règle ajoutée,
 * et la cliente pourrait entrer dans le tunnel par un chemin qui ne vérifie
 * pas ce qu’un autre refuse.
 *
 * Chaque blocage dit ce qui ne va pas **et** ce qu’il faut faire : « panier
 * invalide » laisse la cliente sans geste possible.
 */
export interface Blocage {
  /** Code court, pour les tests et le suivi. */
  cle: 'vide' | 'rupture' | 'minimum' | 'plafond' | 'trop-articles'
  message: string
}

export interface EtatPanier {
  lignes: number
  articles: number
  hasOutOfStock: boolean
  totals: Totals
}

/**
 * Le premier obstacle rencontré, ou `null` si la commande peut partir.
 *
 * L’ordre n’est pas indifférent : un panier vide n’a pas à s’entendre dire
 * qu’il n’atteint pas le minimum, et une rupture se règle avant un montant.
 */
export function blocageCommande({ lignes, articles, hasOutOfStock, totals }: EtatPanier): Blocage | null {
  if (lignes === 0) return { cle: 'vide', message: 'Votre panier est vide.' }

  if (hasOutOfStock) {
    return { cle: 'rupture', message: 'Un article est indisponible. Retirez-le pour poursuivre.' }
  }

  if (articles > CART.maxItemsPerOrder) {
    return {
      cle: 'trop-articles',
      message: `Une commande en ligne accepte ${CART.maxItemsPerOrder} articles au maximum. Retirez-en ${articles - CART.maxItemsPerOrder} ou passez une seconde commande.`,
    }
  }

  if (totals.missingForMinOrder > 0) {
    return {
      cle: 'minimum',
      message: `Commande à partir de ${formatPrice(CART.minOrder)}. Ajoutez ${formatPrice(totals.missingForMinOrder)} pour poursuivre.`,
    }
  }

  if (totals.aboveMaxOrder) {
    return {
      cle: 'plafond',
      message: `Au-delà de ${formatPrice(CART.maxOrder)}, la commande se prépare avec nous directement. Écrivez-nous pour qu’on la prenne en main.`,
    }
  }

  return null
}
