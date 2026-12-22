import { useState, type FormEvent } from 'react'
import { api, saveToken, type Merchant } from './api'
import { messageOf } from './errors'
import TurnstileGate, { turnstileEnabled } from './TurnstileGate'
import Logo from './Logo'
import './login.css'

type LoginProps = {
  /** Appelé une fois le marchand authentifié et son jeton enregistré. */
  onLogin: (merchant: Merchant) => void
}

export default function Login({ onLogin }: LoginProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileReset, setTurnstileReset] = useState(0)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await api.login(email, password, turnstileToken)
      saveToken(result.accessToken)
      onLogin(result.merchant)
    } catch (cause) {
      setError(messageOf(cause))
      // Un jeton Cloudflare ne sert qu'une fois : on en redemande un.
      setTurnstileToken('')
      setTurnstileReset((current) => current + 1)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="login">
      <div className="sheet">
        <article className="sheet__paper">
        <div className="sheet__rule" />
        <div className="sheet__meta">
          <div>
            <p><Logo variant="wordmark" size={20} /></p>
            <p className="is-soft">Espace marchand</p>
            <p className="is-soft">Portail catalogue</p>
          </div>
          <div>
            <p className="is-soft">support@rosera.com</p>
            <p className="is-soft">www.rosera.com</p>
            <p><b>Assistance marchands</b></p>
            <p className="is-soft">Lun–Ven · 9h–18h</p>
          </div>
        </div>

        <div className="sheet__head">
          <span className="sheet__plus" aria-hidden="true">+</span>
          <h1 className="sheet__title">Connexion</h1>
        </div>

        <div className="sheet__lede">
          <h2>Espace marchand ROSERA<br />Catalogue et validations.</h2>
          <p>
            Identifiez-vous pour gérer votre catalogue, préparer vos modifications et les
            transmettre à l’équipe ROSERA pour validation.
          </p>
        </div>

        <form className="sheet__form" onSubmit={(event) => void submit(event)}>
          <label className="sheet__field">
            <span>Adresse e-mail</span>
            <input
              type="email"
              autoComplete="username"
              placeholder="nom@exemple.com"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="sheet__field">
            <span>Mot de passe</span>
            <input
              type="password"
              autoComplete="current-password"
              placeholder="Votre mot de passe"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && <p role="alert" className="sheet__error">{error}</p>}
          <div className="sheet__actions">
            <button className="sheet__submit" disabled={busy || (turnstileEnabled && !turnstileToken)}>
              {busy ? 'Connexion…' : 'Se connecter'}
            </button>
            <TurnstileGate onToken={setTurnstileToken} resetKey={turnstileReset} />
          </div>
        </form>

        <footer className="sheet__block">
          <p className="sheet__block-label">Accès réservé à</p>
          <p className="sheet__block-name">Marchands autorisés </p>
          <div className="sheet__block-grid">
            <p>
              <b>Périmètre</b>
              Catalogue produits
              <br />
              Révisions et validations
            </p>
            <p>
              <b>Assistance</b>
              support@rosera.com
              <br />
              Lun–Ven · 9h–18h
            </p>
          </div>
          <p className="sheet__legal">
            Vos identifiants sont personnels et ne doivent pas être partagés. En cas de doute sur
            l’accès à votre compte, contactez l’équipe ROSERA.
          </p>
        </footer>
        </article>
      </div>
    </main>
  )
}
