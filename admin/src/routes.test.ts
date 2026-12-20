import { describe, expect, it } from 'vitest'
import { GROUPES, ROUTES_ADMIN, routeFor } from './routes'

describe('navigation admin', () => {
  it('regroupe chaque module dans au plus sept sections', () => {
    const groupedPaths = GROUPES.flatMap((group) => group.items.map((route) => route.path))
    expect(GROUPES).toHaveLength(7)
    expect(new Set(groupedPaths)).toEqual(new Set(ROUTES_ADMIN.map((route) => route.path)))
    expect(new Set(ROUTES_ADMIN.map((route) => route.path)).size).toBe(ROUTES_ADMIN.length)
  })

  it('retrouve la route parente pour les pages de détail et le tableau de bord', () => {
    expect(routeFor('/')).toMatchObject({ path: '', label: 'Tableau de bord' })
    expect(routeFor('/commandes/RO-2025-001')).toMatchObject({ path: 'commandes' })
    expect(routeFor('/produits/mascara-volume/modifier')).toMatchObject({ path: 'produits' })
    expect(routeFor('/inconnu')).toBeUndefined()
  })
})
