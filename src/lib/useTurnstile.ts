import { useCallback, useState } from 'react'

export function useTurnstile() {
  const [token, setToken] = useState('')
  const [resetKey, setResetKey] = useState(0)

  const reset = useCallback(() => {
    setToken('')
    setResetKey((current) => current + 1)
  }, [])

  return { token, setToken, resetKey, reset }
}
