export const DEFAULT_LOW_STOCK_THRESHOLD = 5

export function isLowStock(stock: number | undefined, threshold: number) {
  return stock !== undefined && stock > 0 && stock <= threshold
}

export function parseLowStockThreshold(value: string) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 1_000_000 ? parsed : null
}
