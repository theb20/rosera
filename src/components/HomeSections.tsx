import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SHOWCASE_MEDIA } from '../data/home'
import type { BackgroundMedia, ShowcaseItem } from '../data/home'
import { CATEGORIES } from '../data/products'
import type { Category, Product } from '../data/products'
import ProductCard from './ProductCard'
import StarRating from './StarRating'
import Logo from './Logo'
import Card from './Card'
import Handwriting from './Handwriting'
import ResponsiveImage from './ResponsiveImage'

export { StarRating }

/** Palettes du bandeau de section : sur fond clair, ou posé sur un visuel. */
const headerTones = {
  dark: {
    title: 'text-[#2a2a2e]',
    subtitle: 'text-[#6b6b73]',
    link: 'border-[#2a2a2e] text-[#2a2a2e]',
  },
  light: {
    title: 'text-white',
    subtitle: 'text-white/85',
    link: 'border-white text-white',
  },
} as const

export function SectionHeader({
  title,
  subtitle,
  link,
  className,
  tone = 'dark',
  align = 'between',
  titleClassName = 'text-[clamp(28px,3vw,40px)]',
  subtitleClassName = 'text-sm',
  linkLabel = 'Tout voir',
}: {
  title: ReactNode
  subtitle?: ReactNode
  link?: string
  className?: string
  /** `light` quand le bandeau est posé sur une image ou un fond sombre. */
  tone?: keyof typeof headerTones
  /** `center` empile et centre le tout : titre, sous-titre, puis lien. */
  align?: 'between' | 'center'
  /** Remplace la taille du titre — ne s’y ajoute pas : deux tailles concurrentes
   *  sur la même propriété se départagent par l’ordre de la feuille de styles. */
  titleClassName?: string
  /** Idem pour le sous-titre. Accepte aussi une police : `dancing`, `zeyada`. */
  subtitleClassName?: string
  linkLabel?: string
}) {
  const colors = headerTones[tone]
  // Une ombre portée discrète : le texte tient même sur une zone claire de l’image.
  const shadow = tone === 'light' ? '[text-shadow:0_1px_12px_rgba(0,0,0,.55)]' : ''

  const centered = align === 'center'

  return (
    <div
      className={`mb-6 flex gap-5 ${
        centered ? 'flex-col items-center text-center' : 'items-start justify-between max-sm:flex-col'
      } ${className || ''}`}
    >
      <div className={shadow}>
        <h2
          data-fx={typeof title === 'string' && title ? 'split' : undefined}
          className={`dancing font-normal tracking-[-.025em] ${titleClassName} ${colors.title}`}
        >
          {title}
        </h2>
        {subtitle && (
          <p
            data-fx={typeof subtitle === 'string' ? 'reveal' : undefined}
            data-fx-delay="0.15"
            className={`mt-2 max-w-[900px] leading-relaxed ${subtitleClassName} ${colors.subtitle}`}
          >
            {subtitle}
          </p>
        )}
      </div>
      {link && (
        <Link
          className={`shrink-0 border-b pb-1 text-xs ${centered ? '' : 'mt-2'} ${colors.link} ${shadow}`}
          to={link}
        >
          {linkLabel}
        </Link>
      )}
    </div>
  )
}

export function CarouselArrow({
  direction,
  onClick,
  label,
}: {
  direction: 'left' | 'right'
  onClick: () => void
  label: string
}) {
  const Icon = direction === 'left' ? ArrowLeft : ArrowRight
  return (
    <button
      className={`absolute top-[40%] z-10 grid h-[38px] w-[38px] -translate-y-1/2 place-items-center rounded-full border border-[#f5f5f6] bg-white/95 text-[#2a2a2e] ${direction === 'left' ? 'left-2' : 'right-2'}`}
      onClick={onClick}
      aria-label={label}
      type="button"
    >
      <Icon size={20} strokeWidth={1.6} />
    </button>
  )
}

/**
 * Le h1 suit le slide affiché : les autres sont masqués aux lecteurs d’écran,
 * donc le poser sur le premier laisserait la page sans titre de niveau 1.
 */
const heroTitleClass =
  'w-full break-words font-display text-[clamp(32px,4.4vw,62px)] font-semibold leading-[1.05] tracking-[-0.03em] [text-shadow:0_2px_24px_rgba(0,0,0,.45)]'

