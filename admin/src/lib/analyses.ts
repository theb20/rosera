import { PRODUCTS, type Category } from '../domain/data/products'
import type { Order } from '../domain/lib/orders'
import { encaissees } from './stats'

/**
 * Agrégats de l’écran « Statistiques ».
 *
 * Trois règles tenues d’un bout à l’autre :
 *
 * 1. Rien n’est inventé. Une boutique sans vente affiche zéro, et une
 *    mesure dont la donnée source n’existe pas est annoncée comme
 *    manquante, pas remplacée par un nombre plausible.
 * 2. Ce qui repose sur une hypothèse le dit. Le bénéfice en est une : le
 *    catalogue ne porte pas de prix d’achat, donc la marge est saisie par
 *    le gérant. C’est une estimation, l’écran l’écrit.
 * 3. Les périodes sont comparées à périmètre égal. Les trente derniers
 *    jours se comparent aux trente précédents, jamais au mois civil.
 */

/** Durées proposées, en jours. */
export const PERIODES = [7, 14, 30, 90] as const
export type Periode = (typeof PERIODES)[number]

export const LIBELLE_PERIODE: Record<Periode, string> = {
  7: '7 jours',
  14: '14 jours',
  30: '30 jours',
  90: '90 jours',
}

export interface PointJour {
  /** Clé ISO, AAAA-MM-JJ. */
  jour: string
  date: Date
  montant: number
  commandes: number
}

/** Minuit, aujourd’hui — borne haute de toutes les périodes. */
const minuit = (ref: Date = new Date()) => {
  const d = new Date(ref)
  d.setHours(0, 0, 0, 0)
  return d
}

/**
 * Chiffre d’affaires par jour.
 *
 * `recul` décale la fenêtre vers le passé, en jours : `recul = jours` donne
 * la période immédiatement précédente, celle à laquelle on compare.
 *
 * Les jours sans vente restent dans la série, à zéro. Les retirer donnerait
 * une courbe qui se resserre sur les jours fastes et laisse croire à une
 * activité continue.
 */
export function serieJour(orders: Order[], jours: number, recul = 0, ref: Date = new Date()): PointJour[] {
  const fin = minuit(ref)
  fin.setDate(fin.getDate() - recul)

  const serie: PointJour[] = Array.from({ length: jours }, (_, i) => {
    const date = new Date(fin)
    date.setDate(date.getDate() - (jours - 1 - i))
    return { jour: isoJour(date), date, montant: 0, commandes: 0 }
  })

  const index = new Map(serie.map((p) => [p.jour, p]))
  for (const o of encaissees(orders)) {
    const point = index.get(o.placedAt.slice(0, 10))
    if (!point) continue
    point.montant += o.totals.total
    point.commandes += 1
  }
  return serie
}

/** Clé de jour dans le fuseau local — `toISOString` basculerait d’un jour. */
const isoJour = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Les commandes encaissées tombant dans la fenêtre. */
export function surPeriode(orders: Order[], jours: number, recul = 0, ref: Date = new Date()): Order[] {
  const bornes = new Set(serieJour([], jours, recul, ref).map((p) => p.jour))
  return encaissees(orders).filter((o) => bornes.has(o.placedAt.slice(0, 10)))
}

/**
 * Variation entre deux périodes, en pourcentage.
 *
 * `null` quand la période de référence est à zéro : « +100 % » depuis rien
 * n’a pas de sens, et « +∞ » encore moins. Mieux vaut l’absence de chiffre
 * qu’un chiffre qui ment.
 */
export const variation = (courant: number, precedent: number): number | null =>
  precedent === 0 ? null : ((courant - precedent) / precedent) * 100

/* ------------------------------------------------------------------ */
/* Bénéfices                                                           */
/* ------------------------------------------------------------------ */

/**
 * Taux de marge brute par rayon, en pourcentage du prix de vente.
 *
 * ⚠️ Ce sont des hypothèses de travail, pas des données. Le catalogue
 * (`domain/data/products.ts`) n’a pas de champ `cost` : tant qu’il n’en a
 * pas, aucun bénéfice ne peut être calculé, seulement estimé. Les ordres de
 * grandeur retenus sont ceux usuels de la distribution sélective en
 * parfumerie — la marge sur un parfum de marque est plus étroite que sur
 * un soin, et le gérant les corrige à l’écran.
 */
