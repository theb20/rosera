import { describe, expect, it } from 'vitest'
import { buildCSV } from './DataTable'

describe('export de DataTable', () => {
  it('produces a French spreadsheet CSV and neutralizes formula cells', () => {
    expect(buildCSV(['Nom', 'Note'], [['Maison; A', 'Awa "R."'], ['=2+2', 'ligne\n2']])).toBe(
      '\uFEFF"Nom";"Note"\r\n"Maison; A";"Awa ""R."""\r\n"\'=2+2";"ligne\n2"',
    )
  })
})
