import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { SiFacebook, SiGoogle } from 'react-icons/si'
import Logo from '../components/Logo'
import Seo from '../components/Seo'
import TurnstileWidget from '../components/TurnstileWidget'
import { ROUTES } from '../routes'
import { AUTH_VISUALS, AUTH_VISUAL_INTERVAL, AUTH_VISUAL_POSITION } from '../data/auth'
import { SHOP } from '../config'
import { useAccount } from '../context/AccountContext'
import { PASSWORD_MIN, messageLisible } from '../lib/account'
import { googleSignInAvailable, messageFacebook, messageGoogle } from '../lib/googleSignIn'
import { useTurnstile } from '../lib/useTurnstile'

const CHAMP =
  'h-[var(--auth-field)] w-full border-b border-b-[#f5f5f6] px-4 text-sm text-[#2a2a2e] outline-none transition-colors placeholder:text-[#d9d9de] focus:border-[#6b6b73]'
const ETIQUETTE = 'mb-2 block text-xs font-medium text-[#2a2a2e]'

function ProviderButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
}: {
  icon: typeof SiGoogle
  label: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-[var(--auth-field)] w-full items-center justify-center gap-3  border border-[#f5f5f6] bg-white text-sm text-[#2a2a2e] transition-colors hover:border-black hover:bg-[#f7f5f3] disabled:opacity-60"
    >
      <Icon aria-hidden="true" size={17} />
      {label}
    </button>
  )
}

/**
 * Fond du volet gauche : les images de AUTH_VISUALS si elles existent,
 * sinon le dégradé de la marque.
 */
function AsideVisual() {
  const [index, setIndex] = useState(0)
  const hasImages = AUTH_VISUALS.length > 0

  useEffect(() => {
    if (AUTH_VISUALS.length < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % AUTH_VISUALS.length),
      AUTH_VISUAL_INTERVAL * 1000,
    )
    return () => window.clearInterval(timer)
  }, [])

  if (!hasImages) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: [
            'radial-gradient(60% 55% at 72% 28%, rgba(201,163,92,.55), transparent 70%)',
            'radial-gradient(45% 40% at 28% 18%, rgba(252,225,228,.85), transparent 70%)',
            'radial-gradient(55% 45% at 88% 62%, rgba(179,154,117,.45), transparent 70%)',
            'radial-gradient(40% 35% at 12% 70%, rgba(252,225,228,.7), transparent 70%)',
          ].join(','),
        }}
      />
    )
  }

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {AUTH_VISUALS.map((src, position) => (
        <img
          key={src}
          src={src}
          alt=""
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ease-out"
          style={{ objectPosition: AUTH_VISUAL_POSITION, opacity: position === index ? 1 : 0 }}
          /* Seule la première est attendue à l’affichage ; les suivantes
             peuvent arriver plus tard, elles ne sont pas encore visibles. */
          loading={position === 0 ? 'eager' : 'lazy'}
          decoding="async"
        />
      ))}
      {/* Voile sombre : sans lui, le texte blanc disparaît sur les zones claires. */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/55 to-black/25" />
    </div>
  )
}

