import { describe, expect, it } from 'vitest'
import jsQR from 'jsqr'
import { qrMatrix, qrPath } from './qr'

/**
 * Rasterise une matrice en pixels, avec sa marge, pour la relire.
 *
 * Un QR qu’on n’a pas décodé n’est qu’un motif : ces tests le font relire par
 * une bibliothèque indépendante de celle qui l’a écrit, ce qui est la seule
 * façon de savoir qu’il se scanne vraiment.
 */
function rasterize(matrix: boolean[][], scale = 4, quiet = 4) {
  const size = (matrix.length + quiet * 2) * scale
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix.length; col += 1) {
      if (!matrix[row][col]) continue
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const px = ((row + quiet) * scale + y) * size + (col + quiet) * scale + x
          data[px * 4] = 0
          data[px * 4 + 1] = 0
          data[px * 4 + 2] = 0
        }
      }
    }
  }
  return { data, size }
}

function decode(value: string): string | null {
  const { data, size } = rasterize(qrMatrix(value))
  return jsQR(data, size, size)?.data ?? null
}

describe('qrMatrix', () => {
  it('produit un code qui se relit', () => {
    const url = 'https://rosera.ci/compte'
    expect(decode(url)).toBe(url)
  })

  it('encode aussi une adresse longue, avec paramètres et accents', () => {
    const url = 'https://rosera.ci/compte?onglet=commandes&ref=carte-fid%C3%A9lit%C3%A9'
    expect(decode(url)).toBe(url)
  })

  it('reste carré et d’une taille admise par la norme', () => {
    const matrix = qrMatrix('https://rosera.ci/compte')
    expect(matrix.length).toBe(matrix[0].length)
    // Les versions 1 à 40 mesurent 21, 25, 29… modules de côté.
    expect((matrix.length - 21) % 4).toBe(0)
  })

  it('grandit avec la quantité de données', () => {
    const court = qrMatrix('https://rosera.ci/compte').length
    const long = qrMatrix('https://rosera.ci/compte?'.padEnd(400, 'x')).length
    expect(long).toBeGreaterThan(court)
  })
})

describe('qrPath', () => {
  it('trace un carré par module sombre, et rien de plus', () => {
    const matrix = qrMatrix('https://rosera.ci/compte')
    const sombres = matrix.flat().filter(Boolean).length
    expect(qrPath(matrix).match(/M/g)?.length).toBe(sombres)
  })

  it('ne rend rien pour une matrice vide', () => {
    expect(qrPath([[false, false], [false, false]])).toBe('')
  })
})
