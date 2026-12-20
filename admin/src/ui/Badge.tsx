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
  'en-attente': 'bg-status-warning text-status-warning-text',
  confirmee: 'bg-status-info text-status-info-text',
  expediee: 'bg-status-success text-status-success-text',
  livree: 'bg-status-success text-status-success-text',
  annulee: 'bg-status-danger text-status-danger-text',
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
    gris: 'bg-surface-muted text-ardoise',
    noir: 'bg-accent text-accent-foreground',
    alerte: 'bg-status-danger text-status-danger-text',
  }
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[12px] font-medium ${tons[tone]}`}>
      {children}
    </span>
  )
}
