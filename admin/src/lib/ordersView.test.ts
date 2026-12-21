import { describe, expect, it } from 'vitest'
import type { Order } from '../domain/lib/orders'
import { filterOrders } from './ordersView'

const order = (overrides: Partial<Order>): Order => ({
  id: 'id-1',
  number: 'RO-1',
  placedAt: '2026-12-10T12:00:00.000Z',
  status: 'en-attente',
  statusHistory: [],
  pricingStatus: 'awaiting_confirmation',
  paymentStatus: 'not_configured',
  contact: { firstName: 'Awa', lastName: 'Kone', email: 'awa@example.test', phone: '+2250700000000' },
  shippingAddress: { address: 'Rue 1', city: 'Abidjan', landmark: '', notes: '' },
  shippingMethod: null,
  paymentMethod: null,
  items: [],
  samples: [],
  gift: { wrap: false, message: '', hidePrices: false },
  promo: null,
  totals: { subtotal: 1000, discount: 0, giftWrap: 0, shipping: 0, fee: 0, total: 1000, vat: 0, points: 0 },
  deliveryWindow: null,
  currency: 'XOF',
  ...overrides,
})

describe('filtrage de la liste des commandes', () => {
  it('combine statut, ville et période inclusive', () => {
    const orders = [
      order({ number: 'RO-1' }),
      order({ id: 'id-2', number: 'RO-2', placedAt: '2026-12-12T10:00:00.000Z', status: 'confirmee' }),
      order({
        id: 'id-3',
        number: 'RO-3',
        placedAt: '2026-12-11T10:00:00.000Z',
        shippingAddress: { address: 'Rue 2', city: 'Bouaké', landmark: '', notes: '' },
      }),
    ]

    expect(filterOrders(orders, {
      status: 'en-attente',
      city: 'Abidjan',
      from: '2026-12-10',
      to: '2026-12-11',
      query: '',
    }).map((item) => item.number)).toEqual(['RO-1'])
  })

  it('inclut la ville dans la recherche textuelle', () => {
    expect(filterOrders([order({})], {
      status: 'tout',
      city: '',
      from: '',
      to: '',
      query: 'abidjan',
    })).toHaveLength(1)
  })
})
