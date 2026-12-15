import type { Product } from '../data/products'

// Visuel provisoire en dégradé : remplace par <img src={product.image} /> quand tu auras les photos
export default function ProductVisual({ product, className = '' }: { product: Product; className?: string }) {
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
