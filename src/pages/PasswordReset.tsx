import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Logo from '../components/Logo'
import Seo from '../components/Seo'
import TurnstileWidget from '../components/TurnstileWidget'
import { useAccount } from '../context/AccountContext'
import { ROUTES } from '../routes'
import { applyPasswordReset, messageReset, PASSWORD_MAX, PASSWORD_MIN } from '../lib/account'
import { useTurnstile } from '../lib/useTurnstile'

const CHAMP =
  'h-[var(--auth-field)] w-full border-b border-b-[#f5f5f6] px-4 text-sm text-[#2a2a2e] outline-none transition-colors placeholder:text-[#d9d9de] focus:border-[#6b6b73]'
const ETIQUETTE = 'mb-2 block text-xs font-medium text-[#2a2a2e]'

export default function PasswordReset() {
  const navigate = useNavigate()
  const compte = useAccount()
  const [jeton] = useState(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1)).get('jeton')
    return (fragment ?? new URLSearchParams(window.location.search).get('jeton'))?.trim() ?? ''
  })
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const turnstile = useTurnstile()

  useEffect(() => {
    if (!jeton) return
    const url = new URL(window.location.href)
    if (!url.hash && !url.searchParams.has('jeton')) return
    url.hash = ''
    url.searchParams.delete('jeton')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`)
  }, [jeton])

  const soumettre = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErreur('')

    if (!jeton) {
      setErreur(messageReset(new Error('a reset token is required')))
      return
    }
    const longueur = Array.from(password).length
    if (longueur < PASSWORD_MIN || longueur > PASSWORD_MAX) {
      setErreur(`Le mot de passe doit faire entre ${PASSWORD_MIN} et ${PASSWORD_MAX} caractères.`)
      return
    }
    if (password !== confirmation) {
      setErreur('Les deux mots de passe ne correspondent pas.')
      return
    }
    if (!turnstile.token) {
      setErreur('Veuillez effectuer la vérification anti-bot.')
      return
    }

    setEnvoi(true)
    try {
      const resultat = await applyPasswordReset(jeton, password, turnstile.token)
      await compte.refresh()
      const sessions = resultat.sessionsClosed
      const detailSessions =
        sessions === 1
          ? '1 session ouverte a été fermée.'
          : sessions > 1
            ? `${sessions} sessions ouvertes ont été fermées.`
            : ''
      const notice = [resultat.message, detailSessions].filter(Boolean).join(' ')
      navigate(ROUTES.login, {
        replace: true,
        state: { passwordResetNotice: notice },
      })
    } catch (cause) {
      setErreur(messageReset(cause))
    } finally {
      setEnvoi(false)
      turnstile.reset()
    }
  }

  return (
    <div className="grid h-full place-items-center px-4 py-8">
      <Seo
        title="Nouveau mot de passe"
        description="Choisissez un nouveau mot de passe pour votre compte ROSERA."
        path={ROUTES.passwordReset}
        noindex
      />
      <section className="w-full max-w-[var(--auth-form-inner)] bg-white px-6 py-8 md:px-10">
        <div className="mb-8 flex justify-center">
          <Logo variant="wordmark" tone="dark" size={44} mobileSize={36} asLink={false} />
        </div>
        <h1 className="dancing text-center text-[36px] font-normal text-[#2a2a2e]">
          Nouveau mot de passe
        </h1>
        <p className="mt-2 text-center text-sm text-[#6b6b73]">
          Choisissez au moins {PASSWORD_MIN} caractères.
        </p>

        {!jeton ? (
          <p role="alert" className="mt-6 rounded-lg bg-[#fbeef2] px-4 py-3 text-center text-xs text-[#b11c47]">
            {messageReset(new Error('a reset token is required'))}
          </p>
        ) : (
          <form className="mt-8" onSubmit={(event) => void soumettre(event)}>
            <label className={ETIQUETTE} htmlFor="nouveau-mot-de-passe">Nouveau mot de passe</label>
            <input
              id="nouveau-mot-de-passe"
              type="password"
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              autoComplete="new-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                setErreur('')
              }}
              placeholder={`Au moins ${PASSWORD_MIN} caractères`}
              className={CHAMP}
            />

            <label className={`${ETIQUETTE} mt-5`} htmlFor="confirmer-mot-de-passe">
              Confirmer le mot de passe
            </label>
            <input
              id="confirmer-mot-de-passe"
              type="password"
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value)
                setErreur('')
              }}
              placeholder="Saisissez-le à nouveau"
              className={CHAMP}
            />

            <div className="mt-5">
              <TurnstileWidget action="password_reset" onToken={turnstile.setToken} resetKey={turnstile.resetKey} />
            </div>
            {erreur && (
              <p role="alert" className="mt-4 rounded-lg bg-[#fbeef2] px-4 py-3 text-center text-xs text-[#b11c47]">
                {erreur}
              </p>
            )}

            <button
              type="submit"
              disabled={envoi || !turnstile.token}
              className="mt-5 h-[var(--auth-field)] w-full bg-[#111113] text-sm font-medium text-white transition-colors hover:bg-[#2a2a2e] disabled:opacity-60"
            >
              {envoi ? 'Modification…' : 'Modifier mon mot de passe'}
            </button>
          </form>
        )}

        <div className="mt-6 flex flex-col items-center gap-3 text-center text-sm text-[#6b6b73]">
          <Link className="underline underline-offset-4 hover:text-[#111113]" to={ROUTES.passwordForgot}>
            Demander un nouveau lien
          </Link>
          <Link className="underline underline-offset-4 hover:text-[#111113]" to={ROUTES.login}>
            Retour à la connexion
          </Link>
        </div>
      </section>
    </div>
  )
}
