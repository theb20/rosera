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
  /**
   * Montant minimum d’une commande, avant livraison.
   *
   * En dessous, le transport et la préparation coûtent plus cher que la
   * vente. Le seuil se juge sur le payable (après remise) : accorder un
   * code puis refuser la commande qu’il a fait passer sous le seuil serait
   * incompréhensible.
   *
   * ⚠️ VALEUR À CONFIRMER par la maison.
   */
  minOrder: 5000,
  /**
   * Plafond d’une commande passée en ligne.
   *
   * Au-delà, la commande se traite de la main à la main : c’est la barrière
   * la plus simple contre la carte volée et la commande saisie de travers
   * (un zéro de trop sur une quantité).
   *
   * ⚠️ VALEUR À CONFIRMER par la maison.
   */
  maxOrder: 2000000,
  /** Articles maximum dans un même panier, toutes lignes confondues. */
  maxItemsPerOrder: 50,
} as const

export type CountryCode = 'ci'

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
  /**
   * Réservé à une première commande.
   *
   * Un code qui annonce « votre première commande » et s’applique à la
   * dixième n’est pas une faveur : c’est une promesse fausse faite aux
   * nouvelles clientes, et une perte sèche sur les fidèles qui l’auraient
   * payé plein tarif.
   */
  firstOrderOnly?: boolean
  /** Utilisable une seule fois par cliente. */
  oncePerCustomer?: boolean
  /**
   * Remise maximale accordée, pour un code en pourcentage.
   *
   * Sans plafond, « −15 % » sur un panier de 500 000 FCFA retire 75 000 FCFA :
   * une offre pensée pour un panier moyen ne doit pas se retourner sur les
   * gros paniers.
   */
  maxDiscount?: number
}

/** Codes acceptés. Mockés : aucun service de promotion n’est branché. */
export const PROMO_CODES: PromoCode[] = [
  {
    code: 'BIENVENUE10',
    kind: 'percent',
    value: 10,
    label: '10 % sur votre première commande',
    firstOrderOnly: true,
    oncePerCustomer: true,
    maxDiscount: 15000,
  },
  {
    code: 'ROSERA5000',
    kind: 'amount',
    value: 5000,
    label: '5 000 FCFA dès 30 000 FCFA d’achat',
    minSubtotal: 30000,
    currency: 'XOF',
    oncePerCustomer: true,
  },
  { code: 'NOEL2025', kind: 'percent', value: 15, label: 'Offre de fin d’année', expiresAt: '2025-12-31', maxDiscount: 25000 },
]
