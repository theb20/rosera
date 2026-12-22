import { useEffect, useState } from 'react'
import { Turnstile } from '@marsidev/react-turnstile'

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? ''

/** Vrai quand une clé de site est posée : sans elle, la vérification est inerte. */
export const turnstileEnabled = SITE_KEY !== ''

type TurnstileGateProps = {
  /** Reçoit le jeton Cloudflare, ou '' quand il expire ou échoue. */
  onToken: (token: string) => void
  /** Incrémentez-le pour forcer une nouvelle vérification (après un échec de connexion). */
  resetKey: number
}

export default function TurnstileGate({ onToken, resetKey }: TurnstileGateProps) {
  const [generation, setGeneration] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    setGeneration(0)
    setError('')
  }, [resetKey])

  // Sans clé configurée, le composant ne rend rien : la connexion reste
  // possible plutôt que de bloquer tout le portail.
  if (!turnstileEnabled) return null

  return (
    <div className="sheet__turnstile">
      <Turnstile
        key={`${resetKey}-${generation}`}
        siteKey={SITE_KEY}
        onSuccess={(token) => {
          setError('')
          onToken(token)
        }}
        onExpire={() => {
          onToken('')
          setError('La vérification a expiré.')
          setGeneration((current) => current + 1)
        }}
        onError={() => {
          onToken('')
          setError('La vérification a échoué. Vérifiez votre connexion.')
        }}
        options={{
          appearance: 'always',
          execution: 'render',
          language: 'fr',
          theme: 'light',
          retry: 'never',
          action: 'merchant-login',
        }}
      />
      {error && (
        <p className="sheet__turnstile-error" role="alert">
          {error}{' '}
          <button
            type="button"
            onClick={() => {
              onToken('')
              setError('')
              setGeneration((current) => current + 1)
            }}
          >
            Relancer
          </button>
        </p>
      )}
    </div>
  )
}
