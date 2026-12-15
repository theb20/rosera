import { useEffect, useState } from 'react'
import { ArrowUp, MessageCircle } from 'lucide-react'
import { FOCUS } from './tokens'

/**
 * Outils flottants.
 *
 * Trois aides, et pas une de plus : rejoindre les suggestions, rejoindre
 * l’aide, revenir en haut. Chacune mène à un endroit réel de la page — une
 * bulle de conversation qui n’ouvre aucune conversation serait un décor.
 *
 * Le bouton de retour en haut n’apparaît qu’une fois la page dépassée d’un
 * écran : avant, il n’a rien à proposer.
 */
export default function FloatingTools({ suggestionsId, helpId }: { suggestionsId: string; helpId: string }) {
  const [show, setShow] = useState(false)

  useEffect(() => {
    const onScroll = () => setShow(window.scrollY > window.innerHeight)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const goTo = (id: string) => {
    const target = document.getElementById(id)
    if (!target) return
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <>
      {/* Onglet vertical, collé au bord droit. */}
      <button
        type="button"
        onClick={() => goTo(suggestionsId)}
        className={`fixed right-0 top-1/2 z-30 hidden -translate-y-1/2 rounded-l-[4px] bg-black px-2.5 py-5 text-[12px] tracking-grotesk text-white transition-opacity duration-150 hover:opacity-80 lg:block ${FOCUS}`}
        style={{ writingMode: 'vertical-rl' }}
      >
        Des suggestions ?
      </button>

      <div className="fixed bottom-6 right-5 z-30 flex flex-col items-center gap-3 max-lg:bottom-24">
        {show && (
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Revenir en haut de la page"
            className={`grid h-11 w-11 place-items-center rounded-[4px] bg-black text-white transition-opacity duration-150 hover:opacity-80 ${FOCUS}`}
          >
            <ArrowUp size={18} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={() => goTo(helpId)}
          aria-label="Aller à la section d’aide"
          className={`grid h-12 w-12 place-items-center rounded-full bg-white text-black shadow-[0_4px_18px_rgba(0,0,0,.14)] transition-opacity duration-150 hover:opacity-80 ${FOCUS}`}
        >
          <MessageCircle size={20} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
    </>
  )
}
