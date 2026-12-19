import { describe, expect, it } from 'vitest'
import { erreursVariantes } from './productVariantValidation'

describe('validation des contenances produit', () => {
  it('accepts distinct variants with valid prices and stocks', () => {
    expect(erreursVariantes([
      { id: 'v1', label: '50ml', price: '95559', oldPrice: '', stock: '2' },
      { id: 'v2', label: '100ml', price: '131018', oldPrice: '', stock: '2' },
    ])).toEqual([])
  })

  it('accepts pasted integer amounts with thousands-separator spaces', () => {
    expect(erreursVariantes([
      { id: 'v1', label: '50 ml', price: '95 559', oldPrice: '', stock: '2' },
    ])).toEqual([])
  })

  it('identifies the exact row and fields that need correction', () => {
    expect(erreursVariantes([
      { id: 'v1', label: '50 ml', price: '95559', oldPrice: '', stock: '2' },
      { id: 'v1', label: '', price: '131018,5', oldPrice: '', stock: '-1' },
    ])).toEqual([
      'Contenance 2 : identifiant déjà utilisé.',
      'Contenance 2 : nom visible obligatoire.',
      'Contenance 2 : prix invalide, saisissez un montant entier en FCFA.',
      'Contenance 2 : stock invalide, saisissez un entier positif ou nul.',
    ])
  })
})