/** Temps d’affichage d’un slide avant de passer au suivant. */
const SLIDE_INTERVAL = 6000
/** Distance minimale, en px, pour qu’un geste compte comme un balayage. */
const SWIPE_THRESHOLD = 50
/** Durée de la transition d’un slide à l’autre. */
const SLIDE_DURATION = 1100

export type HeroTransition = 'slide' | 'book'

/** Glissement latéral : accélère puis freine. */
const EASE_SLIDE = 'cubic-bezier(.45,0,.2,1)'
/** Page qui se tourne : départ lent, comme une feuille qu’on soulève. */
const EASE_BOOK = 'cubic-bezier(.62,.03,.3,1)'

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export function HeroCarousel({
  media,
  transition = 'book',
}: {
  media: BackgroundMedia[]
  transition?: HeroTransition
}) {
  const activeIndexRef = useRef(0)
  /** Position de départ du geste (doigt ou souris). */
  const dragStartX = useRef<number | null>(null)
  /** Date avant laquelle un nouveau geste de molette est ignoré. */
  const gestureLockUntil = useRef(0)
  const [activeIndex, setActiveIndex] = useState(0)
  /** Coupe l’animation le temps d’un rendu, pour le bouclage dernier ↔ premier. */
  const [instant, setInstant] = useState(false)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    activeIndexRef.current = activeIndex
  }, [activeIndex])

  const goTo = useCallback((index: number) => {
    const previous = activeIndexRef.current
    if (index === previous) return

    // Bouclage : en mode livre, repasser du dernier au premier rabattrait
    // toutes les pages d’un coup ; en mode glissement, la bande défilerait
    // en sens inverse sur toute sa longueur. On fait le retour sans animation.
    const isWrap =
      (index === 0 && previous === media.length - 1) ||
      (previous === 0 && index === media.length - 1)

    if (isWrap) {
      setInstant(true)
      // Deux frames : la première applique la position sans transition,
      // la seconde réarme l’animation pour les navigations suivantes.
      requestAnimationFrame(() => requestAnimationFrame(() => setInstant(false)))
    }

    activeIndexRef.current = index
    setActiveIndex(index)
  }, [media.length])

  useEffect(() => {
    if (media.length < 2 || reducedMotion) return
    const timer = window.setInterval(
      () => goTo((activeIndexRef.current + 1) % media.length),
      SLIDE_INTERVAL,
    )
    return () => window.clearInterval(timer)
  }, [media.length, reducedMotion, goTo])

  const slideStyle = (index: number): React.CSSProperties => {
    const duration = instant || reducedMotion ? 0 : SLIDE_DURATION

    if (transition === 'book') {
      // La page pivote autour de son bord gauche. Passé 90°, `backfaceVisibility`
      // la masque : on ne voit jamais son dos en miroir, ni son débordement.
      const turned = index < activeIndex
      return {
        transformOrigin: 'left center',
        transform: `rotateY(${turned ? -180 : 0}deg)`,
        backfaceVisibility: 'hidden',
        // Les pages déjà lues restent au-dessus, comme dans un livre ouvert.
        zIndex: media.length - index,
        transition: `transform ${duration}ms ${EASE_BOOK}`,
      }
    }

    return {
      transform: `translateX(${(index - activeIndex) * 100}%)`,
      zIndex: index === activeIndex ? 1 : 0,
      transition: `transform ${duration}ms ${EASE_SLIDE}`,
    }
  }

  /** Avance ou recule d’exactement une campagne. */
  const step = useCallback((direction: 1 | -1) => {
    if (media.length < 2) return
    goTo((activeIndexRef.current + direction + media.length) % media.length)
  }, [goTo, media.length])

  // Balayage au doigt comme à la souris : Pointer Events couvre les deux.
  const onPointerDown = (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    dragStartX.current = event.clientX
  }

  const onPointerUp = (event: React.PointerEvent) => {
    const from = dragStartX.current
    dragStartX.current = null
    // En deçà du seuil, c’est un clic (sur le lien de la campagne), pas un balayage.
    if (from === null) return
    const delta = event.clientX - from
    if (Math.abs(delta) < SWIPE_THRESHOLD) return
    step(delta < 0 ? 1 : -1)
  }

  // Balayage à deux doigts sur pavé tactile, qui n’émet pas d’événement pointeur.
  const onWheel = (event: React.WheelEvent) => {
    // Geste horizontal seulement : le défilement vertical reste à la page.
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) < 12) return
    // Un pavé tactile émet des dizaines d’événements par geste : on n’en retient qu’un.
    const now = performance.now()
    if (now < gestureLockUntil.current) return
    gestureLockUntil.current = now + SLIDE_DURATION
    step(event.deltaX > 0 ? 1 : -1)
  }

  return (
    <section className="relative border overflow-hidden" aria-label="Campagnes à la une">
      <div
        className="relative aspect-[3.1/1] min-h-[760px] w-full max-h-[220px] max-md:aspect-auto max-md:min-h-[440px]"
        style={{
          perspective: transition === 'book' ? '2200px' : undefined,
          // Le geste horizontal nous revient, le vertical fait défiler la page.
          touchAction: 'pan-y',
        }}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragStartX.current = null }}
        onWheel={onWheel}
      >
        {media.map((item, index) => (
          <div
            className="absolute inset-0 overflow-hidden bg-slate-950"
            key={item.id}
            style={slideStyle(index)}
            aria-hidden={index !== activeIndex}
            inert={index !== activeIndex}
          >
            {item.type === 'video'
              ? (
                <video
                  className="absolute inset-0 h-full w-full object-cover"
                  src={item.src}
                  autoPlay={index === activeIndex}
                  muted
                  loop
                  playsInline
                  preload={index === activeIndex ? 'auto' : 'none'}
                  aria-label={item.alt}
                />
              )
              : (
                <ResponsiveImage
                  className="absolute inset-0 h-full w-full object-cover"
                  src={item.src}
                  alt={item.alt ?? ''}
                  loading={index === 0 ? 'eager' : 'lazy'}
                  fetchPriority={index === 0 ? 'high' : 'auto'}
                  sizes="100vw"
                />
              )}
            {/* Voile de lisibilité : assombrit le bas (texte mobile pleine largeur)
                puis renforce le coin droit, où se trouve le bloc sur desktop. */}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/50 via-black/0 via-45% to-transparent" />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-black/35 via-transparent to-black/15" />

              {/*
                Un seul bloc de titre, en bas à gauche.

                Il y en avait deux : le même titre en haut à gauche et en bas
                à droite, chacun dans sa taille. Deux fois le même mot sur la
                même image ne fait pas une composition, cela fait un doublon —
                et les lecteurs d'écran l'annonçaient deux fois.

                En bas à gauche parce que c'est là que le dégradé assombrit
                l'image, donc là où du texte blanc reste lisible quelle que
                soit la photographie.
              */}
              <div className="absolute bottom-[10%] left-[6%] z-10 flex w-[min(560px,88vw)] flex-col items-start gap-6 text-start text-white max-md:bottom-[52px] max-md:left-5 max-md:right-5 max-md:w-auto">
                {index === activeIndex
                  ? <h1 className={heroTitleClass}>{item.title}</h1>
                  : <h2 className={heroTitleClass}>{item.title}</h2>}

                <Link
                  className="inline-flex h-12 items-center justify-center bg-white px-8 text-[11px] font-medium uppercase tracking-[0.14em] text-[#111113] transition-colors hover:bg-white/90"
                  to="/"
                >
                  Découvrir la collection
                </Link>
              </div>
          </div>
        ))}
      </div>
      {media.length > 1 && (
        <>
          <button
            className="absolute rounded-full left-20 top-1/2 z-20 grid h-[42px] w-[38px] -translate-y-1/2 place-items-center bg-black/10 text-white"
            aria-label="Campagne précédente"
            type="button"
            onClick={() => goTo((activeIndexRef.current - 1 + media.length) % media.length)}
          >
            <ArrowLeft size={28} />
          </button>

          <button
            className="absolute rounded-full right-20 top-1/2 z-20 grid h-[42px] w-[38px] -translate-y-1/2 place-items-center bg-black/10 text-white"
            aria-label="Campagne suivante"
            type="button"
            onClick={() => goTo((activeIndexRef.current + 1) % media.length)}
          >
            <ArrowRight size={28} />
          </button>

         
        </>
      )}
    </section>
  )
}

function CategoryChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={` p-4 text-[11px] mb-4 uppercase tracking-[0.12em] font-normal transition-colors ${
        active
          ? ' bg-black text-white'
          : ' bg-gray-100 text-[#2a2a2e] hover:border-[#6b6b73] hover:text-[#2a2a2e]'
      }`}
    >
      {label}
    </button>
  )
}

export function ProductRail({
  title,
  subtitle,
  link,
  linkLabel,
  products,
}: {
  title: string
  subtitle?: string
  link?: string
  linkLabel?: string
  products: Product[]
}) {
  const railRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const [selected, setSelected] = useState<Category | 'all'>('all')

  // Seules les catégories réellement présentes dans ce rail : un filtre qui
  // ne renverrait aucun produit n’a pas lieu d’être proposé.
  const available = useMemo(
    () => CATEGORIES.filter((category) => products.some((product) => product.category === category.id)),
    [products],
  )

  // Si la liste de produits change et que la catégorie choisie en disparaît,
  // on retombe sur « Tout » plutôt que d’afficher un rail vide.
  const activeCategory = available.some((category) => category.id === selected) ? selected : 'all'

  const visibleProducts = useMemo(
    () => (activeCategory === 'all' ? products : products.filter((product) => product.category === activeCategory)),
    [products, activeCategory],
  )

  useEffect(() => {
    const rail = railRef.current
    if (!rail) return

    const updateArrows = () => {
      setCanScrollLeft(rail.scrollLeft > 0)
      setCanScrollRight(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 1)
    }

    updateArrows()
    rail.addEventListener('scroll', updateArrows, { passive: true })
    const observer = new ResizeObserver(updateArrows)
    observer.observe(rail)
    return () => {
      rail.removeEventListener('scroll', updateArrows)
      observer.disconnect()
    }
  }, [visibleProducts])

  const selectCategory = (category: Category | 'all') => {
    setSelected(category)
    // La sélection précédente pouvait être défilée : on revient au début,
    // sinon le rail filtré s’ouvre sur une zone vide.
    railRef.current?.scrollTo({ left: 0, behavior: 'smooth' })
  }

  const scroll = (direction: -1 | 1) => {
    const rail = railRef.current
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * 0.85, behavior: 'smooth' })
  }

  return (
    <section className="mt-[8px]">
      <SectionHeader title={title} subtitle={subtitle} link={link} linkLabel={linkLabel} />
      {available.length > 1 && (
        <div
          className="mb-6 flex flex-wrap gap-2"
          role="group"
          aria-label={title ? `Filtrer : ${title}` : 'Filtrer par catégorie'}
        >
          <CategoryChip
            label="Tout"
            active={activeCategory === 'all'}
            onClick={() => selectCategory('all')}
          />
          {available.map((category) => (
            <CategoryChip
              key={category.id}
              label={category.label}
              active={activeCategory === category.id}
              onClick={() => selectCategory(category.id)}
            />
          ))}
        </div>
      )}
      <div className="relative">
        <div
          className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-0 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          ref={railRef}
          data-fx="stagger"
        >
          {visibleProducts.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>
        {canScrollLeft && <CarouselArrow direction="left" label="Défiler vers la gauche" onClick={() => scroll(-1)} />}
        {canScrollRight && <CarouselArrow direction="right" label="Défiler vers la droite" onClick={() => scroll(1)} />}
      </div>
    </section>
  )
}

