import { useState } from 'react'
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
  const images = product.images ?? []
  const [active, setActive] = useState(0)

  const frame = 'relative aspect-[4/5] w-full overflow-hidden bg-[#f4f2f0]'

  return (
    <div className="flex gap-4 max-md:flex-col-reverse">
      {images.length > 1 && (
        <ul className="flex shrink-0 gap-3 max-md:overflow-x-auto md:w-[72px] md:flex-col">
          {images.map((src, position) => (
            <li key={`${position}-${src}`}>
              <button
                type="button"
                onClick={() => setActive(position)}
                aria-label={`Photo ${position + 1} sur ${images.length}`}
                aria-current={position === active}
                className={`aspect-[4/5] w-[72px] overflow-hidden border transition-colors ${
                  position === active ? 'border-[#1b1b1f]' : 'border-[#e6e4e2] hover:border-[#b9b7b4]'
                }`}
              >
                <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="min-w-0 flex-1">
        <div className={frame}>
          {images.length > 0 ? (
            <img
              src={images[active] ?? images[0]}
              alt={`${product.name} — ${product.brand}`}
              /* La première photo est l’élément le plus visible de la page :
                 chargée tôt, elle décide du ressenti de vitesse. */
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <ProductVisual product={product} className="h-full w-full" />
          )}

          {product.oldPrice && (
            <span className="absolute left-4 top-4 bg-[#1b1b1f] px-3 py-1 text-[10px] uppercase tracking-[.14em] text-white">
              Promo
            </span>
          )}
          {product.isNew && !product.oldPrice && (
            <span className="absolute left-4 top-4 border border-[#1b1b1f] bg-white/90 px-3 py-1 text-[10px] uppercase tracking-[.14em] text-[#1b1b1f]">
              Nouveauté
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
