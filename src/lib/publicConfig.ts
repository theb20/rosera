import { useEffect, useState } from 'react'
import { apiRequest } from './api'

export function usePublicAdminConfig<T>(key: string, fallback: T): { value: T; error: string } {
  const [value, setValue] = useState(fallback)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    apiRequest<{ value: T | null }>(`/v1/catalog/admin-config/${encodeURIComponent(key)}`)
      .then((result) => {
        if (active && result.value !== null) setValue(result.value)
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Configuration indisponible.')
      })
    return () => {
      active = false
    }
  }, [key])

  return { value, error }
}
