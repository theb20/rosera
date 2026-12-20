import { describe, expect, it } from 'vitest'
import { dashboardRange, resolveDashboardRange } from './dashboard'

const now = new Date('2026-03-20T14:30:00.000Z')

describe('périodes du tableau de bord', () => {
  it('construit des fenêtres UTC comparables pour aujourd’hui, 7 jours et 30 jours', () => {
    expect(dashboardRange('today', undefined, undefined, now)).toMatchObject({
      from: '2026-03-20',
      to: '2026-03-21',
      previousFrom: '2026-03-19',
      previousTo: '2026-03-20',
    })
    expect(dashboardRange('7d', undefined, undefined, now)).toMatchObject({
      from: '2026-03-14',
      to: '2026-03-21',
      previousFrom: '2026-03-07',
      previousTo: '2026-03-14',
    })
    expect(dashboardRange('30d', undefined, undefined, now)).toMatchObject({
      from: '2026-02-19',
      to: '2026-03-21',
      previousFrom: '2026-01-20',
      previousTo: '2026-02-19',
    })
  })

  it('compare le mois à la même durée du mois précédent', () => {
    expect(dashboardRange('month', undefined, undefined, now)).toMatchObject({
      from: '2026-03-01',
      to: '2026-03-21',
      previousFrom: '2026-02-01',
      previousTo: '2026-02-21',
    })
  })

  it('calcule la période personnalisée inclusive et lit les dates de l’URL', () => {
    const range = dashboardRange('custom', '2026-02-20', '2026-02-22', now)
    expect(range).toMatchObject({
      from: '2026-02-20',
      to: '2026-02-23',
      previousFrom: '2026-02-17',
      previousTo: '2026-02-20',
    })
    expect(resolveDashboardRange(
      new URLSearchParams('periode=custom&from=2026-02-20&to=2026-02-22'),
      now,
    )).toMatchObject({ period: 'custom', range, warning: '' })
  })

  it('signale une URL invalide et utilise explicitement la période de sept jours', () => {
    const resolved = resolveDashboardRange(
      new URLSearchParams('periode=custom&from=2026-02-23&to=2026-02-20'),
      now,
    )
    expect(resolved.period).toBe('7d')
    expect(resolved.warning).toContain('dates valides')
  })

  it('refuse les dates personnalisées invalides ou supérieures à un an', () => {
    expect(() => dashboardRange('custom', '2026-02-23', '2026-02-20', now)).toThrow(RangeError)
    expect(() => dashboardRange('custom', '2025-01-01', '2026-01-02', now)).toThrow(RangeError)
  })
})
