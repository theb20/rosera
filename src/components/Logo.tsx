import { Link } from 'react-router-dom'
import { SHOP } from '../config'

/** Fichiers sources : public/imgs/logos/ */
export const LOGO_SRC = {
  dark: '/imgs/logos/logo-black-rosera.svg',
  light: '/imgs/logos/logo-white-rosera.svg',
} as const

type LogoVariant = 'mark' | 'wordmark' | 'full'
export type LogoTone = keyof typeof LOGO_SRC

const wordmarkTone: Record<LogoTone, string> = {
  dark: 'text-[#2a2a2e]',
  light: 'text-white',
}

export type LogoProps = {
  /** mark = le symbole seul (défaut), wordmark = le nom seul, full = symbole + nom. */
  variant?: LogoVariant
  /** dark = logo noir (fonds clairs), light = logo blanc (fonds sombres / photos). */
  tone?: LogoTone
  /** Hauteur du symbole en px. Le nom suit proportionnellement. */
  size?: number
  /** Lien vers l’accueil (défaut). `false` pour un logo décoratif. */
  asLink?: boolean
  /** À activer pour le logo au-dessus de la ligne de flottaison (header, hero). */
  priority?: boolean
  className?: string
  onClick?: () => void
}

export default function Logo({
  variant = 'mark',
  tone = 'dark',
  size = 52,
  asLink = true,
  priority = false,
  className = '',
  onClick,
}: LogoProps) {
  const mark = (
    <img
      src={LOGO_SRC[tone]}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="block h-[var(--logo-size)] w-[var(--logo-size)] shrink-0 object-contain"
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : 'auto'}
      draggable={false}
    />
  )

  const wordmark = (
    <span
      className={`whitespace-nowrap font-display text-[calc(var(--logo-size)*.38)] uppercase leading-none tracking-[.22em] ${wordmarkTone[tone]}`}
      aria-hidden="true"
    >
      {SHOP.name}
    </span>
  )

  const content = (
    <>
      {variant !== 'wordmark' && mark}
      {variant !== 'mark' && wordmark}
    </>
  )

  const base = `inline-flex shrink-0 items-center gap-2.5 ${className}`
  // Variable CSS : permet de surcharger la taille par breakpoint,
  // ex. <Logo className="max-md:[--logo-size:42px]" />
  const style = { '--logo-size': `${size}px` } as React.CSSProperties

  if (!asLink) {
    return (
      <span className={base} style={style} role="img" aria-label={SHOP.name} onClick={onClick}>
        {content}
      </span>
    )
  }

  return (
    <Link to="/" className={base} style={style} aria-label={SHOP.name} onClick={onClick}>
      {content}
    </Link>
  )
}
