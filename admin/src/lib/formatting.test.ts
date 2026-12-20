import { describe, expect, it } from 'vitest'
import { formatFCFA, formatFrenchDate, formatFrenchDateTime } from './formatting'

describe('formatage du back-office', () => {
  it('formate les FCFA sans décimales et avec une espace insécable', () => {
    expect(formatFCFA(72300)).toBe('72\u00a0300\u00a0FCFA')
  })

  it('formate les dates en français', () => {
    expect(formatFrenchDate('2026-12-20T12:00:00Z')).toContain('décembre')
    expect(formatFrenchDateTime('2026-12-20T12:00:00Z')).toContain('déc.')
  })

  it('refuse les dates invalides et les montants fractionnaires', () => {
    expect(() => formatFrenchDate('not-a-date')).toThrow(RangeError)
    expect(() => formatFCFA(12.5)).toThrow(RangeError)
  })
})
