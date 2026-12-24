import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

/**
 * Dernier filet : une erreur de rendu non interceptée démonte tout l’arbre
 * React et laisse une page blanche, sans rien dire à personne. Ici elle est
 * attrapée, affichée lisiblement, et consignée dans la console.
 *
 * Classe et non fonction : React n’expose `componentDidCatch` qu’aux classes.
 */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erreur de rendu non interceptée :', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    /*
    Même habillage que `public/500.html`, et pour la même raison : une
    panne ne doit pas ressembler à un autre site. Les deux écrans se
    répondent, l'un servi par l'hébergeur, l'autre par l'application.

    Des ancres plutôt que des `Link` : cet écran s'affiche justement
    quand l'arbre React a cédé, et le routeur peut être ce qui a cédé.
    Une ancre, elle, marche toujours.
    */
    return (
      <div className="relative isolate grid min-h-screen place-items-center overflow-hidden bg-[#66002c] px-6 py-10 text-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: "url('/imgs/flyers/card9.png')" }}
        />
        {/* Plus sombre au centre, là où le texte se pose. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10"
          style={{
            background:
              'radial-gradient(62% 58% at 50% 50%, rgba(0,0,0,.78), rgba(0,0,0,.5) 72%), rgba(0,0,0,.32)',
          }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-1/2 select-none text-[clamp(220px,34vw,460px)] font-semibold leading-none tracking-[-0.03em] text-white/[.07]"
        >
          500
        </span>

        <div className="max-w-[480px]">
          <p className="text-[clamp(34px,7vw,54px)] font-semibold uppercase leading-none tracking-[.18em] text-white">
            rosera
            <span className="mt-1.5 block text-[11px] font-medium tracking-[.42em] text-white/75">beauty</span>
          </p>

          <h1 className="mt-7 text-[clamp(19px,3.4vw,24px)] font-semibold tracking-[-0.01em] text-white">
            Une erreur est survenue
          </h1>
          <p className="mx-auto mt-3 max-w-[420px] text-[14px] leading-relaxed text-white/90">
            La page n’a pas pu s’afficher. L’incident vient de chez nous, pas de vous : rien n’a été perdu,
            et votre panier est intact. Réessayez dans un instant.
          </p>

          <div className="mt-8 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-[2px] border border-white bg-white px-6.5 py-3.5 text-[13px] font-semibold uppercase tracking-[.06em] text-[#111113] transition-colors hover:bg-creme"
            >
              Recharger la page
            </button>
            <a
              href="/"
              className="rounded-[2px] border border-white/45 px-6.5 py-3.5 text-[13px] font-semibold uppercase tracking-[.06em] text-white transition-colors hover:bg-white/12"
            >
              Retour à l’accueil
            </a>
          </div>

          <p className="mt-6 text-[12px] text-white/70">
            Si cela se reproduit, écrivez-nous en précisant ce que vous tentiez de faire.
          </p>

          {import.meta.env.DEV && (
            <pre className="mx-auto mt-8 max-w-[640px] overflow-auto rounded-lg bg-black/45 p-4 text-left text-xs text-[#ffb3c4]">
              {error.message}
            </pre>
          )}
        </div>
      </div>
    )
  }
}
