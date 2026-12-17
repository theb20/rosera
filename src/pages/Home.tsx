import { useEffect, useState } from 'react'
import Seo from '../components/Seo'
import { useScrollFx } from '../motion'
import { organizationLd, websiteLd } from '../lib/seo'
import { fetchHomepageSlides } from '../lib/api'
import { SHOP } from '../config'
import { HOME_MEDIA, type BackgroundMedia } from '../data/home'
import { getCatalogProducts } from '../data/products'
import {
  CollectionGallery,
  HolidayEdit,
  HeroCarousel,
  MaisonFilm,
  MaisonStories,
  ProductRail,
} from '../components/HomeSections'

export default function Home() {
  const [heroMedia, setHeroMedia] = useState<BackgroundMedia[]>(HOME_MEDIA)
  const catalogue = getCatalogProducts()
  const fragrances = catalogue.filter((product) => product.category === 'parfum')
  const limitedEditions = catalogue.filter((product) => product.oldPrice)
  const scope = useScrollFx()

  useEffect(() => {
    let active = true
    fetchHomepageSlides()
      .then((items) => {
        if (active && items.length > 0) setHeroMedia(items)
      })
      .catch((error: unknown) => {
        console.error('Impossible de charger les bannières de la page d’accueil.', error)
      })
    return () => { active = false }
  }, [])

  return (
    <div ref={scope} className="mx-auto w-full overflow-x-clip">
      <Seo
        title={`${SHOP.name} — maquillage, soins et parfums`}
        description="Maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes."
        path="/"
        jsonLd={[organizationLd(), websiteLd()]}
      />
      {/* transition="book" = page qui se tourne, "slide" = glissement latéral */}
      <div data-fx="hero-out">
        <HeroCarousel media={heroMedia} transition="book" />
      </div>
      <div className=" px-10 max-md:px-03">
          <ProductRail
            title=""
            subtitle=""
            link="/catalogue"
            linkLabel=""
            products={limitedEditions.length >= 4 ? limitedEditions : catalogue.slice(0, 6)}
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
            products={limitedEditions.length >= 4 ? limitedEditions : catalogue.slice(0, 6)}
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
