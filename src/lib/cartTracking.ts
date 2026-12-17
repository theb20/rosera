import { apiRequest } from './api'

const CART_ID_KEY = 'rosera-cart-id'
let memoryCartID = ''

export function cartTrackingId(): string {
  if (memoryCartID) return memoryCartID
  try {
    const stored = localStorage.getItem(CART_ID_KEY)
    if (stored) {
      memoryCartID = stored
      return stored
    }
    memoryCartID = crypto.randomUUID()
    localStorage.setItem(CART_ID_KEY, memoryCartID)
    return memoryCartID
  } catch {
    memoryCartID = crypto.randomUUID()
    return memoryCartID
  }
}

export async function syncCartSnapshot(items: Array<{
  productId: string
  variantId?: string
  shade?: string
  qty: number
}>): Promise<void> {
  await apiRequest<void>(`/v1/catalog/carts/${encodeURIComponent(cartTrackingId())}`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}
