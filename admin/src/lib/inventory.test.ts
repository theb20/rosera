import { describe, expect, it } from 'vitest'
import { isLowStock, parseLowStockThreshold } from './inventory'

describe('seuil de stock bas', () => {
  it('ne confond pas une rupture ou un stock inconnu avec un stock bas', () => {
    expect(isLowStock(0, 5)).toBe(false)
    expect(isLowStock(undefined, 5)).toBe(false)
    expect(isLowStock(5, 5)).toBe(true)
    expect(isLowStock(6, 5)).toBe(false)
  })

  it('accepte uniquement un entier positif ou nul raisonnable', () => {
    expect(parseLowStockThreshold('0')).toBe(0)
    expect(parseLowStockThreshold('12')).toBe(12)
    expect(parseLowStockThreshold('-1')).toBeNull()
    expect(parseLowStockThreshold('1.5')).toBeNull()
    expect(parseLowStockThreshold('1000001')).toBeNull()
  })
})
