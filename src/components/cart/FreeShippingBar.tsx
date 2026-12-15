import { useEffect, useState } from 'react'
import { formatPrice } from '../../config'
import { freeShippingProgress } from '../../lib/cartService'

/**
 * Avancement vers la livraison offerte.
 *
 * Une phrase et un filet qui se remplit en noir — pas de couleur, pas
 * d’arrondi. La largeur est animée en CSS : la première image est rendue à
 * zéro, sans quoi le navigateur regrouperait les deux états et n’aurait
 * aucune transition à jouer.
 */
export default function FreeShippingBar({ subtotal, remaining }: { subtotal: number; remaining: number }) {
  const target = freeShippingProgress(subtotal)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const frame = requestAnimationFrame(() => setWidth(target))
    return () => cancelAnimationFrame(frame)
  }, [target])

  return (
    <div>
      <p className="text-[11px] uppercase tracking-grotesk text-black" aria-live="polite">
        {remaining <= 0 ? 'Livraison offerte' : `Plus que ${formatPrice(remaining)} pour la livraison offerte`}
      </p>
      <div className="mt-2 h-px w-full bg-black/15">
        <div
          className="h-px bg-black transition-[width] duration-150 ease-linear motion-reduce:transition-none"
          style={{ width: `${width * 100}%` }}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(target * 100)}
          aria-label="Progression vers la livraison offerte"
        />
      </div>
    </div>
  )
}
