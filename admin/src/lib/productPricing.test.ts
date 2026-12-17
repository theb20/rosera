import { describe, expect, it } from 'vitest'
import { COLONNES, ligneVide } from './columns'
import { REGLAGES_FINANCE, coutEnFrancs, prixConseille } from './finance'
import { completerPrix } from './productPricing'

const index = (key: string) => COLONNES.findIndex((column) => column.cle === key)

describe('automatic product sale price', () => {
  it('converts the euro cost, applies the category margin and rounds upward', () => {
    const row = ligneVide()
    row[index('category')] = 'parfum'
    row[index('costEur')] = '10,00'
    const settings = {
      ...REGLAGES_FINANCE,
      fraisApproche: 10,
      margeParDefaut: { ...REGLAGES_FINANCE.margeParDefaut, parfum: 50 },
      arrondi: 500,
    }

    const [priced] = completerPrix([row], settings)

    expect(priced[index('price')]).toBe(
      String(prixConseille(coutEnFrancs(1000, 10), 50, 500)),
    )
    expect(priced[index('price')]).toBe('14500')
  })

  it('preserves a manually entered sale price', () => {
    const row = ligneVide()
    row[index('category')] = 'parfum'
    row[index('costEur')] = '10'
    row[index('price')] = '12345'

    const [priced] = completerPrix([row], REGLAGES_FINANCE)

    expect(priced[index('price')]).toBe('12345')
  })

  it('waits for a valid category before applying a default margin', () => {
    const row = ligneVide()
    row[index('costEur')] = '10'

    const [withoutCategory] = completerPrix([row], REGLAGES_FINANCE)
    expect(withoutCategory[index('price')]).toBe('')

    row[index('category')] = 'parfum'
    const [withCategory] = completerPrix([row], REGLAGES_FINANCE)
    expect(Number(withCategory[index('price')])).toBeGreaterThan(0)
  })
})
