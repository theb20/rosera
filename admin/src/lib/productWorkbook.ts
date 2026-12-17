import readXlsxFile from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'
import { CATEGORIES } from '../domain/data/products'
import { COLONNES, estVide, ligneVide } from './columns'

const normaliserEntete = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

const entetes = new Map<string, number>()
for (const [index, column] of COLONNES.entries()) {
  entetes.set(normaliserEntete(column.cle), index)
  entetes.set(normaliserEntete(column.titre), index)
}

for (const [alias, key] of [
  ['productid', 'id'],
  ['productname', 'name'],
  ['nomduproduit', 'name'],
  ['prixdevente', 'price'],
  ['prixachat', 'costEur'],
  ['prixachat(eur)', 'costEur'],
  ['stockdisponible', 'stock'],
  ['nuances', 'shades'],
  ['teintes', 'shades'],
  ['published', 'active'],
] as const) {
  const index = COLONNES.findIndex((column) => column.cle === key)
  if (index >= 0) entetes.set(normaliserEntete(alias), index)
}

function celluleEnTexte(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? 'oui' : 'non'
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return ''
}

/**
 * Maps an Excel/CSV worksheet by column headers, so users can reorder columns
 * or omit optional ones without shifting product data into the wrong fields.
 */
export function mapProductWorkbookRows(data: readonly (readonly unknown[])[]): string[][] {
  if (data.length < 2) throw new Error('Le classeur doit contenir une ligne d’en-têtes et au moins un produit.')

  const indexes = data[0].map((cell) => entetes.get(normaliserEntete(celluleEnTexte(cell).trim())))
  const knownHeaders = indexes.filter((index) => index !== undefined).length
  if (knownHeaders < 2) {
    throw new Error('En-têtes non reconnus. Utilisez le modèle ROSERA ou les noms de colonnes du catalogue.')
  }

  const rows = data.slice(1).map((sourceRow) => {
    const row = ligneVide()
    indexes.forEach((columnIndex, sourceIndex) => {
      if (columnIndex === undefined) return
      const value = celluleEnTexte(sourceRow[sourceIndex])
      if (COLONNES[columnIndex]?.type === 'booleen') {
        const booleanValue = value.trim().toLowerCase()
        row[columnIndex] = ['true', '1', 'yes', 'oui', 'vrai', 'published', 'online'].includes(booleanValue)
          ? 'oui'
          : ['false', '0', 'no', 'non', 'faux', 'draft', 'offline'].includes(booleanValue)
            ? 'non'
            : value
      } else {
        row[columnIndex] = value
      }
    })
    return row
  }).filter((row) => !estVide(row))

  if (rows.length === 0) throw new Error('Aucun produit trouvé sous la ligne d’en-têtes.')
  if (rows.length > 500) throw new Error('Le fichier contient plus de 500 produits; importez-le en plusieurs lots.')
  return rows
}

export async function readProductWorkbook(file: File): Promise<string[][]> {
  if (file.size > 20 * 1024 * 1024) throw new Error('Le fichier Excel dépasse la limite de 20 Mo.')
  const sheets = await readXlsxFile(file)
  const sheet = sheets.find((item) => ['produits', 'products'].includes(normaliserEntete(item.sheet))) ?? sheets[0]
  if (!sheet) throw new Error('Aucune feuille lisible dans ce classeur Excel.')
  return mapProductWorkbookRows(sheet.data)
}

function colonneExcel(index: number): string {
  let value = index + 1
  let letters = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    letters = String.fromCharCode(65 + remainder) + letters
    value = Math.floor((value - 1) / 26)
  }
  return letters
}

