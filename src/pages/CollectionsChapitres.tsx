/*
 * Version « Chapitres » de la page Collections : chapitres plein écran
 * empilés au défilement. Remplacée par le design classique à la demande du
 * gérant, gardée ici non routée pour pouvoir y revenir.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUpRight } from 'lucide-react'
import { COLLECTIONS } from '../data/collections'
import { CATEGORIES, getCatalogProducts } from '../data/products'
import ProductVisual from '../components/ProductVisual'
import Seo from '../components/Seo'
import { ROUTES, productPath } from '../routes'
import { breadcrumbLd } from '../lib/seo'
import { SHOP, formatPrice } from '../config'
import { gsap, ScrollTrigger } from '../motion/gsap'
import { useLenis, useScrollFx } from '../motion'

/**
 * Page Collections — « Chapitres ».
 *
 * Chaque collection est un chapitre plein écran. En descendant, le chapitre
 * suivant glisse PAR-DESSUS le précédent, qui recule et s’assombrit : la page
 * se lit comme une pile de cartes qu’on feuillette.
 *
 * Technique : épinglage GSAP en couches (`pin` + `pinSpacing: false`) plutôt
 * que `position: sticky`, pour que ScrollTrigger mesure lui-même les positions
 * et que la navigation latérale sache toujours quel chapitre est à l’écran.
 * Sans animations (préférence système), les chapitres s’enchaînent simplement.
 */
