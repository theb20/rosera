import { Link } from 'react-router-dom'
import type { Product } from '../../data/products'
import { useCart } from '../../context/CartContext'
import { formatPrice } from '../../config'
import { productPath } from '../../routes'
import ProductThumb from './ProductThumb'
import { FOCUS, LABEL, MUTED } from './tokens'

/**
 * Rangée de suggestions, défilable au doigt comme à la molette.
 *
 * L’ajout se fait par un « + » posé en bas à droite de l’image : il ne prend
 * pas la place d’une ligne de texte, et il laisse l’image entière. La
 * première contenance est ajoutée — la cliente en change d’un geste au
 * panier, et la fiche reste à un clic.
 */
export default function CrossSellCarousel({
  id,
  title,
  products,
}: {
  id: string
  title: string
  products: Product[]
}) {
  const { add } = useCart()
  if (products.length === 0) return null

  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={LABEL}>
        {title}
      </h2>
      <ul className="mt-5 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-1">
        {products.map((product) => (
          <li key={product.id} className="w-[46vw] shrink-0 snap-start sm:w-[220px]">
            <div className="relative">
              <Link to={productPath(product.id)} className={`block ${FOCUS}`} aria-label={`Voir ${product.name}`}>
                <ProductThumb product={product} />
              </Link>
              <button
                type="button"
                onClick={() => add(product.id, product.shades?.[0], { variantId: product.variants?.[0]?.id })}
                aria-label={`Ajouter ${product.name} au panier`}
                className={`absolute bottom-0 right-0 grid h-11 w-11 place-items-center bg-white text-[15px] leading-none text-black transition-opacity duration-150 hover:opacity-60 ${FOCUS}`}
              >
                +
              </button>
            </div>
            <Link
              to={productPath(product.id)}
              className={`mt-3 block text-[12px] uppercase leading-[1.45] tracking-grotesk text-black transition-opacity duration-150 hover:opacity-60 ${FOCUS}`}
            >
              {product.name}
            </Link>
            <p className={`mt-1 ${MUTED}`}>{product.brand}</p>
            <p className="mt-1 text-[12px] text-black">{formatPrice(product.variants?.[0]?.price ?? product.price)}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
