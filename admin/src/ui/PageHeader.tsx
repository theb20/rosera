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
        <h1 className="font-display text-[32px] leading-tight tracking-[-0.02em] text-encre max-sm:text-[27px]">{title}</h1>
        {subtitle && <p className="mt-1 text-[13px] text-ardoise">{subtitle}</p>}
      </div>
      {action}
    </header>
  )
}
