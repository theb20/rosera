import { X } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FOCUS } from './tokens'

interface DialogProps {
  open: boolean
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

function DialogFrame({ open, title, description, onClose, children, footer, drawer }: DialogProps & { drawer: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const titleId = useId()
  const descriptionId = useId()
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const focusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.offsetParent !== null)

    ;(focusable()[0] ?? dialog)?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const elements = focusable()
      if (!elements.length) {
        event.preventDefault()
        dialog?.focus()
        return
      }
      const first = elements[0]
      const last = elements[elements.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex bg-black/55"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`relative flex max-h-[min(90dvh,900px)] flex-col overflow-hidden border border-filet bg-surface shadow-[var(--rosera-shadow-overlay)] outline-none ${
          drawer
            ? 'ml-auto h-full w-full max-w-xl rounded-l-2xl'
            : 'm-auto w-[min(92vw,640px)] rounded-2xl'
        }`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-filet px-6 py-5">
          <div>
            <h2 id={titleId} className="font-display text-2xl text-encre">{title}</h2>
            {description && <p id={descriptionId} className="mt-1 text-[13px] leading-relaxed text-ardoise">{description}</p>}
          </div>
          <button type="button" className={`${FOCUS} grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ardoise hover:bg-surface-muted`} onClick={onClose} aria-label="Fermer">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-filet px-6 py-4">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

export function Modal(props: DialogProps) {
  return <DialogFrame {...props} drawer={false} />
}

export function Drawer(props: DialogProps) {
  return <DialogFrame {...props} drawer />
}
