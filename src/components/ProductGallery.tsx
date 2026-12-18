import { useEffect, useMemo, useState } from 'react'
import type { Product } from '../data/products'
import ProductVisual from './ProductVisual'

/**
 * Galerie de la fiche produit.
 *
 * Les vignettes n’apparaissent qu’à partir de deux photos : une colonne de
 * vignettes sous une seule image ne fait qu’annoncer un choix qui n’existe pas.
 * Sans photo du tout, le visuel provisoire tient la place sans mentir sur le
 * contenu.
 */
export default function ProductGallery({ product }: { product: Product }) {
  const images = useMemo(
    () => product.images?.filter((source) => source.trim() && !source.includes('/flyers/')) ?? [],
    [product.images],
  )
  const [active, setActive] = useState(0)
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set())
  const availableImages = images.filter((source) => !failedImages.has(source))
  const activeIndex = Math.max(0, Math.min(active, availableImages.length - 1))
  const activeImage = availableImages[activeIndex]

  useEffect(() => {
    setActive(0)
    setFailedImages(new Set())
  }, [product.id, images])

  function markImageFailed(source: string) {
    setFailedImages((current) => new Set(current).add(source))
  }

  const frame = 'relative aspect-[4/5] w-full overflow-hidden bg-[#f7f5f3]'

  return (
    <div className="flex gap-4 max-md:flex-col-reverse">
      {availableImages.length > 1 && (
        <ul className="flex shrink-0 gap-3 max-md:overflow-x-auto md:w-[72px] md:flex-col">
          {availableImages.map((src, position) => (
            <li key={`${position}-${src}`}>
              <button
                type="button"
                onClick={() => setActive(position)}
                aria-label={`Photo ${position + 1} sur ${availableImages.length}`}
                aria-current={position === activeIndex}
                className={`aspect-[4/5] w-[72px] overflow-hidden border transition-colors ${
                  position === active ? 'border-[#111113]' : 'border-[#f5f5f6] hover:border-[#d9d9de]'
                }`}
              >
                <img
                  src={src}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                  onError={() => markImageFailed(src)}
                />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="min-w-0 flex-1">
        <div className={frame}>
          {activeImage ? (
            <img
              src={activeImage}
              alt={`${product.name} — ${product.brand}`}
              /* La première photo est l’élément le plus visible de la page :
                 chargée tôt, elle décide du ressenti de vitesse. */
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="h-full w-full object-cover"
              onError={() => markImageFailed(activeImage)}
            />
          ) : (
            <ProductVisual product={{ ...product, images: [] }} className="h-full w-full" />
          )}

          {product.oldPrice && (
            <span className="absolute left-4 top-4 bg-[#111113] px-3 py-1 text-[10px] uppercase tracking-[.14em] text-white">
              Promo
            </span>
          )}
          {product.isNew && !product.oldPrice && (
            <span className="absolute left-4 top-4 border border-[#111113] bg-white/90 px-3 py-1 text-[10px] uppercase tracking-[.14em] text-[#111113]">
              Nouveauté
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
