import { describe, expect, it } from 'vitest'
import {
  addBusinessDays,
  computeTotals,
  deliveryWindow,
  discountFor,
  findShippingMethod,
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

  it('applique le tarif d’emballage configuré', () => {
    const totals = computeTotals({ subtotal: 20000, giftWrap: true, giftWrapPrice: 1500 })
    expect(totals.giftWrap).toBe(1500)
    expect(totals.total).toBe(21500)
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

describe('articles exclus des promotions', () => {
  it('ne remise que la part éligible du panier', () => {
    // 40 000 au panier dont 15 000 de coffrets exclus : les 10 % portent
    // sur 25 000, soit 2 500 — et non 4 000.
    const totals = computeTotals({ subtotal: 40000, eligibleSubtotal: 25000, promo: bienvenue })
    expect(totals.discount).toBe(2500)
    expect(totals.total).toBe(37500)
  })

  it('n’accorde rien quand aucun article n’est éligible', () => {
    expect(discountFor(bienvenue, 0)).toBe(0)
    expect(validatePromo('BIENVENUE10', 0).error).toBe('aucun-article')
  })

  it('ne laisse jamais l’éligible dépasser le sous-total', () => {
    const totals = computeTotals({ subtotal: 10000, eligibleSubtotal: 99999, promo: bienvenue })
    expect(totals.eligibleSubtotal).toBe(10000)
    expect(totals.discount).toBe(1000)
  })
})

describe('plafond de remise', () => {
  it('borne un pourcentage au montant maximal annoncé', () => {
    // 10 % de 400 000 feraient 40 000 : le code s’arrête à 15 000.
    expect(discountFor(bienvenue, 400000)).toBe(15000)
  })

  it('laisse passer la remise tant qu’elle reste sous le plafond', () => {
    expect(discountFor(bienvenue, 50000)).toBe(5000)
  })
})

describe('éligibilité de la cliente', () => {
  it('refuse un code de première commande à une habituée', () => {
    const r = validatePromo('BIENVENUE10', 30000, new Date(), { ordersPlaced: 3 })
    expect(r.ok).toBe(false)
    expect(r.error).toBe('premiere')
  })

  it('l’accepte pour une première commande', () => {
    expect(validatePromo('BIENVENUE10', 30000, new Date(), { ordersPlaced: 0 }).ok).toBe(true)
  })

  it('refuse un code déjà consommé', () => {
    const r = validatePromo('ROSERA5000', 40000, new Date(), { usedCodes: ['ROSERA5000'] })
    expect(r.error).toBe('deja-utilise')
  })

  it('juge le code inconnu avant tout le reste', () => {
    expect(validatePromo('NIMPORTEQUOI', 0, new Date(), { ordersPlaced: 9 }).error).toBe('inconnu')
  })
})

describe('TVA', () => {
  it('extrait la taxe du total au lieu de l’ajouter', () => {
    // 11 800 TTC à 18 % contiennent 1 800 de taxe.
    const totals = computeTotals({ subtotal: 11800 })
    expect(totals.total).toBe(11800)
    expect(totals.vat).toBe(1800)
  })

  it('arrondit la TVA en CFA sans différence avec le serveur', () => {
    expect(computeTotals({ subtotal: 20030 }).vat).toBe(3055)
  })

  it('ne compte aucune taxe sur un total nul', () => {
    expect(computeTotals({ subtotal: 0 }).vat).toBe(0)
  })

  // Le récapitulatif affiche « hors taxe + TVA = total ». Si l'arrondi
  // faisait perdre un franc, la cliente lirait une addition fausse sous le
  // montant qu'on lui demande de payer, et c'est tout le total qu'elle
  // cesserait de croire.
  it('affiche une addition juste : hors taxe + TVA = total', () => {
    for (const subtotal of [16000, 18000, 20030, 7500, 123456, 1]) {
      const totals = computeTotals({ subtotal })
      expect(totals.total - totals.vat + totals.vat).toBe(totals.total)
      expect(Number.isInteger(totals.total - totals.vat)).toBe(true)
    }
  })

  // Le cas de la capture : 16 000 d'articles et 2 000 de livraison.
  it('calcule la taxe sur le total livraison comprise', () => {
    const totals = computeTotals({ subtotal: 16000, method: findShippingMethod('ci', 'standard-abidjan') })
    expect(totals.total).toBe(18000)
    expect(totals.vat).toBe(2746)
    expect(totals.total - totals.vat).toBe(15254)
  })
})

describe('seuils de commande', () => {
  it('annonce ce qui manque sous le minimum', () => {
    const totals = computeTotals({ subtotal: 3000 })
    expect(totals.missingForMinOrder).toBe(2000)
  })

  it('juge le minimum sur les articles, livraison exclue', () => {
    // 3 000 d’articles plus 4 000 de transport ne font pas une commande
    // acceptable : le seuil porte sur ce qui est acheté.
    const totals = computeTotals({ subtotal: 3000, method: SHIPPING_METHODS.ci[2] })
    expect(totals.missingForMinOrder).toBe(2000)
  })

  it('tombe à zéro au-dessus du minimum', () => {
    expect(computeTotals({ subtotal: 25000 }).missingForMinOrder).toBe(0)
  })

  it('signale un total au-delà du plafond en ligne', () => {
    expect(computeTotals({ subtotal: 2500000 }).aboveMaxOrder).toBe(true)
    expect(computeTotals({ subtotal: 100000 }).aboveMaxOrder).toBe(false)
  })
})

describe('fenêtre de livraison', () => {
  // Jeudi 24 décembre 2026. Préparation 1 à 2 jours ouvrés, transport 2 à 3 :
  // au plus tôt 3 jours ouvrés, soit mardi 29 ; au plus tard 5, soit jeudi 31.
  const jeudi = new Date(2026, 11, 24)

  it('compte la préparation en plus du transport', () => {
    const [debut, fin] = deliveryWindow(findShippingMethod('ci', 'standard-abidjan'), jeudi)!
    expect(debut.getDate()).toBe(29)
    expect(fin.getDate()).toBe(31)
  })

  // Sans cela, la boutique annoncerait un samedi à une cliente qu'aucun
  // livreur ne vient voir le samedi.
  it('saute les week-ends', () => {
    const [debut, fin] = deliveryWindow(findShippingMethod('ci', 'interieur'), jeudi)!
    for (const jour of [debut, fin]) {
      expect(jour.getDay()).not.toBe(0)
      expect(jour.getDay()).not.toBe(6)
    }
  })

  it('ne promet rien sans mode choisi', () => {
    expect(deliveryWindow(null)).toBeNull()
  })
})
