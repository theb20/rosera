import { useEffect, useState } from 'react'
import Seo from '../components/Seo'
import { useScrollFx } from '../motion'
import { organizationLd, websiteLd } from '../lib/seo'
import { fetchHomepageSlides } from '../lib/api'
import { SHOP } from '../config'
import { HOME_MEDIA, type BackgroundMedia } from '../data/home'
import { getCatalogProducts } from '../data/products'
import HomeMobile from '../components/HomeMobile'
import { useIsMobile } from '../lib/useMediaQuery'
import {
  CollectionGallery,
  HolidayEdit,
  HeroCarousel,
  MaisonFilm,
  MaisonStories,
  ProductRail,
} from '../components/HomeSections'

/**
 * L’accueil, en deux compositions.
 *
 * Le téléphone n’a pas la même page que le bureau rétrécie, mais la sienne :
 * voir `components/HomeMobile.tsx`, qui explique le parti pris. Les deux se
 * partagent les mêmes données — bannières, catalogue — et se départagent au
 * seul point de rupture `md`.
 *
 * Deux arbres plutôt qu’un jeu de `max-md:` sur un seul : les deux pages ne
 * montrent plus les mêmes sections ni dans le même ordre, et une bascule par
 * classes aurait demandé de masquer la moitié du balisage de chaque côté.
 *
 * Et c’est bien un seul arbre qui est rendu, pas deux dont l’un serait caché
 * en CSS : `useScrollFx` cherche les `data-fx` dans toute la page, et GSAP
 * ne sait pas mesurer un élément en `display:none` — la composition de
 * bureau masquée faisait planter l’accueil sur téléphone.
 */
export default function Home() {
  const [heroMedia, setHeroMedia] = useState<BackgroundMedia[]>(HOME_MEDIA)
  const catalogue = getCatalogProducts()
  const limitedEditions = catalogue.filter((product) => product.oldPrice)
  const mobile = useIsMobile()
  // Les effets au scroll se remontent au changement de mise en page : les
  // éléments qu’ils visaient ne sont plus dans la page.
  const scope = useScrollFx([mobile])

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

  const seo = (
    <Seo
      title={`${SHOP.name} — maquillage, soins et parfums`}
      description="Maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes."
      path="/"
      jsonLd={[organizationLd(), websiteLd()]}
    />
  )

  return (
    <div ref={scope} className="mx-auto w-full overflow-x-clip">
      {seo}

      {mobile ? (
        <HomeMobile
          media={heroMedia}
          catalogue={catalogue}
          nouveautes={catalogue.slice(0, 6)}
          editions={limitedEditions}
        />
      ) : (
        /* Bureau — composition d’origine, inchangée. */
        <>
          {/* transition="book" = page qui se tourne, "slide" = glissement latéral */}
          <div data-fx="hero-out">
            <HeroCarousel media={heroMedia} transition="book" />
          </div>
          <div className="px-10">
            <ProductRail
              title=""
              subtitle=""
              link="/catalogue"
              linkLabel=""
              products={limitedEditions.length >= 4 ? limitedEditions : catalogue.slice(0, 6)}
            />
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
        </>
      )}
    </div>
  )
}
