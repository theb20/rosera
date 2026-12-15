import qrcode from 'qrcode-generator'

/**
 * Génération d’un QR code, réduite à ce dont l’affichage a besoin.
 *
 * La bibliothèque rend du HTML tout fait — tables, images, chemins — qu’on
 * ne peut ni styler ni rendre accessible correctement. On ne lui prend donc
 * que la matrice de modules, et le dessin se fait en SVG dans le composant.
 *
 * Niveau de correction M : 15 % du code reste lisible une fois abîmé. C’est
 * le compromis d’usage pour un code affiché à l’écran, qui sera photographié
 * de travers et parfois avec des reflets.
 */
export type QrMatrix = boolean[][]

export function qrMatrix(value: string, correction: 'L' | 'M' | 'Q' | 'H' = 'M'): QrMatrix {
  // Version 0 : la bibliothèque choisit elle-même la plus petite version qui
  // contienne la donnée. La fixer ferait échouer une URL un peu plus longue.
  const qr = qrcode(0, correction)
  qr.addData(value)
  qr.make()
  const size = qr.getModuleCount()
  const matrix: QrMatrix = []
  for (let row = 0; row < size; row += 1) {
    const line: boolean[] = []
    for (let col = 0; col < size; col += 1) line.push(qr.isDark(row, col))
    matrix.push(line)
  }
  return matrix
}

/**
 * Chemin SVG d’une matrice : un seul `<path>` pour tous les modules sombres.
 *
 * Un rectangle par module ferait des milliers de nœuds ; un chemin unique en
 * fait un. La différence se voit au rendu, surtout pendant la rotation de la
 * carte, où chaque nœud est recomposé.
 */
export function qrPath(matrix: QrMatrix): string {
  const parts: string[] = []
  for (let row = 0; row < matrix.length; row += 1) {
    for (let col = 0; col < matrix[row].length; col += 1) {
      if (matrix[row][col]) parts.push(`M${col} ${row}h1v1h-1z`)
    }
  }
  return parts.join('')
}