export const MARGE_PAR_DEFAUT: Record<Category, number> = {
  parfum: 35,
  maquillage: 50,
  soin: 48,
  corps: 45,
  cheveux: 42,
  homme: 38,
}

export interface MargeRayon {
  category: Category
  label: string
  ca: number
  cout: number
  marge: number
  taux: number
  unites: number
}

export interface Benefice {
  /** Chiffre d’affaires des articles, hors livraison, frais et remises. */
  caArticles: number
  /** Chiffre d’affaires encaissé, livraison et frais compris, remises déduites. */
  caTotal: number
  coutMarchandise: number
  /** Remises accordées : elles sortent de la marge, pas du coût d’achat. */
  remises: number
  livraison: number
  frais: number
  /** Marge brute estimée : marge sur articles − remises. */
  beneficeBrut: number
  parRayon: MargeRayon[]
  /** Part du chiffre d’affaires articles que représente le bénéfice brut. */
  tauxGlobal: number | null
  /** Lignes dont le produit n’est plus au catalogue : marge inconnue. */
  lignesOrphelines: number
}

const LABEL_RAYON: Record<Category, string> = {
  parfum: 'Parfum',
  maquillage: 'Maquillage',
  soin: 'Soin',
  corps: 'Corps',
  cheveux: 'Cheveux',
  homme: 'Homme',
}

/**
 * Bénéfice brut estimé, rayon par rayon.
 *
 * Le calcul suit la ligne de commande, pas le total : appliquer un taux
 * moyen au chiffre global reviendrait à supposer que les ventes se
 * répartissent comme le catalogue, ce qui est faux dès qu’un best-seller
 * tire les volumes.
 *
 * Les remises de code promo sont retranchées de la marge au niveau de la
 * commande : elles ne sont rattachables à aucune ligne, le code portant sur
 * le panier entier.
 */
export function benefice(orders: Order[], taux: Record<Category, number>): Benefice {
  const retenues = encaissees(orders)
  const parRayon = new Map<Category, MargeRayon>()
  let caArticles = 0
  let lignesOrphelines = 0

  for (const o of retenues) {
    for (const l of o.items) {
      const ligne = l.unitPrice * l.qty
      caArticles += ligne
      const produit = PRODUCTS.find((p) => p.id === l.productId)
      if (!produit) {
        lignesOrphelines += 1
        continue
      }
      const rayon = produit.category
      const vu =
        parRayon.get(rayon) ??
        ({ category: rayon, label: LABEL_RAYON[rayon], ca: 0, cout: 0, marge: 0, taux: taux[rayon], unites: 0 } satisfies MargeRayon)
      const marge = ligne * (taux[rayon] / 100)
      vu.ca += ligne
      vu.marge += marge
      vu.cout += ligne - marge
      vu.unites += l.qty
      vu.taux = taux[rayon]
      parRayon.set(rayon, vu)
    }
  }

  const somme = (f: (o: Order) => number) => retenues.reduce((s, o) => s + f(o), 0)
  const remises = somme((o) => o.totals.discount)
  const margeArticles = [...parRayon.values()].reduce((s, r) => s + r.marge, 0)
  const beneficeBrut = margeArticles - remises

  return {
    caArticles,
    caTotal: somme((o) => o.totals.total),
    coutMarchandise: [...parRayon.values()].reduce((s, r) => s + r.cout, 0),
    remises,
    livraison: somme((o) => o.totals.shipping),
    frais: somme((o) => o.totals.fee),
    beneficeBrut,
    parRayon: [...parRayon.values()].sort((a, b) => b.marge - a.marge),
    tauxGlobal: caArticles === 0 ? null : (beneficeBrut / caArticles) * 100,
    lignesOrphelines,
  }
}

/* ------------------------------------------------------------------ */
/* Panier                                                              */
/* ------------------------------------------------------------------ */

/**
 * Médiane des paniers.
 *
 * La moyenne seule trompe sur de petits volumes : une commande de coffret à
 * 200 000 FCFA parmi dix commandes de 20 000 la tire de moitié. Les deux
 * ensemble disent si le panier moyen décrit la clientèle ou un cas isolé.
 */
