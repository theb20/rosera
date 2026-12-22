import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AUTH_VISUAL_INTERVAL, AUTH_VISUAL_POSITION, AUTH_VISUALS } from '../domain/data/auth'
import { SHOP } from '../domain/config'
import { saveAdminToken } from '../lib/auth'
import TurnstileGate, { turnstileEnabled } from '../ui/TurnstileGate'
import { adminApi } from '../lib/api'
import { BOUTIQUE_URL } from '../lib/boutique'
import { FOCUS, INPUT } from '../ui/tokens'

function logoutWarning(state: unknown): string {
  if (
    typeof state === 'object' &&
    state !== null &&
    'logoutWarning' in state &&
    typeof state.logoutWarning === 'string'
  ) {
    return state.logoutWarning
  }
  return ''
}

export default function Login() {
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(true)
  const [notice, setNotice] = useState(() => logoutWarning(location.state))
  const [visualIndex, setVisualIndex] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    if (AUTH_VISUALS.length < 2) return
    const timer = window.setInterval(() => {
      setVisualIndex((index) => (index + 1) % AUTH_VISUALS.length)
    }, AUTH_VISUAL_INTERVAL * 1000)
    return () => window.clearInterval(timer)
  }, [])

  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileReset, setTurnstileReset] = useState(0)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setNotice('')
    try {
      const body = await adminApi<{ accessToken?: string; error?: string }>('/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, turnstileToken }),
      })
      if (!body.accessToken) {
        setNotice('Le service de connexion n’a pas retourné de session.')
        return
      }

      saveAdminToken(body.accessToken, remember)
      navigate('/', { replace: true })
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
      setNotice(status === 401
        ? 'Adresse e-mail ou mot de passe incorrect.'
        : 'Service de connexion indisponible. Vérifiez que le backend est démarré.')
      setTurnstileToken('')
      setTurnstileReset((current) => current + 1)
    }
  }

  return (
    <main className="grid min-h-dvh grid-cols-[minmax(320px,44%)_1fr] bg-white max-md:grid-cols-1">
      <aside className="relative hidden min-h-dvh overflow-hidden bg-noir md:block" aria-hidden="true">
        {AUTH_VISUALS.map((source, index) => (
          <img
            key={source}
            src={source}
            alt=""
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${
              index === visualIndex ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ objectPosition: AUTH_VISUAL_POSITION }}
          />
        ))}
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/10 to-black/20" />
        <div className="absolute inset-x-0 bottom-0 p-10 text-white">
          <p className="text-[12px] uppercase tracking-[0.16em] text-white/70">Administration</p>
          <p className="mt-2 max-w-sm text-[28px] leading-tight">Pilotez la boutique depuis un seul espace.</p>
          <div className="mt-6 flex items-center gap-2 text-[12px] text-white/80">
            <ShieldCheck size={16} />
            Accès réservé aux utilisateurs autorisés
          </div>
        </div>
      </aside>

      <section className="flex min-h-dvh flex-col">
        <header className="flex h-16 items-center justify-between px-8 max-md:px-5">
          <Link to="/" className={`${FOCUS} flex items-center gap-2.5 rounded`}>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-noir text-[14px] font-semibold text-white">
              R
            </span>
            <span className="text-[15px] font-medium text-encre">Back-office</span>
          </Link>
          <a
            href={BOUTIQUE_URL}
            className={`${FOCUS} inline-flex items-center gap-2 rounded px-2 py-1.5 text-[12px] text-ardoise hover:text-encre`}
          >
            <ArrowLeft size={15} />
            Voir la boutique
          </a>
        </header>

        <div className="flex flex-1 items-center justify-center px-8 py-10 max-md:px-5">
          <div className="w-full max-w-[420px]">
            <div className="mx-auto mb-5 grid h-11 w-11 place-items-center rounded-full bg-fond text-encre">
              <LockKeyhole size={20} strokeWidth={1.8} />
            </div>
            <h1 className="text-center text-[26px] font-normal text-encre">Connexion administrateur</h1>
            <p className="mt-2 text-center text-[13px] text-ardoise">
              Accédez à l’administration de {SHOP.name}.
            </p>

            <form className="mt-8" onSubmit={submit}>
              <div>
                <label className="mb-2 block text-[13px] font-medium text-encre" htmlFor="admin-email">
                  Adresse e-mail
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value)
                    setNotice('')
                  }}
                  placeholder="nom@rosera.ci"
                  className={INPUT}
                />
              </div>

              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-[13px] font-medium text-encre" htmlFor="admin-password">
                    Mot de passe
                  </label>
                  <button type="button" className="text-[12px] text-ardoise hover:text-encre" onClick={() => setNotice('La réinitialisation sera gérée par le service d’authentification.')}>
                    Mot de passe oublié ?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value)
                      setNotice('')
                    }}
                    placeholder="Votre mot de passe"
                    className={`${INPUT} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    className={`${FOCUS} absolute right-1 top-1 grid h-7 w-7 place-items-center rounded text-ardoise hover:bg-fond`}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <label className="mt-4 flex items-center gap-2 text-[13px] text-ardoise">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  className="h-4 w-4 accent-noir"
                />
                Maintenir la connexion
              </label>

              <TurnstileGate onToken={setTurnstileToken} resetKey={turnstileReset} />

              <button
                type="submit"
                disabled={turnstileEnabled && !turnstileToken}
                className={`${FOCUS} mt-6 h-10 w-full rounded bg-noir text-[13px] font-medium text-white hover:bg-[#35353b] disabled:cursor-not-allowed disabled:bg-ardoise`}
              >
                Se connecter
              </button>
            </form>

            {notice && (
              <p role="status" className="mt-4 rounded-lg border border-filet bg-fond px-4 py-3 text-[12px] leading-relaxed text-ardoise">
                {notice}
              </p>
            )}
          </div>
        </div>

        <footer className="px-8 py-5 text-center text-[11px] text-[#80868b] max-md:px-5">
          Session sécurisée · Accès tracé
        </footer>
      </section>
    </main>
  )
}
