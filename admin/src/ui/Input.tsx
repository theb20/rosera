import { useId, type InputHTMLAttributes } from 'react'
import { INPUT } from './tokens'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  hint?: string
  error?: string
  inputClassName?: string
}

export default function Input({
  label,
  hint,
  error,
  id,
  inputClassName = '',
  className = '',
  ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const hintId = hint ? `${inputId}-hint` : undefined
  const errorId = error ? `${inputId}-error` : undefined
  const describedBy = [props['aria-describedby'], hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className={`grid gap-1.5 ${className}`}>
      <label htmlFor={inputId} className="text-[13px] font-medium text-encre">
        {label}
      </label>
      <input
        {...props}
        id={inputId}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={describedBy}
        className={`${INPUT} ${error ? 'border-status-danger-text focus:border-status-danger-text focus:ring-status-danger/25' : ''} ${inputClassName}`}
      />
      {hint && <p id={hintId} className="text-xs text-ardoise">{hint}</p>}
      {error && <p id={errorId} role="alert" className="text-xs text-status-danger-text">{error}</p>}
    </div>
  )
}
