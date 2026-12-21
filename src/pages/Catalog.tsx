
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CATEGORIES, catalogVersion, getCatalogProducts, isGift, subscribeCatalog, type Category } from '../data/products'
import { productPath } from '../routes'
import ProductCard from '../components/ProductCard'
import Seo from '../components/Seo'
import { SHOP } from '../config'
import { ROUTES } from '../routes'
import { breadcrumbLd, itemListLd, organizationLd, websiteLd } from '../lib/seo'
import { CATALOG_HERO, getCatalogHero } from '../data/catalogHero'
import FlipText from '../components/FlipText'
import { DEFAULT_HEADER_BANNERS, isHeaderBanner } from '../data/headerBanners'
import { usePublicAdminConfig } from '../lib/publicConfig'
import HomeExperience from '../components/HomeExperience'

type Sort = 'pertinence' | 'prix-asc' | 'prix-desc' | 'note'
const PRODUCT_PAGE_SIZE = 24

export default function Catalog() {
  const { value: headerBanners, error: bannersError } = usePublicAdminConfig('header-banners', DEFAULT_HEADER_BANNERS)
  const tickerBanners = useMemo(
    () => Array.isArray(headerBanners)
      ? headerBanners.filter(isHeaderBanner).filter((banner) => banner.slot === 'ticker' && banner.active)
      : [],
    [headerBanners],
  )

  useEffect(() => {
    if (bannersError) console.error('Impossible de charger les bandeaux du site.', bannersError)
  }, [bannersError])
  const [params, setParams] = useSearchParams()
  const cat = params.get('cat') as Category | null
  const tag = params.get('tag')
  const q = (params.get('q') ?? '').toLowerCase()
  const view = params.get('vue')
  const isLanding = !cat && !tag && !q && view !== 'catalogue'

  const [sort, setSort] = useState<Sort>('pertinence')
  const [brand, setBrand] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(PRODUCT_PAGE_SIZE)

  /*
   * `PRODUCTS` est une liaison mutable, pas un état React. L’accueil charge
   * d’abord une sélection; les filtres remplacent ensuite cette sélection par
   * le catalogue paginé. Cet abonnement recalcule la liste dans les deux cas.
   */
  const revision = useSyncExternalStore(subscribeCatalog, catalogVersion, catalogVersion)

  const catalogue = getCatalogProducts()
  const brands = [...new Set(catalogue.map(p => p.brand))]

  const list = useMemo(() => {
    let l = getCatalogProducts().filter(p =>
      (!cat || p.category === cat) &&
      (!brand || p.brand === brand) &&
      (!q || `${p.name} ${p.brand} ${p.category}`.toLowerCase().includes(q)) &&
      (tag !== 'nouveautes' || p.isNew) &&
      (tag !== 'promos' || p.oldPrice) &&
      (tag !== 'best' || p.isBestSeller) &&
      (tag !== 'cadeaux' || isGift(p))
    )

    if (sort === 'prix-asc') l = [...l].sort((a, b) => a.price - b.price)
    if (sort === 'prix-desc') l = [...l].sort((a, b) => b.price - a.price)
    if (sort === 'note') l = [...l].sort((a, b) => b.rating - a.rating)

    return l
  }, [cat, brand, q, tag, sort, revision])

  useEffect(() => {
    setVisibleCount(PRODUCT_PAGE_SIZE)
  }, [cat, brand, q, tag, sort])

  const title =
    (cat && CATEGORIES.find(c => c.id === cat)?.label) ||
    (tag === 'nouveautes' && 'Les nouveautés') ||
    (tag === 'promos' && 'Les offres beauté') ||
    (tag === 'best' && 'Les meilleures ventes') ||
    (tag === 'cadeaux' && 'Idées cadeaux') ||
    (q && `Résultats pour « ${q} »`) ||
    (view === 'catalogue' ? 'Tous les produits' : 'La beauté, sans compromis')

  const hero = getCatalogHero(cat, tag)

  const canonicalPath =
    ROUTES.catalog + (cat ? `?cat=${cat}` : tag ? `?tag=${tag}` : '')

  /*
   * Une description par rayon, écrite depuis les données du rayon lui-même.
   *
   * La phrase générique d’avant — « Maquillage : notre sélection beauté. » —
   * était la même à six mots près sur les six rayons : des résumés qui se
   * ressemblent à ce point, Google les réécrit lui-même, en piochant un bout
   * de page au hasard. La ligne de rayon et le nombre de références suffisent
   * à les séparer.
   */
  const categoryDef = cat ? CATEGORIES.find((item) => item.id === cat) : undefined
  const compte = list.length

  const seoDescription = (() => {
    if (q) return `Résultats de recherche pour « ${q} » dans le catalogue ${SHOP.name}.`
    if (categoryDef) {
      const rayons = categoryDef.subcategories.map((sub) => sub.label.toLowerCase()).slice(0, 4).join(', ')
      // Le nombre n’est annoncé qu’une fois le catalogue reçu : au premier
      // rendu la liste est vide, et « 0 référence » resterait dans la page
      // servie aux robots.
      return compte > 0
        ? `${categoryDef.label} ${SHOP.name} : ${rayons}. ${compte} référence${compte > 1 ? 's' : ''} choisie${compte > 1 ? 's' : ''} une à une, ${categoryDef.tagline.toLowerCase()}.`
        : `${categoryDef.label} ${SHOP.name} : ${rayons}. ${categoryDef.tagline}.`
    }
    if (tag === 'nouveautes') return `Les dernières arrivées ${SHOP.name} : maquillage, soins et parfums tout juste entrés au catalogue.`
    if (tag === 'promos') return `Les offres beauté ${SHOP.name} : maquillage, soins et parfums à prix réduit, tant qu’il y en a.`
    if (tag === 'best') return `Les meilleures ventes ${SHOP.name} : les maquillages, soins et parfums que nos clientes reprennent.`
    if (tag === 'cadeaux') return `Idées cadeaux ${SHOP.name} : coffrets, parfums et rituels de soin à offrir, pour tous les budgets.`
    if (view === 'catalogue') return `Tout le catalogue ${SHOP.name} : maquillage, soin visage, parfums, corps, cheveux et homme, réunis sur une seule page.`
    return `Maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes. Découvrez le catalogue ${SHOP.name}.`
  })()

  const seoData = useMemo(() => {
    /* Le catalogue étant l’accueil, « Accueil » et « Catalogue » ne font plus
       qu’un seul maillon : deux entrées pour la même URL ne diraient rien à
       Google et brouilleraient le fil d’Ariane. */
    const fil = breadcrumbLd(
      cat || tag
        ? [['Catalogue', ROUTES.catalog], [title, canonicalPath]]
        : [['Catalogue', ROUTES.catalog]]
    )

    /*
     * L’identité de la maison et la recherche interne sont déclarées sur `/`,
     * et seulement là : c’est la page que Google retient comme racine du site,
     * et les répéter sur chaque rayon y ferait autant de maisons homonymes.
     *
     * Elles vivaient dans `pages/Home.tsx`, qui n’est plus routé depuis que le
     * catalogue est l’accueil — elles n’étaient donc plus servies du tout.
     */
    const identite = isLanding || (!cat && !tag && !q) ? [organizationLd(), websiteLd()] : []

    // La vitrine n’est déclarée que lorsqu’il y a des produits à lister, et
    // jamais sur une recherche libre, qui n’est pas indexée.
    const vitrine =
      !q && list.length > 0
        ? [
            itemListLd(
              list.slice(0, 50).map((product) => ({
                name: `${product.name} — ${product.brand}`,
                path: productPath(product.id),
              })),
              { name: title, path: canonicalPath },
            ),
          ]
        : []

    return [...identite, fil, ...vitrine]
  }, [cat, tag, q, isLanding, title, canonicalPath, list])

  const setCat = (c: string | null) => {
    const next = new URLSearchParams()
    if (c) next.set('cat', c)
    else next.set('vue', 'catalogue')
    setParams(next)
    setBrand(null)
  }

  const setTag = (t: string | null) => {
    const next = new URLSearchParams()
    if (t) next.set('tag', t)
    setParams(next)
    setBrand(null)
  }

  const clearFilters = () => {
    setParams(new URLSearchParams({ vue: 'catalogue' }))
    setBrand(null)
    setSort('pertinence')
  }

  return (
    <div className="min-h-screen bg-white text-neutral-900">

      <Seo
        title={isLanding ? `${SHOP.name}, maquillage, soins et parfums` : title}
        description={seoDescription}
        path={canonicalPath}
        noindex={Boolean(q)}
        jsonLd={seoData}
      />

      {isLanding ? (
        <HomeExperience
          products={catalogue}
          onBrowse={clearFilters}
          onCategory={setCat}
        />
      ) : (
      <>
      {/* BANDEAU PROMOTIONNEL */}
      {tickerBanners.length > 0 && <div className="beauty-banner relative flex flex-col items-center justify-center gap-1 overflow-hidden bg-neutral-950 px-4 py-2 text-center text-white sm:flex-row sm:items-baseline sm:gap-3">
        {/* Lumière animée. Décorative et non cliquable : elle couvre toute la
            barre, sans pointer-events elle intercepterait les clics. */}
        <div className="banner-shine pointer-events-none absolute inset-0" aria-hidden="true" />

        <span className="relative z-10">
        <FlipText
          className="zeyada text-[20px] font-semibold text-white"
          messages={tickerBanners.map((banner) => banner.title)}
        />
        </span>
        <span className="banner-subtitle relative z-10 text-[10px] tracking-[0.15em] sm:text-xs">
          {tickerBanners[0].text}
        </span>
      </div>}

      {/* HERO — un bandeau par rayon : texte, image et appel à l’action
          changent avec la catégorie ou l’étiquette en cours. Masqué sur une
          recherche libre : la phrase d’un rayon n’y voudrait rien dire. */}
      {!q && (
        <section className="relative isolate overflow-hidden">
          {/* L’image est un fond décoratif : elle passe en couche, pas en
              <img>, et le texte reste le seul contenu lu. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-20 bg-cover transition-[background-image] duration-500"
            style={{
              backgroundImage: `url(${hero.image})`,
              backgroundPosition: hero.focus ?? 'center',
            }}
          />
          {/* Voile : sans lui le texte blanc disparaît sur les zones claires. */}
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-gradient-to-r from-black/80 via-black/55 to-black/20"
          />

          <div className="mx-auto max-w-[1500px] px-6 py-24 md:px-12 md:py-32">
            <div className="max-w-xl">
              <p className="mb-5 zeyada text-[30px] font-semibold text-white">
                {hero.eyebrow}
              </p>

              <h1 className="text-4xl font-light leading-tight tracking-tight text-white md:text-6xl">
                {hero.title}
                <span className="block font-semibold italic">{hero.accent}</span>
              </h1>

              <p className="mt-6 max-w-md text-sm leading-7 text-white/80 md:text-base">
                {hero.text}
              </p>

              <button
                onClick={() => (hero.cta.tag ? setTag(hero.cta.tag) : clearFilters())}
                className="mt-8 bg-white px-8 py-4 text-xs font-semibold uppercase tracking-widest text-neutral-950 transition hover:bg-neutral-200"
              >
                {hero.cta.label}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* NAVIGATION RAPIDE */}
      <section className="">
        <div className="mx-auto max-w-[1500px] overflow-x-auto px-5 py-7">
          <div className="flex min-w-max items-center justify-center gap-8 md:gap-14">

            {[
              { label: 'Tout voir', action: () => clearFilters() },
              { label: 'Nouveautés', action: () => setTag('nouveautes') },
              { label: 'Best-sellers', action: () => setTag('best') },
              { label: 'Promotions', action: () => setTag('promos') },
              { label: 'Idées cadeaux', action: () => setTag('cadeaux') },
            ].map(item => (
              <button
                key={item.label}
                onClick={item.action}
                className="text-xs font-semibold uppercase tracking-widest transition hover:text-rose-600"
              >
                {item.label}
              </button>
            ))}

          </div>
        </div>
      </section>

 
      {/* CATEGORIES VISUELLES PREMIUM */}

      <section className="mx-auto max-w px-5 py-5">

        <div className="mb-10 text-center">
          <p className="text-xs uppercase tracking-[0.3em] text-neutral-400">
            Explorez notre univers
          </p>

          <h2 className="mt-3 text-3xl font-light md:text-4xl">
            Nos catégories beauté
          </h2>

          <p className="mt-3 text-sm text-neutral-500">
            Trouvez vos essentiels parmi nos univers beauté.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-6 md:gap-6">

          {CATEGORIES.map((c, i) => {
            const image = CATALOG_HERO[c.id].image

            return (
              <button
                key={c.id}
                onClick={() => setCat(c.id)}
                className="category-card group relative min-h-[220px] overflow-hidden bg-[#fbeef2] text-left md:min-h-[340px]"
              >

                {/* IMAGE */}
                <img
                  src={image}
                  alt={c.label}
                  loading="lazy"
                  /* Fichier manquant : on retire l’image plutôt que de laisser
                     l’icône de visuel cassé. Le fond et le dégradé suffisent,
                     le nom du rayon reste lisible. */
                  onError={(event) => {
                    event.currentTarget.style.display = 'none'
                  }}
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-1000 group-hover:scale-110"
                />

                {/* OVERLAY */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent transition-all duration-500 group-hover:from-black/85" />

                {/* CONTENU */}
                <div className="absolute inset-x-0 bottom-0 p-4 text-white md:p-7">


                  <h3 className="mt-2 text-xl font-medium tracking-wide md:text-3xl">
                    {c.label}
                  </h3>

                  <p className="mt-2 text-[10px] tracking-wide text-white/80 md:text-xs">
                    {c.tagline}
                  </p>

                  <div className="mt-4 flex items-center gap-3">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.2em]">
                      Découvrir
                    </span>
                  </div>

                </div>

              </button>
            )
          })}

        </div>

      </section>


      {/* CATALOGUE */}
      <section className="mx-auto px-5 py-12 md:px-10 md:py-16">

        {/* TITRE */}
        <div className="mb-10 pb-7">
          <p className="mb-3 text-xs text-neutral-400">
            L'univers {SHOP.name}
          </p>

          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <h2 className="text-3xl font-light tracking-tight md:text-4xl">
                {title}
              </h2>
              <p className="mt-3 text-sm text-neutral-500">
                {list.length} produit{list.length > 1 ? 's' : ''} à découvrir
              </p>
            </div>

            <button
              onClick={clearFilters}
              className="text-xs "
            >
              Réinitialiser les filtres
            </button>
          </div>
        </div>

        <div className="grid gap-10 lg:grid-cols-[230px_minmax(0,1fr)]">

          {/* FILTRES */}
          <aside className="space-y-9">

            <div className="border-b border-neutral-200 pb-7">
              <h3 className="mb-5 text-xs font-bold uppercase tracking-widest">
                Catégories
              </h3>

              <div className="space-y-4 text-sm">
                <button
                  onClick={() => setCat(null)}
                  className={`block ${!cat ? 'font-bold underline' : 'text-neutral-500 hover:text-black'}`}
                >
                  Tous les produits
                </button>

                {CATEGORIES.map(c => (
                  <button
                    key={c.id}
                    onClick={() => setCat(c.id)}
                    className={`block text-left ${cat === c.id ? 'font-bold underline' : 'text-neutral-500 hover:text-black'}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-b border-neutral-200 pb-7">
              <h3 className="mb-5 text-xs font-bold uppercase tracking-widest">
                Nos sélections
              </h3>

              <div className="space-y-4 text-sm">
                <button onClick={() => setTag('nouveautes')} className="block text-neutral-500 hover:text-black">
                  Nouveautés
                </button>
                <button onClick={() => setTag('best')} className="block text-neutral-500 hover:text-black">
                  Meilleures ventes
                </button>
                <button onClick={() => setTag('promos')} className="block text-neutral-500 hover:text-black">
                  Promotions
                </button>
              </div>
            </div>

            <div>
              <h3 className="mb-5 text-xs font-bold uppercase tracking-widest">
                Marques
              </h3>

              <div className="max-h-64 space-y-4 overflow-y-auto text-sm">
                <button
                  onClick={() => setBrand(null)}
                  className={`block ${!brand ? 'font-bold underline' : 'text-neutral-500'}`}
                >
                  Toutes les marques
                </button>

                {brands.map(b => (
                  <button
                    key={b}
                    onClick={() => setBrand(b)}
                    className={`block text-left ${brand === b ? 'font-bold underline' : 'text-neutral-500 hover:text-black'}`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

          </aside>

          {/* PRODUITS */}
          <div>

            <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs uppercase tracking-widest text-neutral-500">
                Notre sélection beauté
              </p>

              <select
                value={sort}
                onChange={e => setSort(e.target.value as Sort)}
                className="rounded-none border border-neutral-300 bg-white px-4 py-3 text-xs outline-none"
                aria-label="Trier les produits"
              >
                <option value="pertinence">Trier : Pertinence</option>
                <option value="prix-asc">Prix croissant</option>
                <option value="prix-desc">Prix décroissant</option>
                <option value="note">Meilleures notes</option>
              </select>
            </div>

            {list.length === 0 ? (
              <div className="py-28 text-center">
                <h3 className="text-2xl font-light">
                  Aucun produit trouvé
                </h3>
                <p className="mt-3 text-sm text-neutral-500">
                  Essayez de modifier vos filtres.
                </p>
                <button
                  onClick={clearFilters}
                  className="mt-6 bg-neutral-950 px-7 py-3 text-xs uppercase tracking-widest text-white"
                >
                  Voir tous les produits
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
                  {list.slice(0, visibleCount).map(p => (
                    <ProductCard key={p.id} product={p} />
                  ))}
                </div>
                {visibleCount < list.length && (
                  <div className="mt-10 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((count) => Math.min(count + PRODUCT_PAGE_SIZE, list.length))}
                      className="border border-neutral-300 px-8 py-3 text-xs font-semibold uppercase tracking-widest transition hover:border-neutral-950"
                    >
                      Afficher {Math.min(PRODUCT_PAGE_SIZE, list.length - visibleCount)} produits supplémentaires
                    </button>
                  </div>
                )}
              </>
            )}

          </div>
        </div>
      </section>

      {/* BANDEAU FINAL */}
      <section className="bg-[#fbeef2] px-6 py-16 text-center">
        <p className="text-[1.5rem] kaushan text-neutral-500">
          Votre rituel beauté commence ici
        </p>

        <h2 className="mt-4 text-3xl font-light md:text-4xl">
          Trouvez vos nouveaux essentiels.
        </h2>

        <p className="mx-auto mt-4 max-w-lg text-sm leading-7 text-neutral-600">
          Explorez notre catalogue et laissez-vous inspirer par
          notre sélection de produits beauté.
        </p>

        <button
          onClick={clearFilters}
          className="mt-8 bg-neutral-950 px-9 py-4 text-xs font-semibold uppercase tracking-widest text-white transition hover:bg-neutral-700"
        >
          Explorer la boutique
        </button>
      </section>
      </>
      )}

    </div>
  )
}
