import { describe, expect, it } from 'vitest'
import readXlsxFile from 'read-excel-file/node'
import { COLONNES, enCellules, enObjet, enProduit } from './columns'
import { createProductWorkbook, mapProductWorkbookRows } from './productWorkbook'

describe('import du classeur produits', () => {
  it('maps reordered Excel headers to product fields', () => {
    const rows = mapProductWorkbookRows([
      ['Marque', 'Nom', 'Identifiant', 'Prix', 'Rayon', 'En ligne'],
      ['ROSERA', 'Huile douce', 'huile-douce', 12500, 'corps', false],
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0][COLONNES.findIndex((column) => column.cle === 'id')]).toBe('huile-douce')
    expect(rows[0][COLONNES.findIndex((column) => column.cle === 'name')]).toBe('Huile douce')
    expect(rows[0][COLONNES.findIndex((column) => column.cle === 'price')]).toBe('12500')
    expect(rows[0][COLONNES.findIndex((column) => column.cle === 'active')]).toBe('non')
  })

  it('preserves legacy nuanciers and their workbook headers', () => {
    const [row] = mapProductWorkbookRows([
      ['Identifiant', 'Nom', 'Nuances'],
      ['rouge-velours', 'Rouge velours', '#b5626b ; #8e2c3a'],
    ])
    const product = enProduit(enObjet(row))
    const shadesColumn = COLONNES.findIndex((column) => column.cle === 'shades')

    expect(product.id).toBe('rouge-velours')
    expect(product.shades).toEqual(['#b5626b', '#8e2c3a'])
    expect(enCellules(product)[shadesColumn]).toBe('#b5626b ; #8e2c3a')
    expect(COLONNES[shadesColumn]?.titre).toBe('Ancien nuancier')
    expect(COLONNES[shadesColumn]?.controle?.('#fff', {})).toContain('code HEX attendu')
  })

  it('links each shade product to a parent product in bulk imports', () => {
    const [row] = mapProductWorkbookRows([
      ['Identifiant', 'Nom', 'Fiche produit parente', 'Nom de la teinte', 'Couleur de la teinte'],
      ['cream-corail', 'Cream Blush - Corail', 'cream-blush', 'Corail', '#d97565'],
    ])
    const product = enProduit(enObjet(row))
    const cells = enCellules(product)

    expect(product.parentProductId).toBe('cream-blush')
    expect(product.shadeLabel).toBe('Corail')
    expect(product.shadeColor).toBe('#d97565')
    expect(cells[COLONNES.findIndex((column) => column.cle === 'parentProductId')]).toBe('cream-blush')
    expect(cells[COLONNES.findIndex((column) => column.cle === 'shadeLabel')]).toBe('Corail')
    expect(cells[COLONNES.findIndex((column) => column.cle === 'shadeColor')]).toBe('#d97565')
  })

  it('uses the product name and description when SEO columns are blank', () => {
    const [row] = mapProductWorkbookRows([
      ['Identifiant', 'Nom', 'Description', 'Titre SEO', 'Description SEO'],
      ['serum-test', 'Sérum test', 'Description de base du sérum.', '', ''],
    ])

    const product = enProduit(enObjet(row))

    expect(product.seoTitle).toBe('Sérum test')
    expect(product.seoDescription).toBe('Description de base du sérum.')
  })

  it('leaves a zero sale price blank when filling the bulk sheet', () => {
    const name = 'Sérum visage concentré aux actifs naturels et ingrédients sélectionnés'
    const description = Array.from({ length: 12 }, () => 'Description de base').join(' ')
    const [row] = mapProductWorkbookRows([
      ['Identifiant', 'Nom', 'Description', 'Prix'],
      ['serum-test', name, description, 0],
    ])
    const product = enProduit(enObjet(row))
    const cells = enCellules({ ...product, seoTitle: '', seoDescription: '' })
    const value = (key: string) => cells[COLONNES.findIndex((column) => column.cle === key)]
    const line = enObjet(cells)

    expect(value('price')).toBe('')
    expect(value('seoTitle')).toBe(name)
    expect(value('seoDescription')).toBe(description)
    expect(COLONNES.find((column) => column.cle === 'seoTitle')?.controle?.(line.seoTitle, line)).toBeNull()
    expect(COLONNES.find((column) => column.cle === 'seoDescription')?.controle?.(line.seoDescription, line)).toBeNull()
  })

  it('rejects files that do not contain ROSERA product headers', () => {
    expect(() => mapProductWorkbookRows([
      ['Colonnes', 'sans rapport'],
      ['A', 'B'],
    ])).toThrow('En-têtes non reconnus')
  })

  it('creates a readable multi-sheet workbook with the product and summary sheets', async () => {
    const values: Record<string, string> = {
      id: 'huile-douce',
      name: 'Huile douce',
      brand: 'ROSERA',
      category: 'corps',
      subcategory: 'soin-du-corps',
      type: 'huile-corps',
      price: '12500',
      active: 'oui',
      stock: '3',
    }
    const blob = await createProductWorkbook([COLONNES.map((column) => values[column.cle] ?? '')])
    const sheets = await readXlsxFile(Buffer.from(await blob.arrayBuffer()))

    expect(sheets.map((sheet) => sheet.sheet)).toEqual(['Produits', 'Synthèse', 'Référentiels'])
    expect(sheets[0].data[1][1]).toBe('Huile douce')
  })
})
