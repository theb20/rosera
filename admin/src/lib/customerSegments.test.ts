import { describe, expect, it } from 'vitest'
import type { AdminCustomer } from './api'
import { customerSegments } from './customerSegments'

const now = new Date('2026-03-20T12:00:00.000Z')

function customer(overrides: Partial<AdminCustomer> = {}): AdminCustomer {
  return {
    id: 'customer-1',
    email: 'client@example.test',
    firstName: 'Awa',
    lastName: 'Kone',
    phone: '',
    createdAt: '2026-03-10T12:00:00.000Z',
    status: 'actif',
    newsletter: false,
    sms: false,
    hasAccount: true,
    tags: [],
    orders: 1,
    spent: 12000,
    nonCancelledOrders: 1,
    lastNonCancelledOrderAt: '2026-03-12T12:00:00.000Z',
    spendingByCurrency: [{ currency: 'XOF', spent: 12000, paidOrders: 1 }],
    ...overrides,
  }
}

describe('segments clients', () => {
  it('classe les nouveaux clients selon leurs commandes non annulées', () => {
    expect(customerSegments(customer(), now)).toEqual(['nouveau'])
    expect(customerSegments(customer({ nonCancelledOrders: 2 }), now)).toEqual(['recurrent'])
  })

  it('utilise le tag explicite pour VIP et exclut les fiches anonymisées', () => {
    const old = customer({
      createdAt: '2025-08-01T12:00:00.000Z',
      nonCancelledOrders: 1,
      lastNonCancelledOrderAt: '2025-09-01T12:00:00.000Z',
      tags: ['vip'],
    })
    expect(customerSegments(old, now)).toEqual(['vip', 'inactif'])
    expect(customerSegments(customer({ ...old, status: 'anonymise' }), now)).toEqual([])
  })

  it('ne traite pas une commande annulée seule comme un nouveau client', () => {
    expect(customerSegments(customer({ nonCancelledOrders: 0 }), now)).toEqual([])
  })
})
