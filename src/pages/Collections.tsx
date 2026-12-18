import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowRight } from 'lucide-react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { COLLECTIONS } from '../data/collections'
import { CATEGORIES, getCatalogProducts } from '../data/products'
import ProductCard from '../components/ProductCard'
import Seo from '../components/Seo'
import { ROUTES } from '../routes'
import { breadcrumbLd } from '../lib/seo'
import { SHOP } from '../config'

gsap.registerPlugin(ScrollTrigger)

/** Hauteur de l’en-tête collant, publiée par Header dans `--header-h`. */
function headerHeight(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--header-h')
  return Number.parseInt(raw, 10) || 0
}

export default function Collections() {
  const root = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const railTrack = useRef<HTMLDivElement>(null)

  /**
   * useLayoutEffect et non useEffect : ScrollTrigger mesure la page, et une
   * mesure prise après le premier affichage ferait sauter le contenu.
   *
   * Tout est monté dans un gsap.context lié à `root` : au démontage,
   * `revert()` défait les animations ET les déclencheurs d’un seul geste.
   * Sans cela, une page quittée laisse ses ScrollTrigger derrière elle.
   */
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      const media = gsap.matchMedia()

      // ── Mouvement réduit : rien ne bouge, tout reste visible. ──
      media.add('(prefers-reduced-motion: reduce)', () => {
        gsap.set('[data-anim]', { opacity: 1, y: 0, clearProps: 'all' })
      })

      media.add('(prefers-reduced-motion: no-preference)', () => {
        const offset = headerHeight()

        // ── Hero : le titre monte, le fond descend plus lentement. ──
        gsap.from('[data-anim="hero-line"]', {
          yPercent: 110,
          opacity: 0,
          duration: 1.1,
          ease: 'power3.out',
          stagger: 0.12,
        })

        gsap.to('[data-anim="hero-bg"]', {
          yPercent: 18,
          ease: 'none',
          scrollTrigger: {
            trigger: '[data-anim="hero"]',
            start: 'top top',
            end: 'bottom top',
            scrub: true,
          },
        })

        // ── Manifeste : les mots se découvrent à la lecture. ──
        gsap.from('[data-anim="mot"]', {
          opacity: 0.12,
          duration: 0.4,
          ease: 'none',
          stagger: 0.5,
          scrollTrigger: {
            trigger: '[data-anim="manifeste"]',
            start: `top ${offset + 160}px`,
            end: 'bottom center',
            scrub: 0.6,
          },
        })

        // ── Rail horizontal : la section se fige et la bande défile. ──
        const track = railTrack.current
        const frame = rail.current
        if (track && frame) {
          const distance = () => track.scrollWidth - frame.offsetWidth
          gsap.to(track, {
            x: () => -distance(),
            ease: 'none',
            scrollTrigger: {
              trigger: frame,
              start: () => `top ${offset}px`,
              // La durée du défilement suit la largeur réelle de la bande :
              // ajouter une carte allonge le parcours sans rien régler ici.
              end: () => `+=${distance()}`,
              pin: true,
              scrub: 0.8,
              anticipatePin: 1,
              invalidateOnRefresh: true,
            },
          })
        }

        // ── Chaque collection ──
        gsap.utils.toArray<HTMLElement>('[data-anim="bloc"]').forEach((bloc) => {
          const image = bloc.querySelector('[data-anim="bloc-image"]')
          const corps = bloc.querySelectorAll('[data-anim="bloc-texte"] > *')
          const fiches = bloc.querySelectorAll('[data-anim="fiche"]')

          // Le texte du volet collant se pose à l’arrivée du bloc.
          gsap.from(corps, {
            y: 24,
            opacity: 0,
            duration: 0.8,
            ease: 'power3.out',
            stagger: 0.1,
            scrollTrigger: {
              trigger: bloc,
              start: `top ${offset + 420}px`,
              toggleActions: 'play none none reverse',
            },
          })

          // Les fiches apparaissent en fondu par lots, à mesure qu’elles
          // entrent dans l’écran : un seul déclencheur par rangée visible
          // plutôt qu’un par carte, sur une liste qui peut être longue.
          ScrollTrigger.batch(fiches, {
            start: `top ${offset}px+=92%`,
            onEnter: (lot) =>
              gsap.to(lot, { opacity: 1, y: 0, duration: 0.7, ease: 'power2.out', stagger: 0.08 }),
            onLeaveBack: (lot) => gsap.set(lot, { opacity: 0, y: 28 }),
          })
          gsap.set(fiches, { opacity: 0, y: 28 })

          // La parallaxe reste sur l’image, à l’intérieur de son cadre collant.
          if (image) {
            gsap.fromTo(
              image,
              { yPercent: -6, scale: 1.1 },
              {
                yPercent: 6,
                scale: 1.1,
                ease: 'none',
                scrollTrigger: { trigger: bloc, start: 'top bottom', end: 'bottom top', scrub: true },
              },
            )
          }
        })

        // ── Chiffres : ils se comptent une fois, à leur arrivée. ──
        gsap.utils.toArray<HTMLElement>('[data-compteur]').forEach((node) => {
          const cible = Number(node.dataset.compteur)
          const etat = { valeur: 0 }
          gsap.to(etat, {
            valeur: cible,
            duration: 1.4,
            ease: 'power2.out',
            scrollTrigger: { trigger: node, start: `top ${offset + 560}px`, once: true },
            onUpdate: () => {
              node.textContent = String(Math.round(etat.valeur))
            },
          })
        })
      })
    }, root)

    // Les images arrivent après la première mesure : sans ce recalcul, les
    // points de départ sont calculés sur une page plus courte qu’elle ne sera.
    const refresh = () => ScrollTrigger.refresh()
    window.addEventListener('load', refresh)

    return () => {
      window.removeEventListener('load', refresh)
      ctx.revert()
    }
  }, [])

  const manifeste =
    'Nos collections ne suivent pas les saisons. Elles naissent d’un geste, d’une matière, d’une heure de la journée  et restent tant qu’elles ont quelque chose à dire.'

  return (
    <div ref={root} className="bg-white">
      <Seo
        title="Les collections"
        description={`Toutes les collections ${SHOP.name} : parfums, maquillage, soin, corps, cheveux et homme. Six univers, une même exigence.`}
        path={ROUTES.collections}
        jsonLd={[
          breadcrumbLd([
            ['Accueil', ROUTES.home],
            ['Collections', ROUTES.collections],
          ]),
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: `Les collections ${SHOP.name}`,
            hasPart: COLLECTIONS.map((collection) => ({
              '@type': 'CreativeWork',
              name: collection.name,
              abstract: collection.tagline,
            })),
          },
        ]}
      />

      {/* ───────────────── HERO ───────────────── */}
      <section
        data-anim="hero"
        className="relative isolate flex min-h-[88vh] items-end overflow-hidden"
      >
        <div
          data-anim="hero-bg"
          aria-hidden="true"
          className="absolute inset-[-10%_0] -z-20 bg-[url('/imgs/flyers/card10.png')] bg-cover bg-center"
        />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-black/55" />

        <div className="mx-auto w-full max-w-[1280px] px-6 pb-20 max-md:px-4">

          <h1 className="font-display text-white">
            {/* Chaque ligne a son cadre : la translation se fait sous un
                masque, les lettres montent sans déborder sur la précédente. */}
            {['Ce que nous avons', 'choisi de garder.'].map((ligne) => (
              <span key={ligne} className="block overflow-hidden">
                <span
                  data-anim="hero-line"
                  className="block text-[clamp(38px,7vw,96px)] zeyada leading-[1.05]"
                >
                  {ligne}
                </span>
              </span>
            ))}
          </h1>

          <p className="mt-8 max-w-[460px] text-sm leading-relaxed text-white/80">
            Six univers qui traversent les rayons. Faites défiler : ils se présentent un par un.
          </p>

          
        </div>
      </section>

      {/* ───────────────── MANIFESTE ───────────────── */}
      <section
        data-anim="manifeste"
        className="mx-auto max-w-[1000px] px-6 py-13 max-md:px-4 max-md:py-38"
      >
        <p className="font-display text-[clamp(20px,3vw,38px)] leading-[1.4] text-[#111113]">
          {manifeste.split(' ').map((mot, position) => (
            <span key={`${mot}-${position}`} data-anim="mot" className="inline-block">
              {mot}
              {' '}
            </span>
          ))}
        </p>
      </section>

      {/* ───────────────── RAIL HORIZONTAL ───────────────── */}
      <section
        ref={rail}
        aria-label="Aperçu des collections"
        className="relative overflow-hidden "
      >
        <div ref={railTrack} className="flex w-max items-stretch gap-6 px-6 py-20 max-md:px-4">
          <div className="flex w-[280px] shrink-0 flex-col justify-center pr-6">
            <p className="text-[11px] tracking-[0.24em] text-[#6b6b73]">Un aperçu</p>
            <p className="mt-4 font-display text-[28px] leading-tight text-[#111113]">
              Les six, d’un seul regard.
            </p>
            <p className="mt-3 text-xs leading-relaxed text-[#6b6b73]">
              Continuez à défiler : la bande avance avec vous.
            </p>
          </div>

          {COLLECTIONS.map((collection) => (
            <a
              key={collection.id}
              href={`#${collection.id}`}
              className="group relative block w-[330px] shrink-0 overflow-hidden max-md:w-[250px]"
            >
              <div className="aspect-[3/4] overflow-hidden bg-[#f7f5f3]">
                <img
                  src={collection.image}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                />
              </div>

              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />

              <div className="absolute inset-x-0 bottom-0 p-5 text-white">
                
                <p className="mt-1 font-display text-[22px] leading-tight">{collection.name}</p>
                <p className="zeyada text-[18px] text-white/85">{collection.tagline}</p>
              </div>
            </a>
          ))}
        </div>
      </section>

      {/* ───────────────── LES COLLECTIONS, UNE PAR UNE ─────────────────
          Deux colonnes : d’un côté le visuel de la collection, qui reste
          collé sous l’en-tête ; de l’autre, la liste des produits, bien plus
          haute. Le visuel tient donc en place pendant toute la lecture de la
          liste, puis repart quand la section se termine. Le côté change d’un
          bloc à l’autre, ce qui fait zigzaguer la page.

          C’est du `position: sticky`, pas du JavaScript : rien à recalculer
          au redimensionnement, et le navigateur s’en charge seul. */}
      {COLLECTIONS.map((collection, position) => {
        const categoryLabel =
          CATEGORIES.find((category) => category.id === collection.category)?.label ??
          collection.category
        const reversed = position % 2 === 1
        const produits = getCatalogProducts().filter((product) => product.category === collection.category)

        return (
          <section
            key={collection.id}
            id={collection.id}
            data-anim="bloc"
            aria-label={`Collection ${collection.name}`}
            /* Pas d’overflow-hidden ici : il ferait de la section un conteneur
               de défilement, et la colonne collante cesserait de coller. */
            /* Ni largeur maximale ni marge intérieure sur la section : le
               volet doit toucher le bord de l’écran. C’est la colonne des
               produits qui porte sa propre respiration. */
            className="grid items-start [scroll-margin-top:calc(var(--header-h,0px)+16px)] md:grid-cols-2"
          >
            {/* Volet collant : l’image occupe toute la hauteur disponible,
                le texte se pose dessus. Hauteur calculée sur l’écran moins
                l’en-tête, pour que le volet tienne entier sans défiler. */}
            <div
              className={`md:sticky md:top-0 md:h-screen md:self-start ${
                reversed ? 'md:order-2' : ''
              }`}
            >
              {/* top-0 et h-screen : le volet fait exactement un écran et se
                  cale tout en haut. L’en-tête s’escamote au défilement, il ne
                  reste donc rien au-dessus pendant la lecture. */}
              <div className="relative isolate h-full border overflow-hidden bg-[#f7f5f3] max-md:aspect-[4/3]">
                <img
                  data-anim="bloc-image"
                  src={collection.image}
                  alt={`Collection ${collection.name}`}
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover"
                />

                {/* Voile : le texte blanc doit tenir sur n’importe quelle photo. */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/60 to-black/20"
                />
                <div
                  data-anim="bloc-texte"
                  className="absolute inset-x-0 bottom-0 p-8 text-white max-md:p-5"
                >
                  <h2 className="mt-3 font-display text-[clamp(26px,3vw,42px)] leading-[1.1]">
                    {collection.name}
                  </h2>
                  <p className="zeyada mt-1 text-[28px] leading-none text-white/85">
                    {collection.tagline}
                  </p>
                  <p className="mt-4 max-w-[420px] text-sm leading-relaxed text-white/80 max-md:hidden">
                    {collection.text}
                  </p>

                  <ul className="mt-5 flex flex-wrap gap-2 max-md:hidden">
                    {collection.notes.map((note) => (
                      <li
                        key={note}
                        className=" py-1.5 text-[11px] uppercase tracking-[0.1em] text-white/80"
                      >
                        {note}
                      </li>
                    ))}
                  </ul>

                  <Link
                    to={`${ROUTES.catalog}?cat=${collection.category}`}
                    className="mt-6 inline-flex h-12 items-center gap-3 bg-white px-7 text-[11px] uppercase tracking-[0.14em] text-[#111113] transition-colors hover:bg-white/85 max-md:mt-4 max-md:h-11"
                  >
                    Tout le rayon
                  </Link>
                </div>
              </div>
            </div>

            {/* Liste des produits : c’est sa hauteur qui donne au volet son
                temps d’arrêt. */}
            <div className={`px-6 py-16 max-md:px-4 max-md:py-10 md:px-12 ${reversed ? 'md:order-1' : ''}`}>
              <div className="grid grid-cols-2 gap-5 max-md:gap-4">
                {produits.map((product) => (
                  <div key={product.id} data-anim="fiche">
                    <ProductCard product={product} />
                  </div>
                ))}
              </div>
            </div>
          </section>
        )
      })}

    

      {/* ───────────────── SORTIE ───────────────── */}
      <section className="mx-auto max-w-[760px] px-6 py-24 text-center max-md:px-4">
        <p className="zeyada text-[clamp(30px,5vw,52px)] leading-none text-[#111113]">
          Tout le reste vous attend.
        </p>
        <p className="mx-auto mt-5 max-w-[420px] text-sm leading-relaxed text-[#6b6b73]">
          Les collections racontent ; le catalogue, lui, se parcourt.
        </p>
        <Link
          to={ROUTES.catalog}
          className="mt-9 inline-flex h-12 items-center gap-3 border border-[#111113] px-8 text-[11px] uppercase tracking-[0.14em] text-[#111113] transition-colors hover:bg-[#111113] hover:text-white"
        >
          Voir le catalogue
        </Link>
      </section>
    </div>
  )
}