const holidayCards = [
  {
    title: 'Moins de 10 000 FCFA',
    copy: 'De jolies attentions à petit prix.',
    href: '/imgs/flyers/card1.png',
    badge: 'Dès 4 500 FCFA',
    productId: 'bonnet-satin',
    tone: 'from-rose-100 via-stone-100 to-rose-300',
  },
  {
    title: 'Pour elle',
    copy: 'Parfums signature et rituels de beauté.',
    href: '/imgs/flyers/card2.png',
    badge: 'Best-seller',
    productId: 'edp-rose-nuit',
    tone: 'from-rose-200 via-pink-100 to-rose-400',
  },
  {
    title: 'Pour lui',
    copy: 'Barbe, soin et parfums boisés.',
    href: '/imgs/flyers/card3.png',
    badge: 'Nouveau',
    productId: 'edp-cuir-vetiver',
    tone: 'from-slate-800 via-stone-700 to-amber-700',
  },
  {
    title: 'Coffrets prêts à offrir',
    copy: 'Déjà emballés, il ne manque que le ruban.',
    href: '/imgs/flyers/card4.png',
    badge: "Jusqu'à -12 %",
    productId: 'coffret-rose',
    tone: 'from-amber-100 via-yellow-100 to-amber-400',
  },
]

const giftServices = [
  { icon: 'Gift', title: 'Emballage cadeau offert', copy: 'À cocher dans votre panier.' },
  { icon: 'PenLine', title: 'Message personnalisé', copy: 'Glissé dans votre colis.' },
  { icon: 'Clock', title: 'Livré avant Noël', copy: 'Pour toute commande avant le 20 décembre.' },
]                                                                                                         
 
