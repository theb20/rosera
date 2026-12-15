import type { CSSProperties, ElementType, ReactNode } from 'react'
import { Link } from 'react-router-dom'

/**
 * Carte générique du site : un visuel, puis un bloc de texte.
 *
 * Les trois usages couverts aujourd’hui :
 *  - carte éditoriale entièrement cliquable (`to` renseigné) ;
 *  - carte avec son propre lien d’action (`action` + `actionTo`) ;
 *  - carte produit, qui passe son corps par `children`.
 */

export type CardProps = {
  /** Rend la carte entièrement cliquable. Sans lui, la carte est un `<article>`. */
  to?: string
  /** Libellé accessible du lien, quand le titre ne suffit pas. */
  ariaLabel?: string

  /** Visuel de la carte (image, dégradé, composant). */
  media?: ReactNode
  /** Classes du cadre du visuel : rapport d’image, fond, arrondi. */
  mediaClassName?: string
  /** Contenu superposé au visuel : badges, étiquettes, survol. */
  mediaOverlay?: ReactNode

  title?: ReactNode
  /** Niveau de titre. À choisir selon la structure de la page, pas selon la taille. */
  titleAs?: ElementType
  titleClassName?: string

  copy?: ReactNode
  copyClassName?: string

  /** Libellé de l’action soulignée en bas de carte. */
  action?: ReactNode
  /** Destination de l’action. Omise dans une carte déjà cliquable : on
   *  n’imbrique pas un lien dans un lien, ce que le HTML interdit. */
  actionTo?: string
  actionClassName?: string

  /** Contenu libre ajouté sous le texte (prix, note, bouton…). */
  children?: ReactNode

  className?: string
  /** Styles en ligne de l’enveloppe : délai d’animation, variables CSS… */
  style?: CSSProperties
  /** Classes du bloc de texte : utile pour les retraits latéraux. */
  bodyClassName?: string
}

const TITLE_BASE = 'font-display font-normal text-[#57575e]'
const COPY_BASE = 'leading-relaxed text-[#777984]'
const ACTION_BASE =
  'inline-block border-b border-[#64646a] pb-1 uppercase text-[#58585e]'

export default function Card({
  to,
  ariaLabel,
  media,
  mediaClassName = '',
  mediaOverlay,
  title,
  titleAs: Title = 'h3',
  titleClassName = 'mt-4 text-[21px]',
  copy,
  copyClassName = 'mt-1 text-[13px]',
  action,
  actionTo,
  actionClassName = 'mt-3 text-[10px] tracking-[.1em]',
  children,
  className = '',
  style,
  bodyClassName = '',
}: CardProps) {
  const body = (
    <>
      {media !== undefined && (
        <div className={`relative overflow-hidden ${mediaClassName}`}>
          {media}
          {mediaOverlay}
        </div>
      )}
      {(title || copy || action || children) && (
        <div className={bodyClassName}>
          {title && <Title className={`${TITLE_BASE} ${titleClassName}`}>{title}</Title>}
          {copy && <p className={`${COPY_BASE} ${copyClassName}`}>{copy}</p>}
          {children}
          {action &&
            (actionTo && !to ? (
              <Link className={`${ACTION_BASE} ${actionClassName}`} to={actionTo}>
                {action}
              </Link>
            ) : (
              // Dans une carte cliquable, l’action n’est qu’un repère visuel :
              // le lien englobant porte déjà la navigation.
              <span className={`${ACTION_BASE} ${actionClassName}`}>{action}</span>
            ))}
        </div>
      )}
    </>
  )

  if (to) {
    return (
      <Link className={`block min-w-0 ${className}`} style={style} to={to} aria-label={ariaLabel}>
        {body}
      </Link>
    )
  }

  return <article className={`min-w-0 ${className}`} style={style}>{body}</article>
}

/**
 * Flacon décoratif des cartes éditoriales, en attendant de vraies photos.
 * `cap` ajoute le bouchon, présent sur la seule sélection festive.
 */
export function CardBottle({
  className = '',
  cap = false,
}: {
  className?: string
  cap?: boolean
}) {
  return (
    <span
      className={`relative z-10 border bg-gradient-to-r shadow-xl ${className} ${
        cap
          ? 'before:absolute before:-top-[17%] before:left-[30%] before:h-[18%] before:w-[40%] before:bg-gradient-to-r before:from-amber-700 before:via-amber-200 before:to-amber-700'
          : ''
      }`}
    />
  )
}
