import type { ReactNode } from 'react'
import type { OrderStatus } from '../domain/lib/orders'

/**
 * Pastille d’état.
 *
 * Jamais la couleur seule : chaque pastille porte son mot. « Livrée » et
 * « Annulée » ne doivent pas se distinguer par un vert et un rouge — c’est
 * exactement la paire que ne sépare pas une personne daltonienne, et la
 * plus lourde de conséquences.
 */
const TONS: Record<OrderStatus, string> = {
  'en-attente': 'bg-[#fef7e0] text-[#8a6116]',
  confirmee: 'bg-[#e8f0fe] text-[#174ea6]',
  expediee: 'bg-[#e6f4ea] text-[#137333]',
  livree: 'bg-[#ceead6] text-[#0d652d]',
  annulee: 'bg-[#fce8e6] text-[#c5221f]',
}

export function StatusBadge({ status, label }: { status: OrderStatus; label: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[12px] font-medium ${TONS[status]}`}>
      {label}
    </span>
  )
}

export function Chip({ children, tone = 'gris' }: { children: ReactNode; tone?: 'gris' | 'noir' | 'alerte' }) {
  const tons = {
    gris: 'bg-fond text-ardoise',
    noir: 'bg-noir text-white',
    alerte: 'bg-[#fce8e6] text-[#c5221f]',
  }
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[12px] font-medium ${tons[tone]}`}>
      {children}
    </span>
  )
}
