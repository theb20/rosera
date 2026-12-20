import type { ReactNode } from 'react'

export default function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="grid justify-items-center gap-2 px-6 py-12 text-center" role="status">
      {icon && <div className="mb-1 text-accent" aria-hidden="true">{icon}</div>}
      <h3 className="font-medium text-encre">{title}</h3>
      {description && <p className="max-w-md text-[13px] leading-relaxed text-ardoise">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
