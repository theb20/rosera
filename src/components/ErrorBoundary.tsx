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
          <h1 className="font-display text-[32px] text-[#2a2a2e]">Une erreur est survenue</h1>
          <p className="mt-3 text-sm text-[#6b6b73]">
            La page n’a pas pu s’afficher. Vous pouvez la recharger.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-7 h-12 rounded-lg bg-[#111113] px-8 text-sm text-white transition-colors hover:bg-[#2a2a2e]"
          >
            Recharger la page
          </button>
          {import.meta.env.DEV && (
            <pre className="mx-auto mt-8 max-w-[640px] overflow-auto rounded-lg bg-[#f7f5f3] p-4 text-left text-xs text-[#b11c47]">
              {error.message}
            </pre>
          )}
        </div>
      </div>
    )
  }
}