export default function CollectionsChapitres() {
  const scope = useScrollFx()
  const chapters = useRef<HTMLDivElement>(null)
  const outro = useRef<HTMLElement>(null)
  const [active, setActive] = useState(-1)
  const lenis = useLenis()

  useLayoutEffect(() => {
    const root = chapters.current
    if (!root) return
    const mm = gsap.matchMedia()

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const panels = gsap.utils.toArray<HTMLElement>('[data-chapter]', root)

      // 1. Les chapitres s’épinglent tour à tour ; le suivant les recouvre.
      panels.forEach((panel) => {
        ScrollTrigger.create({ trigger: panel, start: 'top top', pin: true, pinSpacing: false })
      })

      panels.forEach((panel, i) => {
        const inner = panel.querySelector('[data-chapter-inner]')
        const next = panels[i + 1] ?? outro.current
        const image = panel.querySelector('[data-chapter-image]')
        const texts = panel.querySelectorAll('[data-chapter-text] > *')
        const goods = panel.querySelectorAll('[data-chapter-good]')

        // 2. Le chapitre recule quand le suivant arrive.
        if (inner && next) {
          gsap.to(inner, {
            scale: 0.9,
            filter: 'brightness(0.35)',
            ease: 'none',
            scrollTrigger: { trigger: next, start: 'top bottom', end: 'top top', scrub: true },
          })
        }

        // 3. Un léger zoom de l’image pendant toute la présence du chapitre.
        if (image) {
          gsap.fromTo(
            image,
            { scale: 1.18 },
            {
              scale: 1,
              ease: 'none',
              scrollTrigger: { trigger: panel, start: 'top bottom', end: 'bottom top', scrub: true },
            },
          )
        }

        // 4. Le texte, puis les produits, se posent à l’arrivée.
        const tl = gsap.timeline({
          scrollTrigger: { trigger: panel, start: 'top 55%', toggleActions: 'play none none reverse' },
        })
        tl.from(texts, { y: 50, autoAlpha: 0, duration: 1.1, stagger: 0.08 })
        if (goods.length) tl.from(goods, { x: 40, autoAlpha: 0, duration: 1, stagger: 0.1 }, 0.35)
      })
    })

    // Chapitre en cours, pour la navigation latérale (avec ou sans animation).
    const panels = gsap.utils.toArray<HTMLElement>('[data-chapter]', root)
    const markers = panels.map((panel, i) =>
      ScrollTrigger.create({
        trigger: panel,
        start: 'top center',
        end: () => `+=${panel.offsetHeight}`,
        onToggle: (self) => self.isActive && setActive(i),
      }),
    )
    const range = ScrollTrigger.create({
      trigger: root,
      start: 'top center',
      end: 'bottom center',
      onToggle: (self) => !self.isActive && setActive(-1),
    })

    return () => {
      markers.forEach((m) => m.kill())
      range.kill()
      mm.revert()
    }
  }, [])

  const goTo = (id: string) => {
    const target = document.getElementById(id)
    if (!target) return
    if (lenis) lenis.scrollTo(target, { duration: 1.6 })
    else target.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div ref={scope} className="bg-[#f7f5f3]">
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
            hasPart: COLLECTIONS.map((c) => ({ '@type': 'CreativeWork', name: c.name, abstract: c.tagline })),
          },
        ]}
      />

      {/* ───────────── OUVERTURE : titre + sommaire en mosaïque ───────────── */}
      <section className="mx-auto grid min-h-[92svh] max-w-[1440px] items-center gap-14 px-10 py-20 max-md:px-4 max-md:py-12 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <p data-fx="reveal" className="text-[11px] uppercase tracking-[.3em] text-[#6b6b73]">
            {SHOP.name} · Collections {new Date().getFullYear()}
          </p>
          <h1
            data-fx="split"
            className="mt-6 font-display text-[clamp(52px,8.5vw,132px)] leading-[.92] tracking-[-.03em] text-[#111113]"
          >
            Six chapitres, une même exigence.
          </h1>
          <p data-fx="reveal" data-fx-delay="0.3" className="zeyada mt-6 text-[clamp(26px,3vw,40px)] leading-none text-[#2a2a2e]">
            Choisissez celui qui vous ressemble.
          </p>
          <button
            type="button"
            data-fx="reveal"
            data-fx-delay="0.45"
            onClick={() => goTo(COLLECTIONS[0].id)}
            className="mt-12 inline-flex items-center gap-3 border-b border-[#111113] pb-1 text-[11px] uppercase tracking-[.18em] text-[#111113]"
          >
            Commencer la lecture <ArrowDown size={14} className="motion-safe:animate-bounce" />
          </button>
        </div>

        {/* Sommaire : chaque vignette mène à son chapitre. */}
        <nav aria-label="Sommaire des collections" className="grid grid-cols-3 gap-2 max-sm:grid-cols-2">
          {COLLECTIONS.map((c, i) => (
            <button
              key={c.id}
              type="button"
              onClick={() => goTo(c.id)}
              className={`group relative overflow-hidden text-left ${i % 3 === 1 ? 'lg:translate-y-10' : ''}`}
            >
              <div data-fx="mask" data-fx-delay={0.15 + i * 0.08} className="relative aspect-[3/4] overflow-hidden bg-[#f7f5f3]">
                <img
                  src={c.image}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-110"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                <span className="absolute left-3 top-3 font-display text-[13px] text-white/80">{c.index}</span>
                <div className="absolute inset-x-3 bottom-3 text-white">
                  <p className="font-display text-[clamp(16px,1.5vw,21px)] leading-tight">{c.name}</p>
                  <p className="zeyada text-[17px] leading-none text-white/80">{c.tagline}</p>
                </div>
              </div>
            </button>
          ))}
        </nav>
      </section>

      {/* ───────────── NAVIGATION LATÉRALE (grand écran) ───────────── */}
      <nav
        aria-label="Chapitres"
        className={`fixed right-6 top-1/2 z-40 hidden -translate-y-1/2 flex-col gap-3 mix-blend-difference transition-opacity duration-500 lg:flex ${
          active >= 0 ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        {COLLECTIONS.map((c, i) => (
          <button
            key={c.id}
            type="button"
            onClick={() => goTo(c.id)}
            aria-current={active === i ? 'true' : undefined}
            className="group flex items-center justify-end gap-3 text-white"
          >
            <span
              className={`text-[11px] uppercase tracking-[.16em] transition-all duration-500 ${
                active === i ? 'opacity-100' : 'translate-x-2 opacity-0 group-hover:translate-x-0 group-hover:opacity-70'
              }`}
            >
              {c.name}
            </span>
            <span className="font-display text-[12px] tabular-nums">{c.index}</span>
            <span
              className={`block h-px bg-white transition-all duration-500 ${active === i ? 'w-10' : 'w-4 opacity-50'}`}
            />
          </button>
        ))}
      </nav>

      {/* ───────────── LES CHAPITRES ───────────── */}
      <div ref={chapters}>
        {COLLECTIONS.map((c) => {
          const rayon = CATEGORIES.find((cat) => cat.id === c.category)?.label ?? c.category
          const items = getCatalogProducts().filter((p) => p.category === c.category)
          const featured = items.slice(0, 3)

          return (
            <section
              key={c.id}
              id={c.id}
              data-chapter
              aria-label={`Collection ${c.name}`}
              className="relative h-[100svh] overflow-hidden"
            >
              <div data-chapter-inner className="relative isolate h-full w-full origin-top overflow-hidden bg-[#111113]">
                <img
                  data-chapter-image
                  src={c.image}
                  alt={`Collection ${c.name}`}
                  className="absolute inset-0 -z-20 h-full w-full object-cover"
                />
                <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-black/85 via-black/45 to-black/10" />
                <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-transparent to-black/30" />

                {/* Grand numéro en filigrane, simple contour. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-4 bottom-[-6vw] select-none font-display text-[clamp(200px,34vw,520px)] leading-none text-transparent max-md:bottom-auto max-md:top-16"
                  style={{ WebkitTextStroke: '1px rgba(255,255,255,.28)' }}
                >
                  {c.index}
                </span>

                <div className="mx-auto flex h-full max-w-[1440px] items-end px-10 pb-16 max-md:px-5 max-md:pb-10">
                  <div className="grid w-full items-end gap-10 lg:grid-cols-[1.2fr_1fr]">
                    {/* Texte du chapitre */}
                    <div data-chapter-text className="max-w-[620px] text-white">
                      <p className="text-[11px] uppercase tracking-[.3em] text-white/60">
                        Chapitre {c.index} · {rayon} · {c.year}
                      </p>
                      <h2 className="mt-5 font-display text-[clamp(46px,7vw,112px)] leading-[.95] tracking-[-.02em]">
                        {c.name}
                      </h2>
                      <p className="zeyada mt-3 text-[clamp(28px,3vw,44px)] leading-none text-[#ebebee]">{c.tagline}</p>
                      <p className="mt-6 max-w-[480px] text-[15px] leading-relaxed text-white/80 max-md:text-sm">{c.text}</p>
                      <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
                        {c.notes.map((note) => (
                          <li key={note} className="flex items-center gap-2 text-[11px] uppercase tracking-[.14em] text-white/70">
                            <span className="h-1 w-1 rounded-full bg-[#ebebee]" />
                            {note}
                          </li>
                        ))}
                      </ul>
                      <Link
                        to={`${ROUTES.catalog}?cat=${c.category}`}
                        className="mt-9 inline-flex h-12 items-center gap-3 bg-white px-7 text-[11px] uppercase tracking-[.16em] text-[#111113] transition-colors hover:bg-[#ebebee]"
                      >
                        Explorer la collection <ArrowUpRight size={15} />
                      </Link>
                    </div>

                    {/* Trois pièces de la collection, en verre dépoli */}
                    {featured.length > 0 && (
                      <div className="flex flex-col gap-2 max-md:hidden lg:items-end">
                        <p className="mb-1 text-[11px] uppercase tracking-[.2em] text-white/55">Dans ce chapitre</p>
                        {featured.map((p) => (
                          <Link
                            key={p.id}
                            to={productPath(p.id)}
                            data-chapter-good
                            className="group flex w-full max-w-[380px] items-center gap-4 border border-white/15 bg-white/10 p-2 pr-4 text-white backdrop-blur-md transition-colors hover:bg-white/20"
                          >
                            <ProductVisual product={p} className="h-16 w-16 shrink-0 overflow-hidden" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px]">{p.name}</p>
                              <p className="mt-0.5 text-[12px] text-white/65">{formatPrice(p.price)}</p>
                            </div>
                            <ArrowUpRight size={15} className="shrink-0 opacity-50 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
                          </Link>
                        ))}
                        {items.length > 3 && (
                          <Link
                            to={`${ROUTES.catalog}?cat=${c.category}`}
                            className="mt-1 text-[11px] uppercase tracking-[.14em] text-white/70 underline-offset-4 hover:underline"
                          >
                            Voir les {items.length} produits
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )
        })}
      </div>

      {/* ───────────── SORTIE : bandeau défilant + catalogue ───────────── */}
      <section ref={outro} className="relative z-10 overflow-hidden bg-[#f7f5f3] py-24 max-md:py-16">
        <style>{'@keyframes rosera-marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}'}</style>
        <div aria-hidden="true" className="flex w-max motion-safe:animate-[rosera-marquee_45s_linear_infinite]">
          {[0, 1].map((copy) => (
            <p key={copy} className="flex shrink-0 items-center whitespace-nowrap">
              {COLLECTIONS.map((c) => (
                <span key={c.id} className="flex items-center font-display text-[clamp(44px,7vw,104px)] leading-none text-[#111113]">
                  <span className="px-8">{c.name}</span>
                  <span className="zeyada text-[.5em] text-[#6b6b73]">✦</span>
                </span>
              ))}
            </p>
          ))}
        </div>

        <div className="mx-auto mt-20 max-w-[640px] px-6 text-center">
          <p data-fx="split" className="zeyada text-[clamp(32px,5vw,56px)] leading-none text-[#111113]">
            Tout le reste vous attend.
          </p>
          <p data-fx="reveal" className="mx-auto mt-5 max-w-[420px] text-sm leading-relaxed text-[#6b6b73]">
            Les collections racontent ; le catalogue, lui, se parcourt.
          </p>
          <Link
            to={ROUTES.catalog}
            data-fx="reveal"
            data-fx-delay="0.15"
            className="mt-9 inline-flex h-12 items-center gap-3 border border-[#111113] px-8 text-[11px] uppercase tracking-[.16em] text-[#111113] transition-colors hover:bg-[#111113] hover:text-white"
          >
            Voir le catalogue
          </Link>
        </div>
      </section>
    </div>
  )
}
