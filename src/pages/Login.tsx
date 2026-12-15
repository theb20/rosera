import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SiApple, SiGoogle } from 'react-icons/si'
import Logo from '../components/Logo'
import Seo from '../components/Seo'
import { ROUTES } from '../routes'
import { AUTH_VISUALS, AUTH_VISUAL_INTERVAL, AUTH_VISUAL_POSITION } from '../data/auth'
import { SHOP } from '../config'

/**
 * Aucun service d’authentification n’est branché. Les boutons ne simulent donc
 * pas une connexion : ils affichent ce qu’il en est. Mieux vaut un message franc
 * qu’un faux succès, qui ferait croire à un compte créé.
 */
const NOT_WIRED = 'Le service de comptes n’est pas encore branché.'

function ProviderButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof SiGoogle
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[var(--auth-field)] w-full items-center justify-center gap-3  border border-[#e2e0e4] bg-white text-sm text-[#44444a] transition-colors hover:border-black hover:bg-[#fcfbfa]"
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
  const [notice, setNotice] = useState('')

  // flex-1 et non min-h-[100vh] : la hauteur vient de AuthLayout, qui occupe
  // déjà l’écran. Une hauteur fixée ici s’ajouterait à son pied de page, et la
  // carte ne pourrait plus être centrée.
  return (
    <div className="grid h-full place-items-center max-md:px-4">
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
      <div className="grid h-full w-full overflow-hidden bg-white shadow-[0_30px_80px_rgba(0,0,0,.09)] md:grid-cols-[var(--auth-aside)_1fr]">
        {/* Volet visuel. Masqué sur mobile : il est décoratif, et il volerait
            la hauteur d’écran dont le formulaire a besoin. */}
        <aside className="relative hidden h-full min-w-0 flex-col justify-between overflow-hidden bg-[#faf7f5] p-[var(--auth-side)] md:flex">
          <AsideVisual />
          <a href="/">
              <Logo size={54} tone={onPhoto ? 'light' : 'dark'} asLink={false} className="relative" />
          </a>
          {/* mt-auto le pousse en bas ; mb-[12vh] le relève du bord. En vh et
              non en %, car un % de marge se calcule sur la largeur, pas la hauteur. */}
          <div className="relative z-10 mt-auto mb-[12vh] flex flex-col gap-2.5">
            <p className={`zeyada text-[40px] leading-[1.2] ${onPhoto ? 'text-white' : 'text-[#3f3f45]'}`}>
              La beauté, à votre rythme.
            </p>
            <p className={`mt-2 max-w-[580px] text-sm ${onPhoto ? 'text-white/85' : 'text-[#6a6b72]'}`}>
              Vos commandes, vos favoris et vos conseils personnalisés réunis au même endroit.
              Vos données restent les vôtres : vous choisissez ce que vous partagez, et vous
              pouvez le retirer à tout moment.
            </p>

          </div>
        </aside>

        {/* Formulaire. */}
        <section className="flex min-w-0 flex-col justify-center px-12 py-[var(--auth-pad)] max-lg:px-8 max-md:px-6">
          <div className="mx-auto w-full max-w-[var(--auth-form-inner)]">
            <div className="flex justify-center md:hidden">
              <Logo size={40} tone="dark" asLink={false} />
            </div>

            <h1 className="mt-[var(--auth-gap)] dancing text-center text-[36px] font-normal text-[#3f3f45] md:mt-0">
              {signup ? `Bienvenue chez Rosera` : 'Content de vous revoir'}
            </h1>
            <p className="mt-2 text-center text-sm text-[#777984]">
              {signup ? 'Créez votre compte pour commencer.' : 'Connectez-vous à votre compte.'}
            </p>

            <div className="mt-[var(--auth-gap)] flex flex-col gap-2.5">
              <ProviderButton
                icon={SiGoogle}
                label={signup ? 'S’inscrire avec Google' : 'Continuer avec Google'}
                onClick={() => setNotice(NOT_WIRED)}
              />
              <ProviderButton
                icon={SiApple}
                label={signup ? 'S’inscrire avec Apple' : 'Continuer avec Apple'}
                onClick={() => setNotice(NOT_WIRED)}
              />
            </div>

            <div className="my-[var(--auth-gap)] flex items-center gap-4" aria-hidden="true">
              <span className="h-px flex-1 bg-[#e6e5e3]" />
              <span className="text-xs text-[#9a9aa2]">ou</span>
              <span className="h-px flex-1 bg-[#e6e5e3]" />
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault()
                setNotice(NOT_WIRED)
              }}
            >
              <label className="mb-2 block text-xs font-medium text-[#55565d]" htmlFor="login-email">
                Adresse e-mail
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => { setEmail(event.target.value); setNotice('') }}
                placeholder="vous@exemple.com"
                className="h-[var(--auth-field)] w-full border-b border-b-[#e2e0e4] px-4 text-sm text-[#44444a] outline-none transition-colors placeholder:text-[#b4b4bb] focus:border-[#b39a75]"
              />
              <button
                type="submit"
                className="mt-3 h-[var(--auth-field)] w-full bg-[#1b1b1f] text-sm font-medium text-white transition-colors hover:bg-[#3c3c44]"
              >
                {signup ? 'Créer mon compte' : 'Se connecter'}
              </button>
            </form>

            {notice && (
              <p role="status" className="mt-4 rounded-lg bg-[#faf7f5] px-4 py-3 text-center text-xs text-[#6a6b72]">
                {notice}
              </p>
            )}

            <p className="mt-[var(--auth-gap)] text-center text-xs leading-relaxed text-[#9a9aa2]">
              Nous ne demandons que ce qui sert à vos commandes. Vous gardez la main sur ce qui est
              partagé - <Link className="underline hover:text-[#55565d]" to="/centre-de-confidentialites">détails de confidentialité</Link>.
            </p>

            <p className="mt-[var(--auth-gap)] text-center text-sm text-[#777984]">
              {signup ? 'Vous avez déjà un compte ? ' : 'Pas encore de compte ? '}
              <Link
                className="border-b border-[#8a8a90] pb-0.5 text-[#4c4c54] transition-colors hover:border-[#3f3f45] hover:text-[#3f3f45]"
                to={signup ? '/login' : '/login?mode=inscription'}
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
