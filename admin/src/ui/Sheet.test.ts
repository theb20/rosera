import { describe, expect, it } from 'vitest'
import { parseClipboard, parseDelimited } from './Sheet'
import { COLONNES, optionsPour } from '../lib/columns'

describe('parsing tableur', () => {
  it('preserves delimiters and line breaks inside quoted cells', () => {
    expect(parseClipboard('Nom\tDescription\nProduit\t"Ligne 1\nLigne 2"\n')).toEqual([
      ['Nom', 'Description'],
      ['Produit', 'Ligne 1\nLigne 2'],
    ])
  })

  it('reads Excel CSV separators and keeps blank records between products', () => {
    expect(parseDelimited('Nom;Prix\nProduit A;1500\n\nProduit B;2500\n')).toEqual([
      ['Nom', 'Prix'],
      ['Produit A', '1500'],
      [''],
      ['Produit B', '2500'],
    ])
  })

  it('offers readable type labels while keeping their catalogue ids', () => {
    const type = COLONNES.find((column) => column.cle === 'type')
    expect(type).toBeDefined()
    expect(optionsPour(type!, { category: 'maquillage', subcategory: 'teint' })).toContainEqual({
      id: 'fond-de-teint',
      label: 'Fond de teint',
    })
    expect(optionsPour(type!, { category: 'maquillage', subcategory: '' })).toEqual([])
  })
})
