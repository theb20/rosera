import { SHOP, type Currency } from '../config'

/**
 * Règles commerciales du panier, rassemblées.
 *
 * Seuils, tarifs, codes et barèmes vivent ici et nulle part ailleurs : une
 * remise écrite en dur dans un composant est introuvable le jour où elle
 * change. Le service de calcul (`lib/cartService`) ne fait que les appliquer.
 *
 * ⚠️ VALEURS DE DÉMONSTRATION. Les tarifs, les délais et les codes promo
 * doivent être confirmés par la maison avant la mise en ligne.
 */
export const CART = {
  /** Livraison offerte à partir de ce montant. */
  freeShippingFrom: SHOP.freeShippingFrom,
  /** Plafond par ligne, au-delà du stock disponible. */
  maxQtyPerLine: 10,
  /** Emballage cadeau : 0 = offert. */
  giftWrapPrice: 0,
  engravingMaxLength: 20,
  giftMessageMaxLength: 200,
  samplesMax: 2,
  /** Un point de fidélité par tranche de ce montant dépensé. */
  pointsPerUnit: 100,
  /** Palier auquel un cadeau est à choisir dans le programme. */
  pointsPerGift: 150,
} as const

export type CountryCode = 'ci' | 'fr'

export interface ShippingMethod {
  id: string
  label: string
  /** Précision affichée sous le libellé. */
  detail: string
  price: number
  /** Fenêtre de livraison, en jours ouvrés après la commande. */
  delay: [number, number]
  /** Un retrait ne se livre pas : pas de fenêtre de livraison à annoncer. */
  pickup?: boolean
  /**
   * Mode exclu de la livraison offerte. L’express reste facturé quel que soit
   * le montant : la gratuité porte sur le transport ordinaire, pas sur le
   * supplément de rapidité.
   */
  alwaysPaid?: boolean
}

/** Modes de livraison par pays d’expédition. */
export const SHIPPING_METHODS: Record<CountryCode, ShippingMethod[]> = {
  ci: [
    { id: 'standard-abidjan', label: 'Livraison standard · Abidjan', detail: 'Sous 2 à 3 jours ouvrés', price: 2000, delay: [2, 3] },
    { id: 'express-abidjan', label: 'Express · Abidjan', detail: 'Livrée en 24 h', price: 5000, delay: [1, 1], alwaysPaid: true },
    { id: 'interieur', label: 'Intérieur du pays', detail: 'Sous 3 à 5 jours ouvrés', price: 4000, delay: [3, 5] },
    { id: 'retrait', label: 'Retrait en boutique', detail: 'Cocody, dès le lendemain', price: 0, delay: [1, 1], pickup: true },
  ],
  fr: [
    { id: 'colissimo', label: 'Colissimo à domicile', detail: 'Sous 2 à 4 jours ouvrés', price: 590, delay: [2, 4] },
    { id: 'express-fr', label: 'Express 24 h', detail: 'Commande avant 14 h', price: 1290, delay: [1, 1], alwaysPaid: true },
    { id: 'point-relais', label: 'Point relais', detail: 'Sous 3 à 5 jours ouvrés', price: 390, delay: [3, 5] },
  ],
}

export type PromoKind = 'percent' | 'amount'

export interface PromoCode {
  code: string
  kind: PromoKind
  /** Pourcentage (10 = -10 %) ou montant retiré, dans l’unité de la devise. */
  value: number
  label: string
  /** Montant d’achat minimum, s’il y en a un. */
  minSubtotal?: number
  /** Date de fin, au format ISO. Absente : le code ne périme pas. */
  expiresAt?: string
  /** Devise pour laquelle le code vaut, quand il retire un montant. */
  currency?: Currency
}

/** Codes acceptés. Mockés : aucun service de promotion n’est branché. */
export const PROMO_CODES: PromoCode[] = [
  { code: 'BIENVENUE10', kind: 'percent', value: 10, label: '10 % sur votre première commande' },
  { code: 'ROSERA5000', kind: 'amount', value: 5000, label: '5 000 FCFA dès 30 000 FCFA d’achat', minSubtotal: 30000, currency: 'XOF' },
  { code: 'NOEL2025', kind: 'percent', value: 15, label: 'Offre de fin d’année', expiresAt: '2025-12-31' },
]