export default function Login() {
  const [params] = useSearchParams()
  const signup = params.get('mode') === 'inscription'

  // Une photo impose du texte clair ; le dégradé, du texte foncé.
  const onPhoto = AUTH_VISUALS.length > 0

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [phone, setPhone] = useState('')
  const [notice, setNotice] = useState('')
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const compte = useAccount()
  const turnstile = useTurnstile()
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    const state = location.state as { passwordResetNotice?: unknown } | null
    if (typeof state?.passwordResetNotice === 'string') {
      setNotice(state.passwordResetNotice)
    }
  }, [location.state])

  // La page protégée d'où venait la cliente reste prioritaire; sinon, on
  // l'envoie au rayon demandé (y compris avec ses paramètres), puis au
  // catalogue.
  const state = location.state as { from?: unknown } | null
  const fromState =
    typeof state?.from === 'string' && state.from.startsWith('/') && !state.from.startsWith('//')
      ? state.from
      : null
  const returnToParam = params.get('returnTo')
  const catParam = params.get('cat')
  const destination =
    fromState ||
    (returnToParam && returnToParam.startsWith('/') && !returnToParam.startsWith('//') ? returnToParam : null) ||
    (catParam ? `${ROUTES.home}?cat=${encodeURIComponent(catParam)}` : ROUTES.home)

  const avecGoogle = async () => {
    setErreur('')
    setNotice('')
    setEnvoi(true)
    try {
      if (!turnstile.token) {
        setErreur('Veuillez effectuer la vérification anti-bot.')
        return
      }
      await compte.signinWithGoogle(turnstile.token)
      navigate(destination, { replace: true })
    } catch (cause) {
      setErreur(messageGoogle(cause))
    } finally {
      setEnvoi(false)
      turnstile.reset()
    }
  }

  const avecFacebook = async () => {
    setErreur('')
    setNotice('')
    setEnvoi(true)
    try {
      if (!turnstile.token) {
        setErreur('Veuillez effectuer la vérification anti-bot.')
        return
      }
      await compte.signinWithFacebook(turnstile.token)
      navigate(destination, { replace: true })
    } catch (cause) {
      setErreur(messageFacebook(cause))
    } finally {
      setEnvoi(false)
      turnstile.reset()
    }
  }

  const soumettre = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErreur('')
    setNotice('')
    if (signup && firstName.trim() === '') {
      setErreur('Indiquez votre prénom.')
      return
    }
    if (password.length < PASSWORD_MIN) {
      setErreur(`Le mot de passe doit faire au moins ${PASSWORD_MIN} caractères.`)
      return
    }
    if (!turnstile.token) {
      setErreur('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setEnvoi(true)
    try {
      if (signup) {
        await compte.signup({ email, password, firstName, lastName, phone, turnstileToken: turnstile.token })
      } else {
        await compte.signin(email, password, turnstile.token)
      }
      navigate(destination, { replace: true })
    } catch (cause) {
      setErreur(messageLisible(cause))
    } finally {
      setEnvoi(false)
      turnstile.reset()
    }
  }

  // Déjà connectée : la page de connexion n’a plus rien à lui demander.
  if (compte.etat === 'connectee') {
    return <Navigate to={destination} replace />
  }

  // Sur mobile, la carte suit la hauteur du formulaire pour que le conteneur
  // puisse défiler sans couper les derniers champs.
  return (
    <div className="grid min-h-full items-start justify-items-center ">
      {/* Page de compte : utile aux visiteurs, sans intérêt en recherche. */}
      <Seo
        title={signup ? 'Créer un compte' : 'Connexion'}
        description={
          signup
            ? 'Créez votre compte pour suivre vos commandes et retrouver vos favoris.'
            : 'Connectez-vous à votre compte pour suivre vos commandes et vos favoris.'
        }
        path={ROUTES.login}
        noindex
      />
      <div className="grid h-full w-full overflow-hidden bg-white shadow-[0_30px_80px_rgba(0,0,0,.09)] max-lg:h-auto max-lg:min-h-full max-lg:overflow-visible lg:grid-cols-[var(--auth-aside)_1fr]">
        {/* Volet visuel. Masqué sur mobile et tablette pour laisser au
            formulaire toute la largeur disponible. */}
        <aside className="relative hidden h-full min-w-0 flex-col justify-between overflow-hidden bg-[#f7f5f3] p-[var(--auth-side)] lg:flex">
          <AsideVisual />
          <a href="/">
              <Logo variant="wordmark" tone={onPhoto ? 'light' : 'dark'} size={54} mobileSize={44} asLink={false} className="relative" />
          </a>
          {/* mt-auto le pousse en bas ; mb-[12vh] le relève du bord. En vh et
              non en %, car un % de marge se calcule sur la largeur, pas la hauteur. */}
          <div className="relative z-10 mt-auto mb-[12vh] flex flex-col gap-2.5">
            <p className={`zeyada text-[40px] leading-[1.2] ${onPhoto ? 'text-white' : 'text-[#2a2a2e]'}`}>
              La beauté, à votre rythme.
            </p>
            <p className={`mt-2 max-w-[580px] text-sm ${onPhoto ? 'text-white/85' : 'text-[#6b6b73]'}`}>
              Vos commandes, vos favoris et vos conseils personnalisés réunis au même endroit.
              Vos données restent les vôtres : vous choisissez ce que vous partagez, et vous
              pouvez le retirer à tout moment.
            </p>

          </div>
        </aside>

        {/* Formulaire. */}
        <section className="flex min-w-0 flex-col justify-center px-12 py-[var(--auth-pad)] max-lg:justify-center max-lg:px-8 max-md:justify-start max-md:px-6">
          <div className="mx-auto w-full max-w-[var(--auth-form-inner)]">
            <div className="flex justify-center lg:hidden">
              <Logo variant="wordmark" tone="rose" size={70} mobileSize={52} asLink={false} />
            </div>

            <h1 className=" mt-[var(--auth-gap)] dancing text-center text-[120%] text-nowrap font-normal text-[#2a2a2e] lg:mt-0 lg:text-[26px]">
              {signup ? `Bienvenue chez Rosera` : 'Content de vous revoir'}
            </h1>
            <p className="mt-2 text-center text-sm text-[#6b6b73]">
              {signup ? 'Créez votre compte pour commencer.' : 'Connectez-vous à votre compte.'}
            </p>

            <div className="mt-[var(--auth-gap)]">
              <TurnstileWidget action="account" onToken={turnstile.setToken} resetKey={turnstile.resetKey} />
            </div>
            <div className="mt-[var(--auth-gap)] flex flex-col gap-2.5">
              <ProviderButton
                icon={SiGoogle}
                label={signup ? 'S’inscrire avec Google' : 'Continuer avec Google'}
                onClick={() =>
                  googleSignInAvailable()
                    ? void avecGoogle()
                    : setNotice('La connexion Google n’est pas configurée sur ce site.')
                }
                disabled={envoi || !turnstile.token}
              />
              <ProviderButton
                icon={SiFacebook}
                label={signup ? 'S’inscrire avec Facebook' : 'Continuer avec Facebook'}
                onClick={() =>
                  googleSignInAvailable()
                    ? void avecFacebook()
                    : setNotice('La connexion Facebook n’est pas configurée sur ce site.')
                }
                disabled={envoi || !turnstile.token}
              />
            </div>

            <div className="my-[var(--auth-gap)] flex items-center gap-4" aria-hidden="true">
              <span className="h-px flex-1 bg-[#f5f5f6]" />
              <span className="text-xs text-[#6b6b73]">ou</span>
              <span className="h-px flex-1 bg-[#f5f5f6]" />
            </div>

            <form onSubmit={(event) => void soumettre(event)}>
              {signup && (
                <div className="mb-4 grid grid-cols-2 gap-3 max-[359px]:grid-cols-1">
                  <div>
                    <label className={ETIQUETTE} htmlFor="login-prenom">Prénom</label>
                    <input
                      id="login-prenom"
                      required
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(event) => { setFirstName(event.target.value); setErreur('') }}
                      placeholder="Awa"
                      className={CHAMP}
                    />
                  </div>
                  <div>
                    <label className={ETIQUETTE} htmlFor="login-nom">Nom</label>
                    <input
                      id="login-nom"
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      placeholder="Koné"
                      className={CHAMP}
                    />
                  </div>
                </div>
              )}

              <label className={ETIQUETTE} htmlFor="login-email">Adresse e-mail</label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => { setEmail(event.target.value); setErreur('') }}
                placeholder="vous@exemple.com"
                className={CHAMP}
              />

              <label className={`${ETIQUETTE} mt-4`} htmlFor="login-mdp">Mot de passe</label>
              <input
                id="login-mdp"
                type="password"
                required
                minLength={PASSWORD_MIN}
                autoComplete={signup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => { setPassword(event.target.value); setErreur('') }}
                placeholder={signup ? `Au moins ${PASSWORD_MIN} caractères` : 'Votre mot de passe'}
                className={CHAMP}
              />
              {!signup && (
                <p className="mt-2 text-right text-xs text-[#6b6b73]">
                  <Link className="underline underline-offset-4 hover:text-[#111113]" to={ROUTES.passwordForgot}>
                    Mot de passe oublié ?
                  </Link>
                </p>
              )}
              {signup && (
                <p className="mt-2 text-xs text-[#6b6b73]">
                  {PASSWORD_MIN} caractères au minimum. Une phrase que vous seule retenez vaut mieux
                  qu’un mot compliqué.
                </p>
              )}

              {signup && (
                <>
                  <label className={`${ETIQUETTE} mt-4`} htmlFor="login-tel">
                    Téléphone <span className="font-normal text-[#6b6b73]">(facultatif)</span>
                  </label>
                  <input
                    id="login-tel"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="07 00 00 00 00"
                    className={CHAMP}
                  />
                </>
              )}

              {erreur && (
                <p role="alert" className="mt-4 rounded-lg bg-[#fbeef2] px-4 py-3 text-center text-xs text-[#b11c47]">
                  {erreur}
                </p>
              )}

              <button
                type="submit"
                disabled={envoi || !turnstile.token}
                className="mt-4 h-[var(--auth-field)] w-full bg-[#111113] text-sm font-medium text-white transition-colors hover:bg-[#2a2a2e] disabled:opacity-60"
              >
                {envoi
                  ? (signup ? 'Création…' : 'Connexion…')
                  : (signup ? 'Créer mon compte' : 'Se connecter')}
              </button>
            </form>

            {notice && (
              <p role="status" className="mt-4 rounded-lg bg-[#f7f5f3] px-4 py-3 text-center text-xs text-[#6b6b73]">
                {notice}
              </p>
            )}

            <p className="mt-[var(--auth-gap)] text-center text-xs leading-relaxed text-[#6b6b73]">
              Nous ne demandons que ce qui sert à vos commandes. Vous gardez la main sur ce qui est
              partagé - <Link className="underline hover:text-[#2a2a2e]" to="/centre-de-confidentialites">détails de confidentialité</Link>.
            </p>

            <p className="mt-[var(--auth-gap)] text-center text-sm text-[#6b6b73]">
              {signup ? 'Vous avez déjà un compte ? ' : 'Pas encore de compte ? '}
              <Link
                className="border-b border-[#6b6b73] pb-0.5 text-[#2a2a2e] transition-colors hover:border-[#2a2a2e] hover:text-[#2a2a2e]"
                to={signup ? ROUTES.login : `${ROUTES.login}?mode=inscription`}
                state={location.state}
              >
                {signup ? 'Connectez-vous' : 'Créez-en un'}
              </Link>
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}
