import type { ReactNode } from 'react'
import { CARD, CARD_BODY, CARD_HEAD, CARD_TITLE, MUTED } from './tokens'

/**
 * Carte de console.
 *
 * Sans `title`, pas d’entête : un intitulé posé par habitude au-dessus
 * d’un tableau qui se lit seul n’ajoute qu’une ligne à parcourir.
 *
 * `flush` retire les marges intérieures — ce qu’il faut pour un tableau,
 * qui apporte les siennes par cellule.
 */
export default function Card({
  title,
  subtitle,
  action,
  flush = false,
  className = '',
  children,
}: {
  title?: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  flush?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`${CARD} ${className}`}>
      {(title || action) && (
        <header className={CARD_HEAD}>
          <div className="min-w-0">
            {title && <h2 className={CARD_TITLE}>{title}</h2>}
            {subtitle && <p className={`${MUTED} mt-0.5`}>{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={flush ? '' : CARD_BODY}>{children}</div>
    </section>
  )
}
