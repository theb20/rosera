import { useLayoutEffect, useRef } from 'react'

/**
 * Moteur d’animations au scroll, piloté par attributs HTML.
 *
 *   const scope = useScrollFx()
 *   <div ref={scope}> … <h2 data-fx="split">…</h2> … </div>
 *
 * Effets disponibles (data-fx) :
 *   split      titre révélé ligne par ligne, chaque ligne sort d’un masque
 *   reveal     montée + fondu
 *   stagger    les enfants directs apparaissent en cascade
 *   mask       image dévoilée par un rideau, avec un léger dézoom
 *   parallax   l’image glisse plus lentement que la page (data-fx-speed, défaut 0.15)
 *   hero-out   le bloc rétrécit et s’arrondit quand on le quitte
 *   expand     le bloc s’élargit jusqu’au plein cadre en entrant
 *   horizontal section épinglée qui défile à l’horizontale (enfant data-fx-track), ≥ 1024 px
 *   skew       léger cisaillement selon la vitesse du scroll
 *
 * Options : data-fx-delay="0.2" (secondes).
 * Tout est annulé si l’utilisateur préfère réduire les animations : le contenu reste visible.
 */
export function useScrollFx<T extends HTMLElement = HTMLDivElement>(deps: unknown[] = []) {
  const ref = useRef<T>(null)

  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    let cancelled = false
    let dispose = () => {}

    void import('./gsap')
      .then(({ gsap, ScrollTrigger, SplitText }) => {
        if (cancelled) return

        const all = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
        const delayOf = (el: HTMLElement) => Number(el.dataset.fxDelay ?? 0)
        const once = (trigger: Element, start = 'top 86%') => ({ trigger, start, once: true })

        const mm = gsap.matchMedia()

        mm.add('(prefers-reduced-motion: no-preference)', () => {
          all('[data-fx="split"]').forEach((el) => {
            SplitText.create(el, {
              type: 'lines',
              mask: 'lines',
              autoSplit: true, // re-découpe si la largeur change ou quand la police arrive
              onSplit: (self) =>
                gsap.from(self.lines, {
                  yPercent: 115,
                  duration: 1.3,
                  stagger: 0.09,
                  delay: delayOf(el),
                  scrollTrigger: once(el),
                }),
            })
          })

          all('[data-fx="reveal"]').forEach((el) => {
            gsap.from(el, { y: 48, autoAlpha: 0, delay: delayOf(el), scrollTrigger: once(el) })
          })

          all('[data-fx="stagger"]').forEach((el) => {
            gsap.from(el.children, {
              y: 64,
              autoAlpha: 0,
              duration: 1.1,
              stagger: 0.08,
              delay: delayOf(el),
              scrollTrigger: once(el),
            })
          })

          all('[data-fx="mask"]').forEach((el) => {
            const media = el.querySelector('img, video')
            const tl = gsap.timeline({ delay: delayOf(el), scrollTrigger: once(el, 'top 90%') })
            tl.fromTo(
              el,
              { clipPath: 'inset(100% 0% 0% 0%)' },
              { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.4, ease: 'expo.inOut' },
            )
            if (media) tl.fromTo(media, { scale: 1.35 }, { scale: 1, duration: 1.9 }, 0)
          })

          all('[data-fx="parallax"]').forEach((el) => {
            const target = el.querySelector('img, video') ?? el
            const speed = Number(el.dataset.fxSpeed ?? 0.15)
            gsap.set(target, { scale: 1 + speed * 1.4 }) // marge pour que l’image ne découvre jamais de bord
            gsap.fromTo(
              target,
              { yPercent: -speed * 50 },
              {
                yPercent: speed * 50,
                ease: 'none',
                scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true },
              },
            )
          })

          all('[data-fx="hero-out"]').forEach((el) => {
            gsap.set(el, { transformOrigin: '50% 0%', overflow: 'hidden' })
            gsap.to(el, {
              scale: 0.93,
              borderRadius: 28,
              yPercent: 4,
              ease: 'none',
              scrollTrigger: { trigger: el, start: 'top top', end: 'bottom top', scrub: true },
            })
          })

          all('[data-fx="expand"]').forEach((el) => {
            gsap.set(el, { overflow: 'hidden' })
            gsap.fromTo(
              el,
              { scale: 0.88, borderRadius: 32 },
              {
                scale: 1,
                borderRadius: 0,
                ease: 'none',
                scrollTrigger: { trigger: el, start: 'top bottom', end: 'top 25%', scrub: true },
              },
            )
          })

          const skewed = all('[data-fx="skew"]')
          if (skewed.length) {
            const setters = skewed.map((el) => gsap.quickTo(el, 'skewY', { duration: 0.6, ease: 'power3.out' }))
            const clamp = gsap.utils.clamp(-3, 3)
            let settle = 0
            ScrollTrigger.create({
              onUpdate: (self) => {
                const skew = clamp(self.getVelocity() / -400)
                setters.forEach((set) => set(skew))
                window.clearTimeout(settle)
                settle = window.setTimeout(() => setters.forEach((set) => set(0)), 120)
              },
            })
          }
        })

        // Défilement horizontal épinglé : grand écran uniquement, sur mobile on garde la grille.
        mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
          all('[data-fx="horizontal"]').forEach((el) => {
            const track = el.querySelector<HTMLElement>('[data-fx-track]')
            if (!track) return
            const distance = () => Math.max(0, track.scrollWidth - el.clientWidth)
            gsap.to(track, {
              x: () => -distance(),
              ease: 'none',
              scrollTrigger: {
                trigger: el,
                start: 'top top',
                end: () => `+=${distance()}`,
                pin: true,
                scrub: 1,
                invalidateOnRefresh: true,
              },
            })
          })
        })

        // Les images et polices qui arrivent changent la hauteur de la page :
        // on recalcule les points de départ, une fois que tout s’est posé.
        let timer = 0
        let active = true
        const refresh = () => {
          if (!active) return
          window.clearTimeout(timer)
          timer = window.setTimeout(() => ScrollTrigger.refresh(), 150)
        }
        const pending = Array.from(root.querySelectorAll('img')).filter((img) => !img.complete)
        pending.forEach((img) => img.addEventListener('load', refresh, { once: true }))
        document.fonts?.ready.then(refresh)
        refresh()

        dispose = () => {
          active = false
          window.clearTimeout(timer)
          pending.forEach((img) => img.removeEventListener('load', refresh))
          mm.revert()
        }
      })
      .catch((error: unknown) => {
        console.error('Impossible de charger les animations de défilement.', error)
      })

    return () => {
      cancelled = true
      dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return ref
}
