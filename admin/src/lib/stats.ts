import { PRODUCTS, type Product } from '../domain/data/products'
import type { Order, OrderStatus } from '../domain/lib/orders'

/**
 * Agrégats du tableau de bord.
 *
 * Tout est calculé à partir des commandes réellement enregistrées. Aucune
 * valeur n’est inventée pour « remplir » un graphique : une boutique qui
 * n’a pas encore vendu affiche zéro, et c’est l’information juste.
 */

/** Seules les commandes payées et tarifées comptent comme ventes réalisées. */
export const encaissees = (orders: Order[]) =>
  orders.filter((o) => o.status !== 'annulee' && o.pricingStatus === 'confirmed' && o.paymentStatus === 'paid')

export const chiffre = (orders: Order[]) =>
  encaissees(orders).reduce((s, o) => s + o.totals.total, 0)

export const articles = (orders: Order[]) =>
  encaissees(orders).reduce((s, o) => s + o.items.reduce((n, l) => n + l.qty, 0), 0)

/** Panier moyen. `null` plutôt que 0 quand il n’y a rien : la nuance compte. */
export const panierMoyen = (orders: Order[]): number | null => {
  const retenues = encaissees(orders)
  return retenues.length ? chiffre(retenues) / retenues.length : null
}

export const parStatut = (orders: Order[]): Record<OrderStatus, number> => {
  const vide: Record<OrderStatus, number> = {
    'en-attente': 0,
    confirmee: 0,
    expediee: 0,
    livree: 0,
    annulee: 0,
  }
  for (const o of orders) vide[o.status]++
  return vide
}

/** Produits les plus vendus, d’après les lignes de commande. */
export interface Vente {
  product: Product | undefined
  productId: string
  name: string
  qty: number
  revenu: number
}

export function meilleuresVentes(orders: Order[], limite = 8): Vente[] {
  const cumul = new Map<string, Vente>()
  for (const o of encaissees(orders)) {
    for (const l of o.items) {
      const vu = cumul.get(l.productId) ?? {
        productId: l.productId,
        product: PRODUCTS.find((p) => p.id === l.productId),
        name: l.name,
        qty: 0,
        revenu: 0,
      }
      vu.qty += l.qty
      vu.revenu += l.unitPrice * l.qty
      cumul.set(l.productId, vu)
    }
  }
  return [...cumul.values()].sort((a, b) => b.qty - a.qty).slice(0, limite)
}

/**
 * Chiffre d’affaires par jour, sur les `jours` derniers.
 *
 * Les jours sans vente sont présents avec zéro : les omettre donnerait une
 * courbe qui se resserre sur les jours fastes et laisse croire à une
 * activité continue.
 */
export function parJour(orders: Order[], jours = 14): Array<{ jour: string; date: Date; montant: number }> {
  const aujourdhui = new Date()
  aujourdhui.setHours(0, 0, 0, 0)

  const serie = Array.from({ length: jours }, (_, i) => {
    const date = new Date(aujourdhui)
    date.setDate(date.getDate() - (jours - 1 - i))
    return { jour: date.toISOString().slice(0, 10), date, montant: 0 }
  })

  for (const o of encaissees(orders)) {
    const jour = o.placedAt.slice(0, 10)
    const case_ = serie.find((s) => s.jour === jour)
    if (case_) case_.montant += o.totals.total
  }
  return serie
}

/** Clients déduits des commandes : une adresse e-mail, une personne. */
export interface Client {
  email: string
  nom: string
  phone: string
  commandes: Order[]
  total: number
  derniere: string
}

export function clients(orders: Order[]): Client[] {
  const parMail = new Map<string, Client>()
  for (const o of orders) {
    const email = o.contact.email.toLowerCase()
    if (!email) continue
    const vu = parMail.get(email) ?? {
      email,
      nom: `${o.contact.firstName} ${o.contact.lastName}`.trim(),
      phone: o.contact.phone,
      commandes: [],
      total: 0,
      derniere: o.placedAt,
    }
    vu.commandes.push(o)
    if (o.status !== 'annulee' && o.pricingStatus === 'confirmed' && o.paymentStatus === 'paid') {
      vu.total += o.totals.total
    }
    if (o.placedAt > vu.derniere) vu.derniere = o.placedAt
    parMail.set(email, vu)
  }
  return [...parMail.values()].sort((a, b) => b.derniere.localeCompare(a.derniere))
}

/** Date lisible, en français. */
export const dateCourte = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })

export const dateLongue = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
