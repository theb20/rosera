export function Skeleton({ className = '', label }: { className?: string; label?: string }) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`block animate-pulse rounded-lg bg-surface-muted ${className}`}
    />
  )
}

export function SkeletonText({ lines = 2 }: { lines?: number }) {
  return (
    <div className="grid gap-2" aria-label="Chargement" aria-busy="true">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={`h-3 ${index === lines - 1 ? 'w-2/3' : 'w-full'}`} />
      ))}
    </div>
  )
}
