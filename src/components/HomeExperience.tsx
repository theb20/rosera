import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CreditCard, PackageCheck, RotateCcw, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatPrice, SHOP } from '../config'
import {
  CATEGORIES,
  getDefaultShadeProduct,
  getShadeProducts,
  interleaveProductsByBrand,
  type Product,
} from '../data/products'
import { CATALOG_HERO } from '../data/catalogHero'
import type { BackgroundMedia } from '../data/home'
import { fetchHomepageSlides } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { ROUTES } from '../routes'
import { useCart } from '../context/CartContext'
import { useIsMobile } from '../lib/useMediaQuery'
import ProductVisual from './ProductVisual'
import ResponsiveImage from './ResponsiveImage'
import HomeScrollStory from './HomeScrollStory'
import { ShopReviewBadge, ShopReviewsCarousel, useShopReviews } from './ShopReviews'

const FALLBACK_SLIDES: BackgroundMedia[] = [
  {
    id: 'rosera-makeup',
    type: 'image',
    title: 'La beauté, sans compromis',
    subtitle: 'Maquillage, soins et parfums choisis pour révéler votre éclat.',
    src: '/imgs/hero/maquillage.png',
    alt: 'Textures et accessoires de maquillage sur fond rose',
  },
  {
    id: 'rosera-visage',
    type: 'image',
    title: 'Votre peau, votre lumière',
    subtitle: 'Une sélection pensée pour toutes les carnations et toutes les envies.',
    src: '/imgs/hero/visage.png',
    alt: 'Portraits de personnes aux carnations variées',
  },
  {
    id: 'rosera-parfum',
    type: 'image',
    title: 'Le soin de soi, à votre image',
    subtitle: 'Des essentiels beauté pour les gestes qui vous ressemblent.',
    src: '/imgs/hero/parfum.png',
    alt: 'Une sélection de parfums ROSERA',
  },
]

const SHADE_GROUPS = [
  { id: 'teint', label: 'TEINT' },
  { id: 'levres', label: 'LÈVRES' },
  { id: 'yeux', label: 'YEUX' },
  { id: 'sourcils', label: 'SOURCILS' },
  { id: 'pinceaux-et-accessoires', label: 'ACCESSOIRES' },
]

function expandShadeGroups(products: Product[]): Product[] {
  const expanded: Product[] = []
  const seen = new Set<string>()
  for (const product of products) {
    const shades = getShadeProducts(product)
    for (const item of shades.length ? shades : [product]) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      expanded.push(item)
    }
  }
  return expanded
}

