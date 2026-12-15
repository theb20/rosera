import type { ReactNode } from 'react'
import { TH, TR } from './tokens'

/**
 * Tableau de console.
 *
 * `<caption>` en `sr-only` : un lecteur d’écran annonce de quoi parle le
 * tableau avant d’en parcourir quarante lignes. À l’écran, le titre de la
 * carte le dit déjà.
 */
export default function Table({
  caption,
  columns,
  children,
}: {
  caption: string
  columns: ReactNode[]
  children: ReactNode
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" className={TH}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function Row({ children }: { children: ReactNode }) {
  return <tr className={TR}>{children}</tr>
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr className="border-t border-filet-clair">
      <td colSpan={colSpan} className="px-6 py-12 text-center text-[13px] text-ardoise">
        {children}
      </td>
    </tr>
  )
}
