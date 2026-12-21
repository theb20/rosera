import { describe, expect, it } from 'vitest'
import { cardNumber, summarize, tierFor, nextTier } from './loyalty'
import { TIERS } from '../data/loyalty'
import type { Order, OrderStatus } from './orders'

/** Une commande réduite à ce dont le programme a besoin. */
function commande(points: number, total = points * 100, status: OrderStatus = 'confirmee', placedAt = '2026-01-10T10:00:00.000Z'): Order {
  return {
    id: `id-${points}`,
    number: `RO-${points}`,
    placedAt,
    status,
    statusHistory: [],
    pricingStatus: 'confirmed',
    paymentStatus: 'paid',
    contact: { firstName: 'Awa', lastName: 'Koné', email: 'awa@exemple.ci', phone: '0700112233' },
    shippingAddress: null,
    shippingMethod: null,
    paymentMethod: null,
    items: [],
    samples: [],
    gift: { wrap: false, message: '', hidePrices: false },
    promo: null,
    totals: { subtotal: total, discount: 0, giftWrap: 0, shipping: 0, fee: 0, total, vat: 0, points },
    deliveryWindow: null,
    currency: 'XOF',
  }
}

describe('tierFor', () => {
  it('place chaque cumul dans son palier', () => {
    expect(tierFor(0).name).toBe('Rosée')
    expect(tierFor(499).name).toBe('Rosée')
    expect(tierFor(500).name).toBe('Pivoine')
    expect(tierFor(1499).name).toBe('Pivoine')
    expect(tierFor(1500).name).toBe('Rosera Or')
    expect(tierFor(99999).name).toBe('Rosera Or')
  })

  it('ne renvoie jamais rien, même pour un cumul négatif', () => {
    expect(tierFor(-10)).toBe(TIERS[0])
  })
})

describe('nextTier', () => {
  it('rend le palier suivant, et rien au sommet', () => {
    expect(nextTier(0)?.name).toBe('Pivoine')
    expect(nextTier(600)?.name).toBe('Rosera Or')
    expect(nextTier(1500)).toBeNull()
  })
})

describe('summarize', () => {
  it('annonce un compte vierge sans commande', () => {
    const state = summarize([])
    expect(state.pristine).toBe(true)
    expect(state.points).toBe(0)
    expect(state.since).toBeNull()
    expect(state.tier.name).toBe('Rosée')
  })

  it('additionne les points et les montants', () => {
    const state = summarize([commande(300), commande(450)])
    expect(state.points).toBe(750)
    expect(state.spent).toBe(75000)
    expect(state.orders).toBe(2)
    expect(state.tier.name).toBe('Pivoine')
    expect(state.pristine).toBe(false)
  })

  it('écarte les commandes annulées', () => {
    const state = summarize([commande(300), commande(900, 90000, 'annulee')])
    expect(state.points).toBe(300)
    expect(state.orders).toBe(1)
    expect(state.tier.name).toBe('Rosée')
  })

  it('retient la date de la première commande, quel que soit l’ordre de la liste', () => {
    const state = summarize([
      commande(100, 10000, 'confirmee', '2026-05-02T09:00:00.000Z'),
      commande(200, 20000, 'confirmee', '2026-02-11T09:00:00.000Z'),
    ])
    expect(state.since).toBe('2026-02-11T09:00:00.000Z')
  })

  it('mesure l’avancement à l’intérieur du palier courant, pas depuis zéro', () => {
    // 750 points : à mi-chemin entre Pivoine (500) et Rosera Or (1500).
    const state = summarize([commande(750)])
    expect(state.remaining).toBe(750)
    expect(state.progress).toBeCloseTo(0.25, 5)
  })

  it('affiche une progression pleine au sommet du programme', () => {
    const state = summarize([commande(2000)])
    expect(state.next).toBeNull()
    expect(state.remaining).toBe(0)
    expect(state.progress).toBe(1)
  })
})

describe('cardNumber', () => {
  it('rend le même numéro pour la même adresse', () => {
    expect(cardNumber('awa@exemple.ci')).toBe(cardNumber('  AWA@Exemple.CI  '))
  })

  it('distingue deux adresses', () => {
    expect(cardNumber('awa@exemple.ci')).not.toBe(cardNumber('ama@exemple.ci'))
  })

  it('garde un format lisible, et reste neutre sans adresse', () => {
    expect(cardNumber('awa@exemple.ci')).toMatch(/^RO \d{4} \d{4} \d{2}$/)
    expect(cardNumber('')).not.toMatch(/\d/)
  })
})
