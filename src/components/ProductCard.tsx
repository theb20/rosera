import { Link } from 'react-router-dom'
import type { Product } from '../data/products'
import { formatPrice } from '../config'
import { useCart } from '../context/CartContext'
import Card from './Card'
import ProductVisual from './ProductVisual'
import StarRating from './StarRating'

export default function ProductCard({ product }: { product: Product }) {
  const { add } = useCart()
  const href = `/produit/${product.id}`

  return (
    <Card
      className="group shrink-0 basis-[calc((100%-36px)/4)] snap-start bg-white max-md:basis-[68%] min-w-[205px]"
      mediaClassName="bg-[#f7f7f6]"
      media={
        <Link to={href} className="block" aria-label={`Voir ${product.name}`}>
          <ProductVisual product={product} className="aspect-[1.16/1] transition-transform duration-300 group-hover:scale-[1.03]" />
        </Link>
      }
      mediaOverlay={
        <>
          <div className="absolute left-2 top-2 flex flex-col gap-1">
            
          </div>
          <Link
            to={href}
            className="absolute bottom-2 left-2 right-2 translate-y-2 bg-white/95 px-3 py-2 text-center text-xs opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100 focus:translate-y-0 focus:opacity-100"
          >
            Voir le produit
          </Link>
        </>
      }
      bodyClassName="px-2.5 pb-3 pt-3"
    >
      <p className="mb-1.5  text-[17px] font-normal text-[#5e5e65]">{product.brand}</p>

      <Link to={href} className="line-clamp-2 zeyada min-h-[38px] font-display text-xl leading-snug text-[#777984] hover:underline">{product.name}</Link>

      <div className="mt-2 flex items-baseline gap-2 text-sm font-medium text-[#4c4c53]">
        <span className={product.oldPrice ? 'text-rose-fonce' : ''}>{formatPrice(product.price)}</span>
        {product.oldPrice && <span className="text-xs font-normal text-neutral-500 line-through">{formatPrice(product.oldPrice)}</span>}
      </div>

      <StarRating rating={product.rating} reviews={product.reviews} />

      <button
        onClick={() => add(product.id, product.shades?.[0])}
        className="mt-2.5 h-9 w-full border border-[#d5d4d2] text-[10px] font-medium uppercase tracking-[.08em] text-[#62636b] transition hover:bg-[#42434a] hover:text-white"
        type="button"
      >
        Ajouter au panier
      </button>
    </Card>
  )
}
