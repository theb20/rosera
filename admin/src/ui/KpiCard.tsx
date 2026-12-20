import type { ReactNode } from 'react'
import { CARD } from './tokens'

export interface KpiCardProps {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  className?: string
}

export default function KpiCard({ label, value, hint, icon, className = '' }: KpiCardProps) {
  return (
    <section className={`${CARD} min-w-0 p-5 ${className}`} aria-label={label}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-ardoise">{label}</p>
        {icon && <span className="text-accent" aria-hidden="true">{icon}</span>}
      </div>
      <p className="mt-3 break-words text-[26px] font-semibold leading-tight tracking-tight tabular-nums text-encre">
        {value}
      </p>
      {hint && <p className="mt-2 text-xs leading-relaxed text-ardoise">{hint}</p>}
    </section>
  )
}
