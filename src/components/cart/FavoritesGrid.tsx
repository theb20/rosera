import { Link } from 'react-router-dom'
import { PRODUCTS, type Product } from '../../data/products'
import { useCart } from '../../context/CartContext'
import { formatPrice } from '../../config'
import { removeFavorite, useFavorites } from '../../lib/favorites'
import { productPath, ROUTES } from '../../routes'
import ProductThumb from './ProductThumb'
import { CARD, FOCUS, GHOST, H2, LINK, MUTED } from './tokens'

/**
 * Onglet Favoris.
 *
 * Même grille et même vignette que le panier : les deux listes se lisent de
 * la même façon, seule l’action change — ici, mettre au panier ou retirer.
 */
export default function FavoritesGrid() {
  const favorites = useFavorites()
  const { add } = useCart()
  const products = favorites
    .map((id) => PRODUCTS.find((p) => p.id === id))
    .filter((p): p is Product => Boolean(p))

  if (products.length === 0) {
    return (
      <div className={`${CARD} py-20 text-center`}>
        <p className={H2}>Aucun favori</p>
        <p className="mx-auto mt-3 max-w-[400px] text-[15px] leading-[1.7] text-texte-gris">
          Touchez le cœur sur une fiche produit pour la retrouver ici.
        </p>
        <Link to={ROUTES.catalog} className={`${GHOST} ${FOCUS} mt-8`}>
          Voir le catalogue
        </Link>
      </div>
    )
  }

  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-12 md:grid-cols-3 lg:grid-cols-4">
      {products.map((product) => (
        <li key={product.id}>
          <Link to={productPath(product.id)} className={`block ${FOCUS}`} aria-label={`Voir ${product.name}`}>
            <ProductThumb product={product} />
          </Link>
          <Link
            to={productPath(product.id)}
            className={`mt-3 block text-[12px] uppercase leading-[1.45] tracking-grotesk text-black transition-opacity duration-150 hover:opacity-60 ${FOCUS}`}
          >
            {product.name}
          </Link>
          <p className={`mt-1 ${MUTED}`}>{product.brand}</p>
          <p className="mt-1 text-[12px] text-black">{formatPrice(product.variants?.[0]?.price ?? product.price)}</p>
          <div className="mt-2 flex flex-wrap gap-x-5">
            <button
              type="button"
              onClick={() => add(product.id, product.shades?.[0], { variantId: product.variants?.[0]?.id })}
              className={`min-h-[44px] text-[11px] uppercase tracking-grotesk text-black underline-offset-4 transition-opacity duration-150 hover:opacity-60 hover:underline ${FOCUS}`}
            >
              Ajouter au panier
            </button>
            <button
              type="button"
              onClick={() => removeFavorite(product.id)}
              className={`min-h-[44px] ${LINK} ${FOCUS}`}
              aria-label={`Retirer ${product.name} des favoris`}
            >
              Retirer
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}
