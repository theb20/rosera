import { Fragment, useEffect, useState } from 'react'

/** Décalage entre deux mots, en millisecondes. */
const STAGGER = 70
/** Durée d’une demi-bascule, à garder d’accord avec flipTextOut/In dans index.css. */
const HALF = 310

/**
 * Texte qui se retourne mot par mot pour passer d’un message au suivant.
 *
 * Chaque mot bascule avec un léger retard sur le précédent : la phrase se
 * retourne comme un volet qui s’ouvre, et non d’un bloc. Le texte est échangé
 * quand tous les mots sont de profil, donc hors de vue.
 */
export default function FlipText({
  messages,
  interval = 3600,
  className = '',
  wordClassName = '',
}: {
  messages: string[]
  /** Temps d’affichage d’un message, en millisecondes. */
  interval?: number
  /** Classes de la phrase entière : police, taille, graisse. */
  className?: string
  /**
   * Classes de CHAQUE mot. C’est ici que vont les effets peints sur le texte
   * — un dégradé en `background-clip: text`, par exemple. Posé sur la phrase,
   * il ne s’afficherait pas : chaque mot est animé, donc transformé, et une
   * transformation isole l’élément du fond découpé par son parent.
   */
  wordClassName?: string
}) {
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState<'idle' | 'out' | 'in'>('idle')

  const words = messages[index].split(' ')

  useEffect(() => {
    if (messages.length < 2) return
    // Mouvement réduit : les messages se succèdent sans basculer.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const timers: number[] = []
    const cycle = window.setInterval(() => {
      if (reduced) {
        setIndex((current) => (current + 1) % messages.length)
        return
      }
      // Le dernier mot part le dernier : la sortie dure jusqu’à son retard.
      const longest = STAGGER * (messages[index].split(' ').length - 1)
      setPhase('out')
      timers.push(
        window.setTimeout(() => {
          setIndex((current) => (current + 1) % messages.length)
          setPhase('in')
        }, HALF + longest),
        window.setTimeout(() => setPhase('idle'), HALF * 2 + longest * 2),
      )
    }, interval)

    return () => {
      window.clearInterval(cycle)
      timers.forEach(window.clearTimeout)
    }
  }, [messages, interval, index])

  return (
    // aria-live sur la phrase entière : les mots sont annoncés ensemble, et
    // non un par un à mesure qu’ils basculent.
    <span aria-live="polite" className={`flip-text-stage inline-block ${className}`}>
      {words.map((word, position) => (
        <Fragment key={`${index}-${position}`}>
          <span
            className={`flip-text inline-block ${wordClassName} ${
              phase === 'out' ? 'flip-text-out' : phase === 'in' ? 'flip-text-in' : ''
            }`}
            style={{ animationDelay: `${position * STAGGER}ms` }}
          >
            {word}
          </span>
          {/* Espace réel entre les mots : des inline-block collés se
              toucheraient, et la phrase serait illisible. */}
          {position < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </span>
  )
}
