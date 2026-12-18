import { Link } from 'react-router-dom'
import { ROUTES } from '../../routes'
import { FOCUS } from './tokens'

/**
 * Parcours d’achat en trois temps.
 *
 * Les étapes déjà franchies sont cliquables : revenir corriger une adresse
 * depuis la page de paiement est le premier réflexe, et l’interdire pousse à
 * utiliser le bouton « précédent » du navigateur — qui, lui, ne garantit
 * rien. Les étapes suivantes restent inertes : on n’y accède qu’en validant
 * celle où l’on est.
 */
const STEPS = [
  { label: 'Panier', path: ROUTES.cart },
  { label: 'Livraison', path: ROUTES.checkoutShipping },
  { label: 'Paiement', path: ROUTES.checkoutPayment },
] as const

export default function CheckoutStepper({
  current = 1,
  errorStep,
}: {
  current?: 1 | 2 | 3
  errorStep?: 1 | 2 | 3
}) {
  return (
    <ol className="flex items-center gap-5 max-md:gap-3">
      {STEPS.map(({ label, path }, index) => {
        const step = index + 1
        const active = step === current
        const done = step < current
        const hasError = step === errorStep

        const bullet = (
          <>
            <span
              aria-hidden="true"
              className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full text-[13px] font-medium ${
                hasError ? 'bg-[#b11c47] text-white' : active ? 'bg-accent text-white' : done ? 'bg-black text-white' : 'bg-carte-gris text-texte-gris'
              }`}
            >
              {hasError ? '!' : step}
            </span>
            <span
              className={`text-[13px] ${active ? 'font-medium text-black' : done ? 'text-black' : 'text-texte-gris'} max-md:hidden`}
            >
              {label}
            </span>
            {hasError && <span className="text-[11px] font-medium text-[#b11c47]">À corriger</span>}
          </>
        )

        return (
          <li key={label} aria-current={active ? 'step' : undefined} className="flex items-center gap-2.5">
            {done ? (
              <Link
                to={path}
                className={`flex items-center gap-2.5 underline-offset-4 hover:underline ${FOCUS}`}
              >
                {bullet}
                <span className="sr-only">Étape terminée, revenir</span>
              </Link>
            ) : (
              <>
                {bullet}
                {active && (
                  <span className="sr-only">
                    {hasError ? 'Étape en cours, des corrections sont nécessaires.' : 'Étape en cours'}
                  </span>
                )}
              </>
            )}
          </li>
        )
      })}
    </ol>
  )
}
