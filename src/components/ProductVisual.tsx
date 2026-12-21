import { useEffect, useState } from 'react'
import type { Product } from '../data/products'

function shopifySourceSet(source: string): string | undefined {
  try {
    const url = new URL(source)
    if (!url.pathname.includes('/cdn/shop/')) return undefined

    const maxWidth = Number(url.searchParams.get('width'))
    if (!Number.isInteger(maxWidth) || maxWidth < 1) return undefined

    const widths = [320, 480, 640, 800].filter((width) => width < maxWidth)
    widths.push(maxWidth)
    return [...new Set(widths)]
      .map((width) => {
        const candidate = new URL(url)
        candidate.searchParams.set('width', String(width))
        return `${candidate.toString()} ${width}w`
      })
      .join(', ')
  } catch {
    return undefined
  }
}

/**
 * Visuel d’un produit, pour les cartes et les carrousels.
 *
 * La photographie du catalogue si elle existe, le flacon dessiné sinon.
 *
 * Ce composant ne regardait pas `product.images` : il dessinait toujours le
 * flacon de substitution, y compris pour les références dûment
 * photographiées. Les photos n’apparaissaient que sur la fiche produit, qui
 * a sa propre galerie — d’où des cartes toutes identiques dans la boutique
 * alors que les images étaient bien saisies.
 *
 * Les fichiers de `public/imgs/flyers/` sont écartés, comme dans le panier :
 * ils montrent des produits d’autres maisons, et une carte qui les affiche
 * fait passer la référence d’un concurrent pour la nôtre.
 */
export default function ProductVisual({ product, className = '' }: { product: Product; className?: string }) {
  const photo = product.images?.find((src) => src && !src.includes('/flyers/'))
  /**
   * Une URL morte afficherait l’icône d’image brisée du navigateur, pire
   * que pas de photo du tout. On repasse alors au flacon dessiné.
   */
  const [cassee, setCassee] = useState(false)
  // Le catalogue arrive du serveur : une carte réutilisée pour un autre
  // produit doit retenter le chargement plutôt que rester en repli.
  useEffect(() => setCassee(false), [photo])

  if (photo && !cassee) {
    return (
      <img
        src={photo}
        srcSet={shopifySourceSet(photo)}
        sizes="(min-width: 1280px) 260px, (min-width: 768px) 24vw, 68vw"
        alt=""
        width={990}
        height={990}
        loading="lazy"
        decoding="async"
        onError={() => setCassee(true)}
        // Ni hauteur ni ratio imposés ici : l’appelant les fixe (la carte
        // par son `aspect-[…]`, la galerie par `h-full`). Les imposer ferait
        // s’annuler les deux règles.
        className={`block w-full object-cover object-center ${className}`}
      />
    )
  }

  return (
    <div
      className={`relative isolate grid place-items-center overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <span className="relative z-10 h-[48%] w-1/4 rounded-lg border border-black/10 bg-gradient-to-r from-white/80 via-white/40 to-white/75 shadow-[7px_12px_22px_rgba(0,0,0,.11)] before:absolute before:-top-[12%] before:left-[28%] before:h-[13%] before:w-[44%] before:bg-gradient-to-r before:from-amber-700 before:via-amber-200 before:to-amber-700" />
      <span className="absolute bottom-[35%] z-20 max-w-[80%] overflow-hidden text-ellipsis whitespace-nowrap font-serif text-[7px] tracking-wide text-black/60">
        {product.brand}
      </span>
    </div>
  )
}
