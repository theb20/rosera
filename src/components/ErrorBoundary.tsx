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

    return (
      <div className="grid min-h-[70vh] place-items-center px-6 text-center">
        <div>
          <h1 className="font-display text-[32px] text-[#3f3f45]">Une erreur est survenue</h1>
          <p className="mt-3 text-sm text-[#777984]">
            La page n’a pas pu s’afficher. Vous pouvez la recharger.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-7 h-12 rounded-lg bg-[#1b1b1f] px-8 text-sm text-white transition-colors hover:bg-[#3c3c44]"
          >
            Recharger la page
          </button>
          {import.meta.env.DEV && (
            <pre className="mx-auto mt-8 max-w-[640px] overflow-auto rounded-lg bg-[#faf7f5] p-4 text-left text-xs text-[#8b0a1a]">
              {error.message}
            </pre>
          )}
        </div>
      </div>
    )
  }
}
