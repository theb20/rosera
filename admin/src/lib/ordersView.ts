import type { Order, OrderStatus } from '../domain/lib/orders'
import { matches } from './search'

export interface OrderListFilters {
  status: 'tout' | OrderStatus
  city: string
  from: string
  to: string
  query: string
}

export function filterOrders(orders: Order[], filters: OrderListFilters): Order[] {
  return orders.filter((order) => {
    const day = order.placedAt.slice(0, 10)
    const city = order.shippingAddress?.city ?? ''
    return (
      (filters.status === 'tout' || order.status === filters.status) &&
      (!filters.city || city === filters.city) &&
      (!filters.from || day >= filters.from) &&
      (!filters.to || day <= filters.to) &&
      matches(
        `${order.number} ${order.contact.firstName} ${order.contact.lastName} ${order.contact.email} ${city}`,
        filters.query,
      )
    )
  })
}
