import type { ReactNode } from 'react'

export default function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: ReactNode
  action?: ReactNode
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[22px] font-normal text-encre">{title}</h1>
        {subtitle && <p className="mt-1 text-[13px] text-ardoise">{subtitle}</p>}
      </div>
      {action}
    </header>
  )
}