function LandingHero({ slides, onBrowse }: { slides: BackgroundMedia[]; onBrowse: () => void }) {
  const [active, setActive] = useState(0)
  const dragStart = useRef<number | null>(null)

  useEffect(() => {
    if (slides.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => setActive((current) => (current + 1) % slides.length), 6500)
    return () => window.clearInterval(timer)
  }, [slides.length])

  const go = (direction: -1 | 1) => {
    setActive((current) => (current + direction + slides.length) % slides.length)
  }
  const current = slides[active] ?? slides[0]
  if (!current) return null

  return (
    <section
      className="relative isolate h-[78svh] min-h-[560px] max-h-[900px] overflow-hidden bg-[#66002C] text-white max-md:h-[70svh] max-md:min-h-[520px]"
      aria-label="Campagnes à la une"
      onPointerDown={(event) => { dragStart.current = event.clientX }}
      onPointerUp={(event) => {
        if (dragStart.current === null) return
        const distance = event.clientX - dragStart.current
        dragStart.current = null
        if (Math.abs(distance) > 55) go(distance < 0 ? 1 : -1)
      }}
      onPointerCancel={() => { dragStart.current = null }}
      style={{ touchAction: 'pan-y' }}
    >
      {slides.map((slide, index) => (
        <div
          key={slide.id}
          className="absolute inset-0 transition-opacity duration-700"
          style={{ opacity: index === active ? 1 : 0 }}
          aria-hidden={index !== active}
          inert={index !== active}
        >
          {slide.type === 'video' ? (
            <video className="h-full w-full object-cover" src={slide.src} autoPlay muted loop playsInline aria-label={slide.alt} />
          ) : (
            <ResponsiveImage
              className="h-full w-full object-cover"
              src={slide.src}
              alt={slide.alt ?? ''}
              loading={index === active ? 'eager' : 'lazy'}
              fetchPriority={index === active ? 'high' : 'auto'}
              sizes="100vw"
            />
          )}
        </div>
      ))}
      <div className="absolute inset-0 bg-gradient-to-r from-[#130A0A]/75 via-[#130A0A]/25 to-transparent" />
      <div className="relative mx-auto flex h-full max-w-[1440px] items-center px-8 py-16 md:px-[5.5vw]">
        <div className="max-w-[760px]">
          <p className="mb-5 font-home-copy text-[11px] font-bold uppercase tracking-[.24em] text-[#F4C6D0]">
           LA BEAUTÉ, SELON VOUS
          </p>
          <h1 className="font-home-display text-[clamp(44px,6.6vw,88px)] font-extrabold uppercase leading-[.94] tracking-[-.045em]">
            {current.title}
          </h1>
          {current.subtitle && (
            <p className="mt-6 max-w-[510px] font-home-copy text-sm leading-7 text-white/90 md:text-base">
              {current.subtitle}
            </p>
          )}
          <button
            type="button"
            onClick={onBrowse}
            className="mt-8 inline-flex min-h-12 rounded-full items-center gap-3 bg-[#F4C6D0] px-6 font-home-copy text-[11px] font-extrabold uppercase tracking-[.12em] text-[#66002C] transition-colors hover:bg-white"
          >
            Découvrir la boutique
          </button>
        </div>
      </div>
      {slides.length > 1 && (
        <div className="absolute bottom-7 right-[5.5vw] z-10 flex items-center gap-3">
          
          <div className="flex items-center gap-2" aria-label={`Diapositive ${active + 1} sur ${slides.length}`}>
            {slides.map((slide, index) => (
              <button
                type="button"
                key={slide.id}
                aria-label={`Afficher la diapositive ${index + 1}`}
                aria-current={index === active ? 'true' : undefined}
                onClick={() => setActive(index)}
                className={`h-[3px] transition-all ${index === active ? 'w-10 bg-[#F4C6D0]' : 'w-5 bg-white/55'}`}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function HomeProductCard({ product }: { product: Product }) {
  const { add } = useCart()
  const [added, setAdded] = useState(false)
  const timer = useRef<number | null>(null)
  const shades = getShadeProducts(product)
  const initialProduct = getDefaultShadeProduct(product)
  const price = shades.length ? Math.min(...shades.map((shade) => shade.price)) : product.price
  const outOfStock = product.stock === 0

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  const addToCart = () => {
    if (outOfStock) return
    add(initialProduct.id, initialProduct.shades?.[0])
    setAdded(true)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAdded(false), 1500)
  }

  return (
    <article className="group min-w-0 shrink-0 snap-start basis-[calc((100%_-_48px)_/_4)] border border-[#66002C]/20 bg-white max-lg:basis-[calc((100%_-_32px)_/_3)] max-md:basis-[min(76%,280px)]">
      <Link to={`/produit/${product.id}`} className="block overflow-hidden bg-white" aria-label={`Voir ${product.name}`}>
        <ProductVisual
          product={product}
          className="aspect-[4/5] transition-transform duration-500 group-hover:scale-[1.035]"
        />
      </Link>
      <div className="flex min-h-[145px] flex-col bg-[#F4C6D0] px-4 pb-0 pt-4">
        <p className="font-home-copy text-[9px] font-bold uppercase tracking-[.16em] text-[#66002C]/70">{product.brand}</p>
        <Link
          to={`/produit/${product.id}`}
          className="mt-1 line-clamp-2 min-h-[36px] font-home-copy text-[12px] font-bold uppercase leading-5 text-[#130A0A]"
        >
          {product.name}
        </Link>
        <div className="mt-2 flex items-baseline gap-2 font-home-copy text-[13px] font-bold text-[#66002C]">
          {shades.length > 0 && <span className="text-[10px] font-medium">Dès</span>}
          <span>{formatPrice(price)}</span>
          {!shades.length && product.oldPrice && (
            <span className="text-[11px] font-medium text-[#130A0A]/50 line-through">{formatPrice(product.oldPrice)}</span>
          )}
        </div>
        <button
          type="button"
          disabled={outOfStock}
          onClick={addToCart}
          className="mx-[-16px] mt-auto flex min-h-12 items-center justify-center bg-[#66002C] px-3 font-home-copy text-[10px] font-extrabold uppercase tracking-[.1em] text-[#F4C6D0] transition-colors hover:bg-[#7D1B48] disabled:cursor-not-allowed disabled:bg-[#A35A78] disabled:text-white"
        >
          {outOfStock ? 'Épuisé' : added ? 'Ajouté au panier ✓' : 'Ajouter au panier'}
        </button>
      </div>
    </article>
  )
}

function ProductRail({
  title,
  subtitle,
  products,
  onBrowse,
}: {
  title: string
  subtitle: string
  products: Product[]
  onBrowse: () => void
}) {
  const rail = useRef<HTMLDivElement>(null)

  if (!products.length) return null
  const scroll = (direction: -1 | 1) => {
    rail.current?.scrollBy({ left: direction * (rail.current.clientWidth * 0.85), behavior: 'smooth' })
  }

  return (
    <section className="bg-[#F4C6D0] py-14 md:py-20">
      <div className="mx-auto max-w-[1288px] px-5 md:px-12">
        <div className="mb-7 flex items-end justify-between gap-5">
          <div>
            <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#66002C]/75">La sélection ROSERA</p>
            <h2 className="mt-2 font-home-display text-[clamp(28px,3vw,42px)] font-extrabold uppercase leading-none tracking-[-.035em] text-[#66002C]">
              {title}
            </h2>
            <p className="mt-3 max-w-2xl font-home-copy text-[11px] uppercase tracking-[.08em] text-[#130A0A]/75 md:text-xs">
              {subtitle}
            </p>
          </div>
          <div className="hidden shrink-0 gap-2 sm:flex">
            <button type="button" onClick={() => scroll(-1)} aria-label="Produits précédents" className="min-h-10 border border-[#130A0A] px-3 font-home-copy text-[9px] font-bold uppercase tracking-[.08em] text-[#130A0A] transition hover:bg-[#66002C] hover:text-white">
              Précédents
            </button>
            <button type="button" onClick={() => scroll(1)} aria-label="Produits suivants" className="min-h-10 border border-[#130A0A] px-3 font-home-copy text-[9px] font-bold uppercase tracking-[.08em] text-[#130A0A] transition hover:bg-[#66002C] hover:text-white">
              Suivants
            </button>
          </div>
        </div>
        <div ref={rail} className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {products.map((product) => (
            <HomeProductCard key={product.id} product={product} />
          ))}
        </div>
        <button
          type="button"
          onClick={onBrowse}
          className="mt-7 inline-flex items-center gap-2 pb-1 font-home-copy text-[10px] font-bold uppercase tracking-[.12em] text-[#66002C] transition-opacity hover:opacity-70"
        >
          Explorer tous les produits
        </button>
      </div>
    </section>
  )
}

function ComplexionEdit({ products }: { products: Product[] }) {
  const [selected, setSelected] = useState('teint')
  const makeup = products.filter((product) => product.category === 'maquillage')
  const tabs = SHADE_GROUPS.filter((tab) => makeup.some((product) => product.subcategory === tab.id))
  const activeTab = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  const shown = activeTab
    ? expandShadeGroups(makeup.filter((product) => product.subcategory === activeTab.id)).slice(0, 4)
    : []

  return (
    <section className="mx-auto grid max-w-[1288px] gap-8 px-5 py-16 md:grid-cols-[.95fr_1fr_1.15fr] md:items-center md:gap-10 md:px-12 md:py-24">
      <div className="relative min-h-[320px] overflow-hidden bg-[#F4C6D0] md:min-h-[520px]">
        <ResponsiveImage
          src="/imgs/hero/visage.png"
          alt="Des carnations et des beautés différentes"
          sizes="(min-width: 768px) 36vw, 100vw"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <span className="absolute bottom-4 left-4 bg-[#66002C] px-3 py-2 font-home-copy text-[9px] font-bold uppercase tracking-[.16em] text-[#F4C6D0]">
          Toutes les beautés, sans exception
        </span>
      </div>
      <div className="md:px-2">
        <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#66002C]">La beauté vous appartient</p>
        <h2 className="mt-4 font-home-display text-[clamp(30px,3vw,42px)] font-extrabold uppercase leading-[.98] tracking-[-.04em] text-[#66002C]">
          Votre carnation n’est jamais une limite.
        </h2>
        <p className="mt-5 max-w-sm font-home-copy text-sm leading-7 text-[#130A0A]/80">
          Choisissez votre univers et trouvez les textures, couleurs et accessoires qui vous ressemblent.
        </p>
        <div className="mt-7 flex flex-wrap gap-x-4 gap-y-3" role="tablist" aria-label="Univers maquillage">
          {tabs.map((tab) => (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab?.id === tab.id}
              key={tab.id}
              onClick={() => setSelected(tab.id)}
              className={`rounded-full px-3 py-1 font-home-copy text-[10px] font-bold uppercase tracking-[.1em] transition-colors ${
                activeTab?.id === tab.id ? 'bg-[#F4C6D0]/50 text-[#66002C]' : 'text-[#130A0A]/55 hover:text-[#66002C]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-4" role="tabpanel">
        {shown.map((product) => (
          <Link key={product.id} to={`/produit/${product.id}`} className="group border border-[#66002C]/20 bg-white p-2 transition-colors hover:border-[#66002C] md:p-3">
            <div className="overflow-hidden bg-[#fff]">
              <ProductVisual product={product} className="aspect-square transition-transform duration-500 group-hover:scale-[1.04]" />
            </div>
            <p className="mt-2 line-clamp-2 min-h-8 font-home-copy text-[9px] font-bold uppercase leading-4 text-[#130A0A]">{product.name}</p>
            <p className="mt-1 font-home-copy text-[11px] font-bold text-[#66002C]">{formatPrice(product.price)}</p>
          </Link>
        ))}
        {!shown.length && (
          <p className="col-span-2 py-10 font-home-copy text-sm text-[#130A0A]/65">
            Cette sélection arrive bientôt. Découvrez nos essentiels maquillage.
          </p>
        )}
      </div>
    </section>
  )
}

function ShopTheLook({ products }: { products: Product[] }) {
  const looks = [
    { title: 'Le regard', image: '/imgs/cat/cat1.png', category: 'maquillage', subcategory: 'yeux' },
    { title: 'L’éclat naturel', image: '/imgs/hero/visage.png', category: 'maquillage', subcategory: 'teint' },
    { title: 'Les lèvres', image: '/imgs/hero/maquillage.png', category: 'maquillage', subcategory: 'levres' },
    { title: 'Le rituel parfumé', image: '/imgs/cat/cat3.png', category: 'parfum', subcategory: '' },
    { title: 'Le soin au quotidien', image: '/imgs/cat/cat2.png', category: 'soin', subcategory: '' },
  ]

  return (
    <section className="relative w-full overflow-hidden bg-[#66002C] pb-12 pt-16 text-[#F4C6D0] md:pb-14 md:pt-20">
      <div className="mx-auto max-w-[1440px] px-5 md:px-10">
        <div className="mb-8 flex flex-col items-center text-center md:mb-9">

          <h2 className="mb-8 font-home-display text-[clamp(48px,8vw,104px)] font-extrabold uppercase leading-[.9] tracking-[-.055em] text-white">Shop the look</h2>
          
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-5">
          {looks.map((look, index) => {
            const product =
              products.find((candidate) => candidate.category === look.category && candidate.subcategory === look.subcategory) ??
              products.find((candidate) => candidate.category === look.category)
            return (
              <Link
                key={look.title}
                to={`/?cat=${look.category}`}
                className={`group relative aspect-[4/5] w-full overflow-hidden bg-[#F4C6D0] ${index === 2 ? 'md:-translate-y-3' : ''}`}
              >
                <ResponsiveImage
                  src={look.image}
                  alt=""
                  sizes="(min-width: 1280px) 240px, (min-width: 768px) 30vw, 50vw"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#130A0A]/70 via-transparent to-transparent" />
                
                    <span className="absolute bottom-3 left-3 right-3 block font-home-copy text-[15px] font-extrabold  text-white">{look.title}</span>
               
               
              </Link>
            )
          })}
        </div>
      </div>
    </section>
  )
}

function CollectionShowcase({ onCategory }: { onCategory: (category: string) => void }) {
  const available = CATEGORIES.filter((category) => category.id in CATALOG_HERO)
  const [selected, setSelected] = useState(available[0]?.id ?? 'maquillage')
  const active = available.find((category) => category.id === selected) ?? available[0]
  if (!active) return null
  const image = CATALOG_HERO[active.id]?.image ?? '/imgs/hero/maquillage.png'

  return (
    <section className="relative min-h-[520px] overflow-hidden bg-[#66002C] md:min-h-[680px]">
      <ResponsiveImage
        src={image}
        alt=""
        sizes="100vw"
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
      />
      <div className="absolute inset-0 bg-gradient-to-r from-[#130A0A]/80 via-[#130A0A]/35 to-transparent" />
      <div className="relative mx-auto flex min-h-[520px] max-w-[1288px] flex-col justify-end px-5 py-10 md:min-h-[680px] md:flex-row md:items-end md:justify-between md:px-12 md:py-14">
        <div>
          <p className="mb-4 font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#F4C6D0]">Les univers ROSERA</p>
          <div className="flex flex-col items-start gap-1">
            {available.map((category) => (
              <button
                key={category.id}
                type="button"
                onMouseEnter={() => setSelected(category.id)}
                onFocus={() => setSelected(category.id)}
                onClick={() => onCategory(category.id)}
                className={`font-home-display text-left text-[clamp(30px,4.2vw,58px)] font-extrabold uppercase leading-[1.02] tracking-[-.04em] transition-colors ${
                  selected === category.id ? 'bg-[#66002C]/85 px-3 text-[#F4C6D0]' : 'text-[#F4C6D0]/75 hover:text-white'
                }`}
              >
                {category.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onCategory(active.id)}
          className="mt-7 inline-flex min-h-11 w-fit items-center gap-2 bg-[#F4C6D0] px-5 font-home-copy text-[10px] font-extrabold uppercase tracking-[.12em] text-[#66002C] transition-colors hover:bg-white md:mb-1"
        >
          Je shoppe
        </button>
      </div>
    </section>
  )
}

function Reassurance() {
  const benefits = [
    { icon: PackageCheck, title: 'Livraison offerte', copy: `Dès ${formatPrice(SHOP.freeShippingFrom)} d’achat` },
    { icon: CreditCard, title: 'Paiement sécurisé', copy: 'Payez en toute simplicité' },
    { icon: RotateCcw, title: 'Retours faciles', copy: `Sous ${SHOP.returnDays} jours` },
    { icon: Sparkles, title: 'Une attention offerte', copy: 'Avec votre commande' },
  ]
  return (
    <section className="bg-[#F4C6D0] px-5 py-12 md:px-12 md:py-14">
      <div className="mx-auto grid max-w-[1288px] grid-cols-2 gap-7 md:grid-cols-4 md:gap-5">
        {benefits.map(({ icon: Icon, title, copy }) => (
          <div key={title} className="flex flex-col items-center text-center text-[#66002C]">
            <span className="grid h-10 w-10 place-items-center rounded-full border border-[#130A0A]/60 text-[#130A0A]">
              <Icon size={18} strokeWidth={1.5} />
            </span>
            <h3 className="mt-3 font-home-display text-[12px] font-extrabold uppercase tracking-[.04em]">{title}</h3>
            <p className="mt-1 font-home-copy text-[10px] font-semibold text-[#130A0A]/75">{copy}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

export default function HomeExperience({
  products,
  onBrowse,
  onCategory,
}: {
  products: Product[]
  onBrowse: () => void
  onCategory: (category: string) => void
}) {
  const slidesQuery = useQuery({
    queryKey: queryKeys.homepageSlides,
    queryFn: fetchHomepageSlides,
    staleTime: 5 * 60_000,
  })
  const slides = slidesQuery.data?.length ? slidesQuery.data : FALLBACK_SLIDES
  const mobile = useIsMobile()
  // Chargés une fois pour les deux blocs : deux appels pourraient rendre
  // deux instants différents, et le bandeau annoncerait un compte que le
  // carrousel dément.
  const avis = useShopReviews()
  const makeupProducts = useMemo(() => products.filter((product) => product.category === 'maquillage'), [products])
  const blushProducts = useMemo(
    () => expandShadeGroups(makeupProducts.filter((product) => /cream blush/i.test(product.name))).slice(0, 8),
    [makeupProducts],
  )
  const homeSelection = useMemo(() => {
    const blushIds = new Set(blushProducts.map((product) => product.id))
    return interleaveProductsByBrand(products.filter((product) => !blushIds.has(product.id))).slice(0, 8)
  }, [products, blushProducts])
  const popular = useMemo(() => {
    const bestSellers = products.filter((product) => product.isBestSeller)
    if (bestSellers.length) return interleaveProductsByBrand(bestSellers).slice(0, 8)
    return interleaveProductsByBrand(
      makeupProducts.filter((product) => !blushProducts.some((blush) => blush.id === product.id)),
    ).slice(0, 8)
  }, [products, makeupProducts, blushProducts])

  useEffect(() => {
    if (slidesQuery.error) {
      console.error('Impossible de charger les bannières de la page d’accueil.', slidesQuery.error)
    }
  }, [slidesQuery.error])

  return (
    <div className="overflow-hidden bg-white text-[#130A0A]">
      {mobile
        ? <LandingHero slides={slides} onBrowse={onBrowse} />
        : (
          <div>
            <HomeScrollStory media={slides} onBrowse={onBrowse} />
          </div>
        )}

      <div className="bg-[#66002C] py-3 text-[#F4C6D0]">
        <div className="home-marquee-track flex w-max items-center gap-8 whitespace-nowrap font-home-display text-[15px] font-extrabold uppercase tracking-[.08em] md:text-[18px]" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index}>BEAUTY WITHOUT COMPROMISE <span className="px-3 text-white/80"></span> LA BEAUTÉ, SELON VOUS</span>
          ))}
        </div>
      </div>

      {/* La note globale juste sous la bannière : c'est la première question
          d'une visiteuse venue d'une recherche, et y répondre ne doit pas
          demander de faire défiler la page. Le bloc s'efface tant qu'aucun
          avis n'est publié — « 0 avis » dirait l'inverse de ce qu'on attend
          de lui. */}
      <ShopReviewBadge resume={avis} />

      {homeSelection.length > 0 && (
        <ProductRail
          title="Pour tous les univers"
          subtitle="Parfums, soins et maquillage de marques choisies pour vous."
          products={homeSelection}
          onBrowse={onBrowse}
        />
      )}

      <ComplexionEdit products={products} />

      {/* Les récits, plus bas : la note rassure, le détail convainc, mais il
          demande qu'on le lise — sa place n'est pas en tête de page. */}
      <div className="mx-auto w-full max-w-[1288px] px-5 md:px-12">
        <ShopReviewsCarousel resume={avis} />
      </div>

      <section className="relative isolate flex min-h-[480px] items-end overflow-hidden bg-[#130A0A] md:min-h-[640px]">
        <ResponsiveImage
          src="/imgs/hero/maquillage.png"
          alt=""
          sizes="100vw"
          className="absolute inset-0 -z-10 h-full w-full object-cover"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-[#130A0A]/85 via-[#130A0A]/10 to-transparent" />
        <div className="mx-auto w-full max-w-[1288px] px-5 pb-12 md:px-12 md:pb-16">
          <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#F4C6D0]">ROSERA · La beauté, selon vous</p>
          <h2 className="mt-4 max-w-[900px] font-home-display text-[clamp(38px,5vw,68px)] font-extrabold uppercase leading-[.98] tracking-[-.04em] text-[#F4C6D0]">
            Ma beauté. Mes règles.
          </h2>
          <button type="button" onClick={() => onCategory('maquillage')} className="mt-6 inline-flex items-center gap-2 pb-1 font-home-copy text-[10px] font-extrabold uppercase tracking-[.14em] text-white transition-opacity hover:opacity-70">
            Explorer le maquillage
          </button>
        </div>
      </section>

      {popular.length > 0 && (
        <ProductRail
          title={products.some((product) => product.isBestSeller) ? 'Les plus plébiscités' : 'Les essentiels maquillage'}
          subtitle={products.some((product) => product.isBestSeller)
            ? 'Les références signalées comme meilleures ventes dans notre catalogue.'
            : 'Des indispensables pour compléter votre trousse beauté.'}
          products={popular}
          onBrowse={onBrowse}
        />
      )}

      <ShopTheLook products={products} />
      <CollectionShowcase onCategory={onCategory} />

      <section className="bg-[#66002C] px-5 py-16 text-center text-white md:py-20">
        <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.22em] text-[#F4C6D0]">Notre promesse</p>
        <h2 className="mt-3 font-home-display text-[clamp(28px,4vw,48px)] font-extrabold uppercase tracking-[-.035em] text-[#F4C6D0]">
          Beauty without compromise
        </h2>
        <p className="mx-auto mt-4 max-w-xl font-home-copy text-sm leading-7 text-white/85">
          Des essentiels beauté choisis avec soin, pour vous accompagner sans jamais dicter vos règles.
        </p>
      </section>

      <section className="mx-auto grid max-w-[1288px] gap-8 px-5 py-16 md:grid-cols-2 md:items-center md:gap-14 md:px-12 md:py-24">
        <div className="relative min-h-[300px] overflow-hidden bg-[#F4C6D0] md:min-h-[440px]">
          <ResponsiveImage
            src="/imgs/hero/visage.png"
            alt="Des visages et des beautés singulières"
            sizes="(min-width: 768px) 50vw, 100vw"
            className="absolute inset-0 h-full w-full object-cover"
          />
        </div>
        <div className="mx-auto max-w-lg text-center">
          <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#66002C]">À propos de ROSERA</p>
          <h2 className="mt-3 font-home-display text-[clamp(28px,3vw,40px)] font-extrabold uppercase leading-[1.02] tracking-[-.035em] text-[#66002C]">
            La beauté, selon vous.
          </h2>
          <p className="mt-5 font-home-copy text-sm leading-7 text-[#130A0A]/75">
            ROSERA rassemble maquillage, soins et parfums pour créer un univers où chacune peut choisir ce qui lui ressemble.
            Parce que la beauté n’a pas une seule définition : elle se découvre, se partage et se porte librement.
          </p>
          <Link to={ROUTES.about} className="mt-6 inline-flex items-center gap-2 pb-1 font-home-copy text-[10px] font-extrabold uppercase tracking-[.12em] text-[#66002C] transition-opacity hover:opacity-70">
            Découvrir notre univers
          </Link>
        </div>
      </section>

      <Reassurance />

      <section className="px-5 py-14 text-center md:py-16">
        <p className="font-home-copy text-[10px] font-bold uppercase tracking-[.2em] text-[#66002C]">L’univers ROSERA</p>
        <h2 className="mt-3 font-home-display text-[clamp(28px,3vw,40px)] font-extrabold uppercase tracking-[-.035em] text-[#66002C]">À vous de choisir la suite.</h2>
        <button type="button" onClick={onBrowse} className="mt-6 inline-flex min-h-12 items-center gap-3 bg-[#66002C] px-6 font-home-copy text-[10px] font-extrabold uppercase tracking-[.12em] text-[#F4C6D0] transition-colors hover:bg-[#7D1B48]">
          Explorer tous les produits
        </button>
      </section>
    </div>
  )
}
