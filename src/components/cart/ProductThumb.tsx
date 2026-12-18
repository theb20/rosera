import type { Product } from '../../data/products'
import ProductVisual from '../ProductVisual'

/** Miniature du panier, avec le même repli sûr que les cartes catalogue. */
export default function ProductThumb({ product, className = '' }: { product: Product; className?: string }) {
  return <ProductVisual product={product} className={`aspect-[2/3] w-full ${className}`} />
}
