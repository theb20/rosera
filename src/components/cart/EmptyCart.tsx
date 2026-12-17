import { Link } from 'react-router-dom'
import { getCatalogProducts } from '../../data/products'
import { ROUTES } from '../../routes'
import CrossSellCarousel from './CrossSellCarousel'
import { CARD, FOCUS, GHOST, H2, SOLID } from './tokens'

/**
 * Panier vide.
 *
 * Pas une impasse : une porte vers le catalogue, les meilleures ventes en
 * dessous, et le rappel qu’un compte retrouve un panier commencé ailleurs.
 */
export default function EmptyCart() {
  const best = getCatalogProducts().filter((p) => p.isBestSeller && p.stock !== 0).slice(0, 8)

  return (
    <div>
      <div className={`${CARD} py-20 text-center`}>
        {/* Un titre de niveau 1, pas un paragraphe qui lui ressemble : le
            panier garni en a un, le panier vide n’en avait aucun — la page
            s’annonçait sans nom au lecteur d’écran. */}
        <h1 className={H2}>Votre panier est vide</h1>
        <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-[1.7] text-texte-gris">
          Nos parfums, nos soins et nos coffrets vous attendent.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link to={`${ROUTES.catalog}?cat=parfum`} className={`${SOLID} ${FOCUS} w-auto px-8`}>
            Découvrir nos parfums
          </Link>
          <Link to={ROUTES.login} className={`${GHOST} ${FOCUS}`}>
            Se connecter
          </Link>
        </div>
        <p className="mt-6 text-[13px] text-texte-gris">
          Connectez-vous pour retrouver un panier commencé ailleurs
        </p>
      </div>

      <div className="mt-8">
        <CrossSellCarousel id="meilleures-ventes" title="Nos meilleures ventes" products={best} />
      </div>
    </div>
  )
}
