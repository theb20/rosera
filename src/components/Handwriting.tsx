import { useEffect, useRef, useState } from 'react'
import type { ElementType, ReactNode } from 'react'

/**
 * Révèle un texte de gauche à droite, comme tracé à la main.
 *
 * Le principe : un `clip-path` qui découvre progressivement la ligne. Avec une
 * police cursive, dont les lettres se touchent, l’œil lit le mouvement comme
 * une plume qui avance — là où une apparition en fondu ne dirait rien.
 *
 * Le texte reste entier dans le DOM : il est masqué visuellement, jamais
 * découpé ni reconstruit lettre par lettre. Les lecteurs d’écran le lisent
 * d’une traite, et il est sélectionnable dès le départ.
 */
export default function Handwriting({
  children,
  as: Tag = 'span',
  className = '',
  /** Durée du tracé. */
  duration = 2400,
  /** Attente avant que la plume ne démarre. */
  delay = 0,
  /** Passe à `true` pour lancer le tracé. Reste à `false` tant qu’il doit attendre. */
  play = true,
}: {
  children: ReactNode
  as?: ElementType
  className?: string
  duration?: number
  delay?: number
  play?: boolean
}) {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  // Première frame montée à l’état masqué : sans elle, le navigateur regroupe
  // les deux états et n’a aucune transition à jouer.
  const [armed, setArmed] = useState(false)
  const frame = useRef<number | null>(null)

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!play) return
    frame.current = requestAnimationFrame(() => setArmed(true))
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    }
  }, [play])

  const drawn = reduced || (play && armed)

  return (
    <Tag
      className={className}
      style={{
        display: 'inline-block',
        // Les débords verticaux (hampes, jambages, fioritures) ne doivent pas
        // être rognés : seul le bord droit avance.
        clipPath: drawn ? 'inset(-25% -8% -25% 0%)' : 'inset(-25% 100% -25% 0%)',
        transition: reduced ? 'none' : `clip-path ${duration}ms cubic-bezier(.33,.08,.25,1) ${delay}ms`,
      }}
    >
      {children}
    </Tag>
  )
}
