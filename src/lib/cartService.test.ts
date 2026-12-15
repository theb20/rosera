import { describe, expect, it } from 'vitest'
import {
  addBusinessDays,
  computeTotals,
  discountFor,
  formatDeliveryWindow,
  freeShippingRemaining,
  loyaltyPoints,
  roundMoney,
  shippingCost,
  validatePromo,
} from './cartService'
import { PROMO_CODES, SHIPPING_METHODS } from '../data/cartConfig'

const standard = SHIPPING_METHODS.ci[0] // 2 000 FCFA
const retrait = SHIPPING_METHODS.ci[3] // gratuit
const bienvenue = PROMO_CODES[0]
const rosera5000 = PROMO_CODES[1]
const expire = PROMO_CODES[2]

describe('seuil de livraison', () => {
  it('annonce ce qu’il reste à ajouter', () => {
    expect(freeShippingRemaining(17000)).toBe(8000)
  })

  it('tombe à zéro une fois le seuil atteint', () => {
    expect(freeShippingRemaining(25000)).toBe(0)
    expect(freeShippingRemaining(40000)).toBe(0)
  })

  it('offre la livraison au-dessus du seuil', () => {
    expect(shippingCost(standard, 25000)).toBe(0)
    expect(shippingCost(standard, 24999)).toBe(2000)
  })

  it('facture l’express même au-dessus du seuil', () => {
    const express = SHIPPING_METHODS.ci[1]
    expect(shippingCost(express, 90000)).toBe(5000)
  })

  it('garde le retrait gratuit sous le seuil', () => {
    expect(shippingCost(retrait, 5000)).toBe(0)
  })

  it('facture la livraison si la remise fait repasser sous le seuil', () => {
    const t = computeTotals({ subtotal: 26000, promo: bienvenue, method: standard })
    expect(t.discount).toBe(2600)
    expect(t.shipping).toBe(2000)
  })
})

describe('codes promotionnels', () => {
  it('refuse un code inconnu', () => {
    const r = validatePromo('PASDECODE', 50000)
    expect(r.ok).toBe(false)
    expect(r.error).toBe('inconnu')
  })

  it('accepte le code sans égard à la casse ni aux espaces', () => {
    expect(validatePromo('  bienvenue10 ', 10000).ok).toBe(true)
  })

  it('refuse un code expiré', () => {
    const r = validatePromo(expire.code, 50000, new Date('2026-01-01'))
    expect(r.error).toBe('expire')
  })

  it('refuse sous le montant minimum, et l’annonce', () => {
    const r = validatePromo('ROSERA5000', 29000)
    expect(r.error).toBe('minimum')
    // Intl sépare les milliers par une espace fine insécable, pas une espace ordinaire.
    expect(r.message).toMatch(/30\s?000/)
  })

  it('retire un pourcentage', () => {
    expect(discountFor(bienvenue, 32000)).toBe(3200)
  })

  it('retire un montant fixe dès le minimum atteint', () => {
    expect(discountFor(rosera5000, 30000)).toBe(5000)
    expect(discountFor(rosera5000, 29000)).toBe(0)
  })

  it('ne rend jamais un total négatif', () => {
    expect(discountFor(rosera5000, 31000)).toBe(5000)
    const t = computeTotals({ subtotal: 30000, promo: rosera5000, method: retrait })
    expect(t.total).toBe(25000)
  })
})

describe('arrondis en francs CFA', () => {
  it('arrondit à l’unité', () => {
    expect(roundMoney(1200.4)).toBe(1200)
    expect(roundMoney(1200.6)).toBe(1201)
  })

  it('ne laisse pas de décimale dans une remise en pourcentage', () => {
    expect(Number.isInteger(discountFor(bienvenue, 12345))).toBe(true)
    expect(discountFor(bienvenue, 12345)).toBe(1235)
  })
})

describe('fidélité', () => {
  it('accorde un point par tranche de 100 FCFA', () => {
    expect(loyaltyPoints(32000)).toBe(320)
    expect(loyaltyPoints(32099)).toBe(320)
    expect(loyaltyPoints(0)).toBe(0)
  })
})

describe('récapitulatif complet', () => {
  it('enchaîne remise, emballage et livraison', () => {
    const t = computeTotals({ subtotal: 20000, promo: bienvenue, method: standard, giftWrap: true })
    expect(t).toMatchObject({ subtotal: 20000, discount: 2000, giftWrap: 0, shipping: 2000, total: 20000 })
    expect(t.remainingForFreeShipping).toBe(7000)
  })
})

describe('délais de livraison', () => {
  it('saute le week-end', () => {
    // vendredi 11 décembre 2026 + 1 jour ouvré = lundi 14
    const lundi = addBusinessDays(new Date('2026-12-11T10:00:00'), 1)
    expect(lundi.getDay()).toBe(1)
    expect(lundi.getDate()).toBe(14)
  })

  it('met en forme une fenêtre de deux jours', () => {
    const texte = formatDeliveryWindow([new Date('2026-12-16T10:00:00'), new Date('2026-12-17T10:00:00')])
    expect(texte).toMatch(/–/)
    expect(texte).toMatch(/déc/)
  })
})
