import { useEffect, useState } from 'react'
import { Turnstile } from '@marsidev/react-turnstile'

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? ''

export default function TurnstileWidget({
  onToken,
  resetKey,
  action,
}: {
  onToken: (token: string) => void
  resetKey: number
  action: string
}) {
  const [generation, setGeneration] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    setGeneration(0)
    setError('')
  }, [resetKey])

  function expired() {
    onToken('')
    setError('La vérification a expiré. Veuillez la refaire.')
    setGeneration((current) => current + 1)
  }

  function failed() {
    onToken('')
    setError('La vérification anti-bot a échoué. Vérifiez votre connexion et réessayez.')
  }

  function reset() {
    onToken('')
    setError('')
    setGeneration((current) => current + 1)
  }

  if (!SITE_KEY) {
    return (
      <p role="alert" className="text-sm text-[#b11c47]">
        La vérification anti-bot n’est pas configurée sur ce site.
      </p>
    )
  }

  return (
    <div className="grid gap-2">
      <div className="flex justify-center">
        <Turnstile
          key={`${resetKey}-${generation}`}
          siteKey={SITE_KEY}
          onSuccess={(token) => {
            setError('')
            onToken(token)
          }}
          onExpire={expired}
          onError={failed}
          options={{
            appearance: 'always',
            execution: 'render',
            language: 'fr',
            theme: 'auto',
            retry: 'never',
            action,
          }}
        />
      </div>
      {error && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#b11c47]">
          <p role="alert">{error}</p>
          <button type="button" onClick={reset} className="underline underline-offset-2">
            Relancer la vérification
          </button>
        </div>
      )}
    </div>
  )
}
