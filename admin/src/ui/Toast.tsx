import { Check, CircleAlert, Info, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { FOCUS } from './tokens'

export type ToastKind = 'success' | 'error' | 'info'

interface ToastMessage {
  id: number
  kind: ToastKind
  message: string
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)
let nextToastId = 0

const TONES: Record<ToastKind, string> = {
  success: 'border-status-success-text/30 bg-status-success text-status-success-text',
  error: 'border-status-danger-text/30 bg-status-danger text-status-danger-text',
  info: 'border-status-info-text/30 bg-status-info text-status-info-text',
}

const ICONS = {
  success: Check,
  error: CircleAlert,
  info: Info,
}

function ToastItem({ item, onDismiss }: { item: ToastMessage; onDismiss: (id: number) => void }) {
  const Icon = ICONS[item.kind]
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(item.id), 5000)
    return () => window.clearTimeout(timer)
  }, [item.id, onDismiss])

  return (
    <div role={item.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${TONES[item.kind]}`}>
      <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <p className="flex-1 text-[13px] leading-relaxed">{item.message}</p>
      <button type="button" className={`${FOCUS} rounded p-1`} onClick={() => onDismiss(item.id)} aria-label="Fermer la notification">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastMessage[]>([])
  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])
  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    setItems((current) => [...current, { id: ++nextToastId, kind, message }])
  }, [])

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[120] grid w-[min(92vw,390px)] gap-2" aria-live="polite" aria-relevant="additions">
        {items.map((item) => (
          <div key={item.id} className="pointer-events-auto">
            <ToastItem item={item} onDismiss={dismiss} />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast doit être utilisé dans ToastProvider')
  return context
}
