import { LoaderCircle } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { FOCUS } from './tokens'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
  loading?: boolean
  icon?: ReactNode
}

const VARIANTS = {
  primary: 'bg-accent text-accent-foreground hover:bg-accent-hover',
  secondary: 'border border-filet bg-surface text-encre hover:bg-surface-muted',
  ghost: 'text-encre hover:bg-surface-muted',
  danger: 'bg-status-danger text-status-danger-text hover:brightness-95',
}

const SIZES = {
  sm: 'min-h-9 px-3 text-xs',
  md: 'min-h-10 px-4 text-[13px]',
}

export default function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  className = '',
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${FOCUS} inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    >
      {loading ? <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> : icon}
      {children}
    </button>
  )
}
