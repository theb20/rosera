import type { Product } from '../../data/products'

/**
 * Visuel d’un article.
 *
 * Ratio 2:3, pleine largeur, fond neutre quand aucune photographie n’existe.
 * Les fichiers de `public/imgs/flyers/` restent écartés : ils montrent des
 * produits d’autres marques, et un panier n’est pas un endroit où l’on peut
 * se permettre cette confusion.
 */
export default function ProductThumb({ product, className = '' }: { product: Product; className?: string }) {
  const photo = product.images?.find((src) => !src.includes('/flyers/'))
  if (!photo) return <span aria-hidden="true" className={`block aspect-[2/3] w-full bg-carte-gris ${className}`} />
  return <img src={photo} alt="" loading="lazy" className={`block aspect-[2/3] w-full object-cover ${className}`} />
}
