import { describe, expect, it } from 'vitest'
import { blocageCommande } from './checkoutGuards'
import { computeTotals } from './cartService'

const etat = (over: Partial<Parameters<typeof blocageCommande>[0]> = {}) => ({
  lignes: 2,
  articles: 3,
  hasOutOfStock: false,
  totals: computeTotals({ subtotal: 25000 }),
  ...over,
})

describe('blocage du passage en caisse', () => {
  it('laisse passer un panier conforme', () => {
    expect(blocageCommande(etat())).toBeNull()
  })

  it('arrête un panier vide', () => {
    expect(blocageCommande(etat({ lignes: 0, articles: 0 }))?.cle).toBe('vide')
  })

  it('arrête une rupture avant un montant', () => {
    // Panier en rupture ET sous le minimum : c’est la rupture qu’on nomme,
    // parce que c’est elle qu’il faut régler d’abord.
    const bloc = blocageCommande(etat({ hasOutOfStock: true, totals: computeTotals({ subtotal: 1000 }) }))
    expect(bloc?.cle).toBe('rupture')
  })

  it('arrête une commande sous le minimum, et dit combien il manque', () => {
    const bloc = blocageCommande(etat({ totals: computeTotals({ subtotal: 3000 }) }))
    expect(bloc?.cle).toBe('minimum')
    expect(bloc?.message).toContain('2')
  })

  it('arrête une commande au-dessus du plafond', () => {
    expect(blocageCommande(etat({ totals: computeTotals({ subtotal: 3000000 }) }))?.cle).toBe('plafond')
  })

  it('arrête un panier de trop d’articles', () => {
    expect(blocageCommande(etat({ articles: 80 }))?.cle).toBe('trop-articles')
  })

  it('ne retient pas le minimum quand une remise fait baisser le payable', () => {
    // Le seuil s’apprécie après remise : c’est ce que la cliente paie.
    const totals = computeTotals({ subtotal: 6000, eligibleSubtotal: 6000 })
    expect(blocageCommande(etat({ totals }))).toBeNull()
  })
})
