import { formatPrice } from '../domain/config'
import type { AdminCustomer, CustomerSegment, CustomerSpending } from './api'

const DAY_MS = 24 * 60 * 60 * 1000
const NEW_CUSTOMER_DAYS = 30
const INACTIVE_DAYS = 90

type SegmentableCustomer = Pick<
  AdminCustomer,
  'createdAt' | 'status' | 'tags' | 'nonCancelledOrders' | 'lastNonCancelledOrderAt'
>

export const CUSTOMER_SEGMENT_LABELS: Record<CustomerSegment, string> = {
  nouveau: 'Nouveau',
  recurrent: 'Récurrent',
  vip: 'VIP',
  inactif: 'Inactif',
}

export function formatCustomerMoney(amount: number, currency: string): string {
  if (currency === 'XOF' || currency === 'EUR') return formatPrice(amount, currency)
  return `${new Intl.NumberFormat('fr-FR').format(amount)} ${currency} (devise non configurée)`
}

export function formatCustomerSpending(spending: CustomerSpending[], average = false): string {
  return spending
    .map(({ currency, spent, paidOrders }) =>
      formatCustomerMoney(average && paidOrders ? Math.round(spent / paidOrders) : spent, currency),
    )
    .join(' · ') || '—'
}

export function customerSegments(customer: SegmentableCustomer, now: Date = new Date()): CustomerSegment[] {
  const segments: CustomerSegment[] = []
  if (customer.status === 'anonymise') return segments
  const lastOrder = customer.lastNonCancelledOrderAt ? Date.parse(customer.lastNonCancelledOrderAt) : NaN
  const createdAt = Date.parse(customer.createdAt)
  const inactiveBefore = now.getTime() - INACTIVE_DAYS * DAY_MS

  if (
    customer.nonCancelledOrders === 1 &&
    Number.isFinite(lastOrder) &&
    lastOrder >= now.getTime() - NEW_CUSTOMER_DAYS * DAY_MS
  ) {
    segments.push('nouveau')
  }
  if (customer.nonCancelledOrders >= 2) segments.push('recurrent')
  if (customer.tags.some((tag) => tag.trim().toLocaleLowerCase('fr-FR') === 'vip')) segments.push('vip')
  if (
    Number.isFinite(createdAt) &&
    createdAt <= inactiveBefore &&
    (!Number.isFinite(lastOrder) || lastOrder <= inactiveBefore)
  ) {
    segments.push('inactif')
  }
  return segments
}