function exportCell(value: string, index: number): string | number | boolean | null {
  if (!value) return null
  const column = COLONNES[index]
  if (!column) return value
  if (column.type === 'nombre') {
    const parsed = Number(value.replace(/[\s\u202f\u00a0]/g, '').replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : value
  }
  if (column.type === 'booleen') return value.trim().toLowerCase() === 'oui' || value.trim() === ''
  return value
}

const formulaCell = (value: string) => ({ type: 'Formula' as const, value })
const titleCell = (value: string) => ({
  value,
  fontWeight: 'bold' as const,
  backgroundColor: '#4b1231',
  textColor: '#ffffff',
  wrap: true,
})

export async function createProductWorkbook(rows: string[][]): Promise<Blob> {
  const filled = rows.filter((row) => !estVide(row))
  const dataRows = filled.map((row) => COLONNES.map((_, index) => exportCell(row[index] ?? '', index)))
  const headers = COLONNES.map((column) => titleCell(column.titre))
  const productsData = [headers, ...dataRows]
  const firstDataRow = 2
  // Keep the summary formulas valid for up to the API's 500-product batch
  // limit, including rows the user adds after opening the workbook in Excel.
  const lastDataRow = Math.max(firstDataRow, 500 + 1)
  const range = (key: string) => {
    const index = COLONNES.findIndex((column) => column.cle === key)
    if (index < 0) throw new Error(`Colonne Excel introuvable : ${key}`)
    const letter = colonneExcel(index)
    return `'Produits'!$${letter}$${firstDataRow}:$${letter}$${lastDataRow}`
  }
  const summaryData = [
    [titleCell('Synthèse du catalogue')],
    [titleCell('Indicateur'), titleCell('Résultat')],
    ['Produits', formulaCell(`=COUNTA(${range('id')})`)],
    ['Produits en ligne', formulaCell(`=COUNTIF(${range('active')},TRUE)`)],
    ['Brouillons / archivés', formulaCell(`=COUNTIF(${range('active')},FALSE)`)],
    ['Prix moyen (XOF)', formulaCell(`=IFERROR(AVERAGE(${range('price')}),0)`)],
    ['Prix minimum (XOF)', formulaCell(`=IFERROR(MIN(${range('price')}),0)`)],
    ['Prix maximum (XOF)', formulaCell(`=IFERROR(MAX(${range('price')}),0)`)],
    ['Valeur théorique du stock (XOF)', formulaCell(`=SUMPRODUCT(${range('price')},${range('stock')})`)],
    [],
    [titleCell('Répartition par rayon'), titleCell('Produits')],
    ...CATEGORIES.map((category) => [
      category.label,
      formulaCell(`=COUNTIF(${range('category')},\"${category.id}\")`),
    ]),
  ]

  const references = [
    [titleCell('Rayon'), titleCell('Identifiant'), titleCell('Sous-rayon'), titleCell('Type')],
    ...CATEGORIES.flatMap((category) =>
      category.subcategories.flatMap((subcategory) =>
        subcategory.types.length
          ? subcategory.types.map((type) => [category.label, category.id, subcategory.id, type.id])
          : [[category.label, category.id, subcategory.id, '']],
      ),
    ),
  ]

  return writeXlsxFile(
    [
      {
        sheet: 'Produits',
        data: productsData,
        columns: COLONNES.map((column) => ({ width: Math.max(12, Math.round(column.largeur / 7)) })),
        stickyRowsCount: 1,
        stickyColumnsCount: 2,
        orientation: 'landscape',
        showGridLines: false,
      },
      {
        sheet: 'Synthèse',
        data: summaryData,
        columns: [{ width: 36 }, { width: 24 }],
        stickyRowsCount: 2,
        showGridLines: false,
      },
      {
        sheet: 'Référentiels',
        data: references,
        columns: [{ width: 22 }, { width: 20 }, { width: 30 }, { width: 30 }],
        stickyRowsCount: 1,
        showGridLines: false,
      },
    ],
    { fontFamily: 'Aptos', fontSize: 10 },
  ).toBlob()
}

export async function writeProductWorkbook(rows: string[][], filename: string): Promise<void> {
  const blob = await createProductWorkbook(rows)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
