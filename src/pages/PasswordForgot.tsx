import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import Logo from '../components/Logo'
import Seo from '../components/Seo'
import TurnstileWidget from '../components/TurnstileWidget'
import { ROUTES } from '../routes'
import { messageReset, requestPasswordReset } from '../lib/account'
import { useTurnstile } from '../lib/useTurnstile'

const CHAMP =
  'h-[var(--auth-field)] w-full border-b border-b-[#f5f5f6] px-4 text-sm text-[#2a2a2e] outline-none transition-colors placeholder:text-[#d9d9de] focus:border-[#6b6b73]'
const ETIQUETTE = 'mb-2 block text-xs font-medium text-[#2a2a2e]'

export default function PasswordForgot() {
  const [email, setEmail] = useState('')
  const [notice, setNotice] = useState('')
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const turnstile = useTurnstile()

  const soumettre = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErreur('')
    setNotice('')
    if (!turnstile.token) {
      setErreur('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setEnvoi(true)
    try {
      setNotice(await requestPasswordReset(email, turnstile.token))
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
        title="Mot de passe oublié"
        description="Demandez un lien pour réinitialiser votre mot de passe ROSERA."
        path={ROUTES.passwordForgot}
        noindex
      />
      <section className="w-full max-w-[var(--auth-form-inner)] bg-white px-6 py-8 md:px-10">
        <div className="mb-8 flex justify-center">
          <Logo variant="wordmark" tone="dark" size={44} mobileSize={36} asLink={false} />
        </div>
        <h1 className="dancing text-center text-[36px] font-normal text-[#2a2a2e]">
          Mot de passe oublié ?
        </h1>
        <p className="mt-2 text-center text-sm text-[#6b6b73]">
          Saisissez l’adresse associée à votre compte. Si un compte existe, vous recevrez un lien de réinitialisation.
        </p>

        <form className="mt-8" onSubmit={(event) => void soumettre(event)}>
          <label className={ETIQUETTE} htmlFor="mot-de-passe-email">Adresse e-mail</label>
          <input
            id="mot-de-passe-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              setErreur('')
              setNotice('')
            }}
            placeholder="vous@exemple.com"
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
          {notice && (
            <p role="status" className="mt-4 rounded-lg bg-[#f7f5f3] px-4 py-3 text-center text-xs text-[#6b6b73]">
              {notice}
            </p>
          )}

          <button
            type="submit"
            disabled={envoi || !turnstile.token}
            className="mt-5 h-[var(--auth-field)] w-full bg-[#111113] text-sm font-medium text-white transition-colors hover:bg-[#2a2a2e] disabled:opacity-60"
          >
            {envoi ? 'Envoi…' : 'Recevoir un lien'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#6b6b73]">
          <Link className="underline underline-offset-4 hover:text-[#111113]" to={ROUTES.login}>
            Retour à la connexion
          </Link>
        </p>
      </section>
    </div>
  )
}
