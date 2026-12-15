import type { ReactNode } from 'react'
import { CARD } from './tokens'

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
  return (
    <div className={`${CARD} px-5 py-4`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] text-ardoise">{label}</p>
        {icon && <span className="text-[#80868b]" aria-hidden="true">{icon}</span>}
      </div>
      <p className="mt-2 text-[26px] font-normal leading-none text-encre">{value}</p>
      {hint && <p className="mt-2 text-[12px] text-ardoise">{hint}</p>}
    </div>
  )
}
