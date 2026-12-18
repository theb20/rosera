import { Link } from 'react-router-dom'
import { ChevronLeft, Lock } from 'lucide-react'
import CheckoutStepper from '../cart/CheckoutStepper'
import { FOCUS } from '../cart/tokens'
import { ROUTES } from '../../routes'
import type { ReactNode } from 'react'
import Logo from '../Logo'

/**
 * Habillage du tunnel de commande.
 *
 * Ni navigation de boutique, ni recherche, ni bandeau promotionnel : une fois
 * le panier validé, chaque lien vers le catalogue est une sortie de route.
 * Restent le nom de la maison — qui ramène à l’accueil, le seul départ
 * volontaire — l’avancement, et le retour à l’étape précédente.
 */
export default function CheckoutShell({
  step,
  errorStep,
  back,
  backLabel,
  children,
}: {
  step: 2 | 3
  errorStep?: 1 | 2 | 3
  /** Étape précédente. Absente : aucun retour n’est proposé. */
  back?: string
  backLabel?: string
  children: ReactNode
}) {
  return (
    <div className="min-h-screen bg-page-gris font-grotesk">
      <header className="border-b border-[#f5f5f6] bg-white">
        <div className="mx-auto flex w-full max-w-[1320px] flex-wrap items-center justify-between gap-5 px-5 py-5 md:px-8">
          <Link to={ROUTES.home} aria-label="Retour à l’accueil" className={`inline-flex ${FOCUS}`}>
            <Logo variant="wordmark" tone="rose" size={56} mobileSize={46} asLink={false} priority />
          </Link>
          <CheckoutStepper current={step} errorStep={errorStep} />
          <p className="flex items-center gap-1.5 text-[12px] text-texte-gris max-lg:hidden">
            <Lock size={13} strokeWidth={1.8} aria-hidden="true" />
            Commande sécurisée
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1320px] px-5 pb-32 pt-6 md:px-8 lg:pb-16">
        {back && (
          <Link
            to={back}
            className={`mb-5 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] text-texte-gris underline-offset-4 transition-colors duration-150 hover:text-black hover:underline ${FOCUS}`}
          >
            <ChevronLeft size={15} strokeWidth={1.8} aria-hidden="true" />
            {backLabel ?? 'Retour'}
          </Link>
        )}
        {children}
      </div>
    </div>
  )
}
