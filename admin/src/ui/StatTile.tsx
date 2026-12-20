import type { ReactNode } from 'react'
import KpiCard from './KpiCard'

export default function StatTile({
  label,
  value,
  hint,
  icon,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
}) {
  return <KpiCard label={label} value={value} hint={hint} icon={icon} />
}
