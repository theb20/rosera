import { useEffect, useState, useSyncExternalStore } from 'react'
import { getActiveRequests, subscribeToLoading } from '../lib/loading'

export default function GlobalLoadingIndicator() {
  const pending = useSyncExternalStore(subscribeToLoading, getActiveRequests, getActiveRequests)
  const loading = pending > 0
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!loading) {
      setVisible(false)
      return
    }

    const timer = window.setTimeout(() => setVisible(true), 180)
    return () => window.clearTimeout(timer)
  }, [loading])

  if (!visible) return null

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Chargement en cours"
      className="fixed inset-x-0 top-0 z-[90] h-[3px] overflow-hidden bg-[#66002C]/10"
    >
      <span className="global-loading-bar block h-full w-[28%] bg-[#66002C]" />
      <span className="sr-only">Chargement en cours…</span>
    </div>
  )
}
