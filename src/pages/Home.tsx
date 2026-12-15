import Seo from '../components/Seo'
import { useScrollFx } from '../motion'
import { organizationLd, websiteLd } from '../lib/seo'
import { SHOP } from '../config'
import { HOME_MEDIA } from '../data/home'
import { PRODUCTS } from '../data/products'
import {
  CollectionGallery,
  HolidayEdit,
  HeroCarousel,
  MaisonFilm,
  MaisonStories,
  ProductRail,
} from '../components/HomeSections'

export default function Home() {
  const fragrances = PRODUCTS.filter((product) => product.category === 'parfum')
  const limitedEditions = PRODUCTS.filter((product) => product.oldPrice)
  const scope = useScrollFx()

  return (
    <div ref={scope} className="mx-auto w-full overflow-x-clip">
      <Seo
        title={`${SHOP.name} — maquillage, soins et parfums`}
        description="Maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes. Livraison en 24 à 72 h et paiement mobile ou carte."
        path="/"
        jsonLd={[organizationLd(), websiteLd()]}
      />
      {/* transition="book" = page qui se tourne, "slide" = glissement latéral */}
      <div data-fx="hero-out">
        <HeroCarousel media={HOME_MEDIA} transition="book" />
      </div>
      <div className=" px-10 max-md:px-03">
          <ProductRail
            title=""
            subtitle=""
            link="/catalogue"
            linkLabel=""
            products={limitedEditions.length >= 4 ? limitedEditions : PRODUCTS.slice(0, 6)}
          />
          {/* <ProductRail}
          <ProductRail
            title=""
            subtitle=""
            link="/catalogue"
            linkLabel="Découvrir les collections"
            products={fragrances}
          />
          */}
          <HolidayEdit />
          <ProductRail 
            title="Édition limitée"
            subtitle="Des créations exclusives imaginées pour la saison."
            link="/catalogue"
            linkLabel="Explorer la sélection"
            products={limitedEditions.length >= 4 ? limitedEditions : PRODUCTS.slice(0, 6)}
          />
          <MaisonStories />
          <CollectionGallery />
      </div>
      <div data-fx="expand">
        <MaisonFilm />
      </div>
    </div>
  )
}
