import { Link } from 'react-router-dom'
import { getDefaultShadeProduct, getShadeProducts, type Product } from '../data/products'
import { formatPrice } from '../config'
import { useCart } from '../context/CartContext'
import Card from './Card'
import ProductVisual from './ProductVisual'
import StarRating from './StarRating'

export default function ProductCard({ product }: { product: Product }) {
  const { add } = useCart()
  const href = `/produit/${product.id}`
  const shadeProducts = getShadeProducts(product)
  const defaultProduct = getDefaultShadeProduct(product)
  const startingPrice = shadeProducts.length
    ? Math.min(...shadeProducts.map((shadeProduct) => shadeProduct.price))
    : product.price

  return (
    <Card
      className="group shrink-0 basis-[calc((100%-36px)/4)] snap-start bg-white max-md:basis-[68%] min-w-[205px]"
      mediaClassName="bg-[#f7f7f6]"
      media={
        <Link to={href} className="block" aria-label={`Voir ${product.name}`}>
          {/*
            Cadre carré, et non paysage : une photo de flacon est presque
            toujours en portrait. Dans un cadre de ratio 1,16 on n’en voyait
            qu’un tiers de la hauteur — le bouchon et le pied passaient à la
            coupe. Le carré garde le produit entier et aligne toutes les
            cartes, quelles que soient les dimensions fournies.
          */}
          <ProductVisual product={product} className="aspect-square transition-transform duration-300 group-hover:scale-[1.03]" />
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
        {shadeProducts.length > 0 && <span className="text-xs font-normal text-neutral-500">À partir de</span>}
        <span className={!shadeProducts.length && product.oldPrice ? 'text-rose-fonce' : ''}>
          {formatPrice(startingPrice)}
        </span>
        {!shadeProducts.length && product.oldPrice && (
          <span className="text-xs font-normal text-neutral-500 line-through">{formatPrice(product.oldPrice)}</span>
        )}
      </div>

      <StarRating rating={product.rating} reviews={product.reviews} />

      <button
        onClick={() => add(defaultProduct.id, defaultProduct.shades?.[0])}
        className="mt-2.5 h-9 w-full border border-[#d5d4d2] text-[10px] font-medium uppercase tracking-[.08em] text-[#62636b] transition hover:bg-[#42434a] hover:text-white"
        type="button"
      >
        Ajouter au panier
      </button>
    </Card>
  )
}