export function HolidayEdit() {
  return (
    <section className="mt-[72px]">
      <div className="px-10">
      <SectionHeader
        title="Une sélection festive"
        subtitle="Célébrez les beaux moments avec des créations parfumées et des présents choisis avec soin."
        link="/"
        linkLabel="Découvrir les idées cadeaux"
      />
      </div>
      <div className="grid grid-cols-4 gap-1 max-md:grid-cols-2 max-sm:gap-y-6">
        {holidayCards.map(({ title, copy, href }, i) => (
          <Link className="min-w-0" to="/" key={title}>
            <div data-fx="mask" data-fx-delay={i * 0.08} className="relative grid aspect-[1.08/1] place-items-center overflow-hidden">
              <img src={href} alt="" className="absolute inset-0 h-full w-full object-cover" />
            </div>
            <div data-fx="reveal" data-fx-delay={0.3 + i * 0.08}>
              <h3 className="mx-3 mt-4 text-[31px] zeyada font-normal text-[#2a2a2e] max-sm:text-lg">{title}</h3>
              <p className="mx-3 mt-1 text-[13px] leading-relaxed text-[#6b6b73]">{copy}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}

const stories = [
  { title: 'Gravure offerte', copy: 'Une signature personnelle pour rendre votre parfum unique.', action: 'Personnaliser mon parfum', src: '/imgs/flyers/card5.png' },
  { title: 'Une attention parfumée', copy: 'Une délicate surprise accompagne votre commande.', action: 'Découvrir votre cadeau', src: '/imgs/flyers/card6.png' },
  { title: 'L’art d’offrir', copy: 'Des écrins raffinés pour célébrer les moments précieux.', action: 'Sublimer votre cadeau', src: '/imgs/flyers/card7.png' },
]

export function MaisonStories() {
  return (
    <section data-fx="stagger" className="mt-[78px] grid grid-cols-3 gap-[22px] max-md:grid-cols-1 max-md:gap-8">
      {stories.map(({ title, copy, action, src }) => (
        <article key={title}>
          <div data-fx="parallax" data-fx-speed="0.12" className="relative grid aspect-[1.55/1] place-items-center overflow-hidden">
            <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
          </div>
          <h3 className="mx-2 mt-5 font-display text-[25px] font-normal text-[#2a2a2e]">{title}</h3>
          <p className="mx-2 mt-2 min-h-[62px] text-sm leading-relaxed text-[#6b6b73] max-md:min-h-0">{copy}</p>
          <Link className="mx-2 mt-4 inline-block border-b border-[#2a2a2e] pb-1 text-[11px] uppercase tracking-[.08em] text-[#2a2a2e]" to="/">{action}</Link>
        </article>
      ))}
    </section>
  )
}

const collections = [
  { title: 'Éclat rouge', copy: 'Une fragrance lumineuse et enveloppante.', src: 'https://i.pinimg.com/474x/3a/3e/06/3a3e0638b3e49ba8f0fe8619da96aaa8.jpg' },
  { title: 'Oud précieux', copy: 'Un sillage profond aux notes boisées.', src: 'https://i.pinimg.com/1200x/55/38/17/553817a47d3ce90a46648ddff24d4096.jpg' },
  { title: 'Satin de soie', copy: 'Une douceur délicate, comme une étoffe.', src: 'https://i.pinimg.com/736x/8d/e6/46/8de64609e35c80fba0afb12be46eb68e.jpg' },
  { title: 'Soir ambré', copy: 'La chaleur d’une soirée parisienne.', src: 'https://i.pinimg.com/736x/a9/b9/5e/a9b95ec530b8e75dd1185b8c4bd2cecd.jpg' },
]

export function CollectionGallery() {
  return (
    <section className="mt-[82px]">
      <SectionHeader
        title="Les collections"
        subtitle="Des créations singulières pour exprimer chaque facette de votre personnalité."
        link="/"
        linkLabel="Découvrir toutes les collections"
      />
      <div className="grid grid-cols-4 gap-1 max-md:grid-cols-2">
        {collections.map(({ title, copy, src }, i) => (
          <Link className="min-w-0" to="/" key={title}>
            <div data-fx="mask" data-fx-delay={i * 0.1} className="relative grid aspect-[.94/1] place-items-center overflow-hidden">
              <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
            </div>
            <h3 className="mt-4 zeyada text-[30px] font-normal text-[#2a2a2e]">{title}</h3>
            <p className="mt-1 min-h-10 text-xs leading-relaxed text-[#6b6b73]">{copy}</p>
            <span className="mt-3 inline-block border-b border-[#2a2a2e] pb-1 text-[10px] uppercase tracking-[.1em] text-[#2a2a2e]">Découvrir</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

/**
 * Grille de visuels : images et vidéos mêlées, alimentée par SHOWCASE_MEDIA.
 * Chaque tuile apparaît en fondu ascendant à l’entrée dans le champ, en cascade.
 */
export function MaisonFilm({ media = SHOWCASE_MEDIA }: { media?: ShowcaseItem[] }) {
  const gridRef = useRef<HTMLDivElement>(null)
  const [revealed, setRevealed] = useState(false)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    // Pas d’animation à respecter : on affiche tout, sans observer.
    if (reducedMotion) {
      setRevealed(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setRevealed(true)
        // L’apparition ne joue qu’une fois : inutile de continuer à observer.
        observer.disconnect()
      },
      { threshold: 0.15 },
    )
    observer.observe(grid)
    return () => observer.disconnect()
  }, [reducedMotion])

  return (
    <section className="mt-[78px] max-md:mt-14" aria-label="Le petit théâtre des grands bonheurs">
     
      <div
        ref={gridRef}
        className="relative grid grid-flow-row-dense grid-cols-11 max-md:grid-cols-2"
      >
        {/* Centré sur la grille, dans les deux axes.
            pointer-events-none : la couche recouvre toute la grille ; sans elle,
            plus aucune tuile ne serait cliquable. Le lien reprend la main. */}
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center px-10 max-md:px-3">
          <SectionHeader
            title={
              <Handwriting play={revealed} duration={2600}>
                Le petit théâtre des grands bonheurs
              </Handwriting>
            }
            subtitle={
              /* Part quand la plume achève le titre, pour qu’on lise l’un puis l’autre. */
              <Handwriting play={revealed} duration={1400} delay={2300}>
                Images et films de nos collections, à parcourir comme une vitrine.
              </Handwriting>
            }
            link="/"
            linkLabel="Découvrir"
            tone="light"
            align="center"
            titleClassName="text-[clamp(38px,5.2vw,84px)] leading-[1.05]"
            subtitleClassName="dancing text-[clamp(17px,1.9vw,28px)]"
            className="mb-0 [&_a]:pointer-events-auto"
          />
        </div>
        {/* Dégradé posé sur toute la grille.
            z-10 : sans lui il passe sous les tuiles, qui sont peintes après.
            pointer-events-none : sinon il intercepte tous les clics. */}
        <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-black/30 via-black/65 via-55% to-black/30" />
        {media.map((item, index) => (
          <ShowcaseTile
            key={item.id}
            item={item}
            revealed={revealed}
            reducedMotion={reducedMotion}
            /* Cascade : chaque tuile part un cran après la précédente. */
            delay={reducedMotion ? 0 : index * 90}
          />
        ))}
      </div>
    </section>
  )
}

function ShowcaseTile({
  item,
  revealed,
  reducedMotion,
  delay,
}: {
  item: ShowcaseItem
  revealed: boolean
  reducedMotion: boolean
  delay: number
}) {
  const visual =
    item.type === 'video' ? (
      <video
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]"
        src={item.src}
        poster={item.poster}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-label={item.alt}
      />
    ) : (
      <img
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]"
        src={item.src}
        alt={item.alt ?? ''}
        loading="lazy"
        decoding="async"
      />
    )

  return (
    <Card
      className={`group transition-[opacity,transform] duration-700 ease-out ${
        revealed || reducedMotion ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
      }`}
      style={{ transitionDelay: `${delay}ms` }}
      to={item.to}
      ariaLabel={item.title ?? item.alt}
      mediaClassName="aspect-square bg-slate-950"
      media={visual}
    />
  )
}
