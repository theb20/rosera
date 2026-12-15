import { useMemo } from 'react'
import { qrMatrix, qrPath } from '../../lib/qr'

/**
 * QR code dessiné en SVG.
 *
 * Il porte un `role="img"` et un intitulé : un lecteur d’écran annonce où le
 * code mène, puisqu’il ne peut pas le scanner. L’adresse est aussi écrite en
 * clair sous le code, car un QR seul laisse sans recours qui n’a pas de
 * téléphone sous la main.
 *
 * La marge blanche de quatre modules n’est pas décorative : sans elle, un
 * lecteur ne distingue pas le code de ce qui l’entoure et beaucoup de
 * téléphones refusent de le lire.
 */
export default function QrCode({
  value,
  label,
  className = '',
  color = 'currentColor',
}: {
  /** Ce que le code encode : ici une adresse complète. */
  value: string
  /** Ce qu’un lecteur d’écran doit entendre à sa place. */
  label: string
  className?: string
  color?: string
}) {
  // Le calcul refait toute la matrice : inutile de le reprendre à chaque
  // rendu de la carte, qui se redessine à chaque retournement.
  const { path, size } = useMemo(() => {
    const matrix = qrMatrix(value)
    return { path: qrPath(matrix), size: matrix.length }
  }, [value])

  const quiet = 4

  return (
    <svg
      viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect x={-quiet} y={-quiet} width={size + quiet * 2} height={size + quiet * 2} fill="#ffffff" />
      <path d={path} fill={color} />
    </svg>
  )
}
