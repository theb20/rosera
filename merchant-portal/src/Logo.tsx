import { SHOP } from './config'
import { LOGO_WORDMARK_SRC, LOGO_WORDMARK_STATIC_SRC } from './logoAssets'
import ResponsiveImage from './ResponsiveImage'

/** Le symbole de marque livré avec le package favicon. */
export const LOGO_SRC = {
  dark: '/android-chrome-192x192.png',
  light: '/android-chrome-192x192.png',
} as const

type LogoVariant = 'mark' | 'wordmark' | 'full'
export type LogoTone = keyof typeof LOGO_SRC | 'rose'

export type LogoProps = {
  /** mark = le symbole seul (défaut), wordmark = le nom seul, full = symbole + nom. */
  variant?: LogoVariant
  /** Couleur du mot-symbole : dark = noir, light = blanc, rose = bordeaux ROSERA. */
  tone?: LogoTone
  /** Hauteur du symbole en px. Le mot-symbole suit proportionnellement. */
  size?: number
  /** Hauteur du symbole sur petit écran. Par défaut, `size`. */
  mobileSize?: number
  /** Lien vers l’accueil (défaut). `false` pour un logo décoratif. */
  asLink?: boolean
  /** À activer pour le logo au-dessus de la ligne de flottaison (header, hero). */
  priority?: boolean
  className?: string
  onClick?: () => void
}

function LogoAsset({
  src,
  width,
  height,
  className,
  tone,
  priority,
  wordmark = false,
}: {
  src: string
  width: number
  height: number
  className: string
  tone: LogoTone
  priority: boolean
  wordmark?: boolean
}) {
  if (tone === 'rose' && wordmark) {
    const ratio = wordmark ? (width / height) * 0.58 : 1
    return (
      <span
        aria-hidden="true"
        className={className}
        style={{
          width: wordmark ? `calc(var(--logo-size) * ${ratio})` : undefined,
          backgroundColor: '#66002C',
          maskImage: `url("${LOGO_WORDMARK_STATIC_SRC}")`,
          maskRepeat: 'no-repeat',
          maskPosition: 'center',
          maskSize: 'contain',
          WebkitMaskImage: `url("${LOGO_WORDMARK_STATIC_SRC}")`,
          WebkitMaskRepeat: 'no-repeat',
          WebkitMaskPosition: 'center',
          WebkitMaskSize: 'contain',
        }}
      />
    )
  }

  return (
    <ResponsiveImage
      src={src}
      alt=""
      aria-hidden="true"
      width={width}
      height={height}
      sizes="(min-width: 768px) 180px, 150px"
      className={`${className} ${wordmark ? (tone === 'light' ? 'brightness-0 invert' : tone === 'dark' ? 'brightness-0' : '') : ''}`}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : 'auto'}
      draggable={false}
    />
  )
}

export default function Logo({
  variant = 'mark',
  tone = 'dark',
  size = 52,
  mobileSize = size,
  asLink = true,
  priority = false,
  className = '',
  onClick,
}: LogoProps) {
  const mark = (
    <LogoAsset
      src={tone === 'light' ? LOGO_SRC.light : LOGO_SRC.dark}
      width={size}
      height={size}
      className="block h-[var(--logo-size)] w-[var(--logo-size)] shrink-0 object-contain"
      tone={tone}
      priority={priority}
    />
  )

  const wordmark = (
    <LogoAsset
      src={LOGO_WORDMARK_SRC}
      width={1917}
      height={366}
      className="block h-[calc(var(--logo-size)*.58)] w-auto shrink-0 object-contain"
      tone={tone}
      priority={priority}
      wordmark
    />
  )

  const content = (
    <>
      {variant !== 'wordmark' && mark}
      {variant !== 'mark' && wordmark}
    </>
  )

  const base = `logo-composant inline-flex shrink-0 items-center gap-2.5 ${className}`
  const style = {
    '--logo-size-base': `${size}px`,
    '--logo-size-mobile': `${mobileSize}px`,
  } as React.CSSProperties

  if (!asLink) {
    return (
      <span className={base} style={style} role="img" aria-label={SHOP.name} onClick={onClick}>
        {content}
      </span>
    )
  }

  // Le portail marchand n'a pas de routeur : une ancre ordinaire suffit, et
  // elle évite de charger react-router-dom depuis le node_modules racine —
  // ce qui amenait une seconde copie de React et cassait les hooks.
  return (
    <a href="/" className={base} style={style} aria-label={SHOP.name} onClick={onClick}>
      {content}
    </a>
  )
}
