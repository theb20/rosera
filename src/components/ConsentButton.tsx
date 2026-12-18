import { useEffect, useState } from 'react'
import { CONSENT_EVENT, readConsent, reopenConsent, type Consent } from '../lib/consent'

/**
 * Bouton qui rouvre la fenêtre de consentement, avec l’état du choix en cours.
 *
 * Rappeler ce qui est autorisé aujourd’hui évite d’avoir à ouvrir la fenêtre
 * pour le savoir — et montre que le réglage a bien été retenu.
 */
export default function ConsentButton() {
  const [consent, setConsent] = useState<Consent | null>(null)

  useEffect(() => {
    setConsent(readConsent())
    const suivre = (e: Event) => setConsent((e as CustomEvent<Consent | null>).detail ?? null)
    window.addEventListener(CONSENT_EVENT, suivre)
    return () => window.removeEventListener(CONSENT_EVENT, suivre)
  }, [])

  const resume = !consent
    ? 'Vous n’avez pas encore répondu.'
    : consent.personnalisation && consent.audience
      ? 'Vous avez tout autorisé.'
      : !consent.personnalisation && !consent.audience
        ? 'Vous avez refusé tout ce qui pouvait l’être.'
        : `Autorisé : ${consent.personnalisation ? 'personnalisation' : 'mesure d’audience'} seulement.`

  return (
    <div className="mt-6 bg-[#f7f5f3] px-6 py-5">
      <p className="text-[15px] leading-[1.6] text-[#2a2a2e]">{resume}</p>
      <button
        type="button"
        onClick={reopenConsent}
        className="mt-4 h-12 bg-[#111113] px-7 text-[13px] uppercase tracking-[.1em] text-white transition-opacity hover:opacity-80"
      >
        Modifier mes choix
      </button>
    </div>
  )
}