export function medianePanier(orders: Order[]): number | null {
  const montants = encaissees(orders)
    .map((o) => o.totals.total)
    .sort((a, b) => a - b)
  if (montants.length === 0) return null
  const milieu = Math.floor(montants.length / 2)
  return montants.length % 2 ? montants[milieu] : (montants[milieu - 1] + montants[milieu]) / 2
}

export interface Tranche {
  min: number
  max: number | null
  label: string
  commandes: number
  montant: number
}

/**
 * Répartition des paniers par tranche de montant.
 *
 * Les bornes sont fixes et lisibles, pas calculées sur les données : des
 * tranches qui bougent à chaque commande rendent deux captures
 * incomparables.
 */
export function tranchesPanier(orders: Order[]): Tranche[] {
  const bornes: Array<[number, number | null]> = [
    [0, 15000],
    [15000, 30000],
    [30000, 50000],
    [50000, 100000],
    [100000, null],
  ]
  const tranches: Tranche[] = bornes.map(([min, max]) => ({
    min,
    max,
    label: max === null ? `${min / 1000} k et plus` : `${min / 1000}–${max / 1000} k`,
    commandes: 0,
    montant: 0,
  }))
  for (const o of encaissees(orders)) {
    const t = tranches.find((x) => o.totals.total >= x.min && (x.max === null || o.totals.total < x.max))
    if (t) {
      t.commandes += 1
      t.montant += o.totals.total
    }
  }
  return tranches
}

/* ------------------------------------------------------------------ */
/* Conversion                                                          */
/* ------------------------------------------------------------------ */

/**
 * Une étape de l’entonnoir.
 *
 * `valeur: null` signifie « pas mesuré », ce qui n’est pas « zéro ». La
 * distinction est tout l’intérêt de l’écran : un taux de conversion calculé
 * sur une audience inconnue est un nombre arbitraire, et un nombre
 * arbitraire dans un outil de pilotage finit par décider à la place du
 * gérant.
 */
export interface Etape {
  cle: string
  label: string
  valeur: number | null
  /** Ce qui alimenterait l’étape, quand elle n’est pas mesurée. */
  attendu?: string
}

export interface Entonnoir {
  etapes: Etape[]
  /** Commandes rapportées aux visites. `null` tant que l’audience n’est pas mesurée. */
  taux: number | null
}

export function entonnoir(orders: Order[]): Entonnoir {
  const retenues = encaissees(orders)
  const payees = retenues.filter((o) => o.status !== 'en-attente')
  return {
    etapes: [
      {
        cle: 'visites',
        label: 'Visites',
        valeur: null,
        attendu: 'Une mesure d’audience. La boutique appelle bien track(), mais la fonction ne transmet rien : elle attend un service.',
      },
      {
        cle: 'fiches',
        label: 'Fiches produit vues',
        valeur: null,
        attendu: 'Le même service d’audience, événement « produit vu ».',
      },
      {
        cle: 'paniers',
        label: 'Paniers commencés',
        valeur: null,
        attendu: 'Le panier vit dans le navigateur de la cliente ; aucun relevé ne remonte ici.',
      },
      { cle: 'commandes', label: 'Commandes passées', valeur: retenues.length },
      { cle: 'payees', label: 'Commandes confirmées', valeur: payees.length },
    ],
    taux: null,
  }
}

/* ------------------------------------------------------------------ */
/* Formats                                                             */
/* ------------------------------------------------------------------ */

/** Pourcentage signé, une décimale, espace insécable avant le signe %. */
export const pourcent = (v: number, decimales = 1) =>
  `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(decimales).replace('.', ',')} %`

/** Pourcentage non signé, pour une part. */
export const part = (v: number, decimales = 0) => `${v.toFixed(decimales).replace('.', ',')} %`

/**
 * Montant abrégé, pour les graduations d’axe.
 *
 * « 200 000 FCFA » déborde de la marge et se fait couper ; « 200 k » tient
 * et suffit à donner l’ordre de grandeur, le chiffre exact venant du survol
 * et du tableau.
 */
export function montantCourt(v: number): string {
  if (v === 0) return '0'
  if (Math.abs(v) >= 1_000_000) return `${arrondi(v / 1_000_000)}\u00a0M`
  if (Math.abs(v) >= 1_000) return `${arrondi(v / 1_000)}\u00a0k`
  return String(Math.round(v))
}

const arrondi = (v: number) =>
  (Math.round(v * 10) / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 })

export const jourCourt = (d: Date) => d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })
