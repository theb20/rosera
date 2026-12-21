import { useLayoutEffect, useRef } from 'react'
import type { BackgroundMedia } from '../data/home'
import ResponsiveImage from './ResponsiveImage'

export default function HomeScrollStory({
  media,
  onBrowse,
}: {
  media: BackgroundMedia[]
  onBrowse: () => void
}) {
  const sectionRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const section = sectionRef.current
    const desktopMotion = window.matchMedia(
      '(min-width: 768px) and (prefers-reduced-motion: no-preference)',
    ).matches
    if (!section || media.length < 2 || !desktopMotion) return

    let active = true
    let revert = () => {}
    void import('../motion/gsap')
      .then(({ gsap }) => {
        if (!active) return
        const matchMedia = gsap.matchMedia()
        matchMedia.add('(min-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
          const frames = Array.from(section.querySelectorAll<HTMLElement>('[data-story-frame]'))
          const chapters = Array.from(section.querySelectorAll<HTMLElement>('[data-story-chapter]'))
          const progressBar = section.querySelector<HTMLElement>('[data-story-bar]')
          const progress = section.querySelector<HTMLElement>('[data-story-progress]')
          const current = section.querySelector<HTMLElement>('[data-story-current]')
          if (frames.length < 2 || chapters.length !== frames.length) return

          gsap.set(frames, { autoAlpha: 0, scale: 1.12 })
          gsap.set(frames[0], { autoAlpha: 1, scale: 1 })
          gsap.set(chapters, { autoAlpha: 0, y: 28 })
          gsap.set(chapters[0], { autoAlpha: 1, y: 0 })

          const markChapter = (indexActive: number) => {
            chapters.forEach((chapter, index) => {
              const hidden = index !== indexActive
              chapter.setAttribute('aria-hidden', String(hidden))
              chapter.toggleAttribute('inert', hidden)
            })
          }

          const timeline = gsap.timeline({
            scrollTrigger: {
              trigger: section,
              start: 'top top',
              end: () => `+=${window.innerHeight * (frames.length - 1)}`,
              pin: true,
              scrub: 0.8,
              anticipatePin: 1,
              invalidateOnRefresh: true,
              onUpdate: (trigger) => {
                const indexActive = Math.min(
                  frames.length - 1,
                  Math.round(trigger.progress * (frames.length - 1)),
                )
                markChapter(indexActive)
                if (progressBar) gsap.set(progressBar, { scaleX: trigger.progress })
                progress?.setAttribute('aria-valuenow', String(indexActive + 1))
                if (current) current.textContent = String(indexActive + 1).padStart(2, '0')
              },
            },
          })

          for (let index = 1; index < frames.length; index += 1) {
            const start = index - 1
            timeline
              .to(frames[index - 1], { autoAlpha: 0, scale: 1.08, duration: 1, ease: 'none' }, start)
              .to(frames[index], { autoAlpha: 1, scale: 1, duration: 1, ease: 'none' }, start)
              .to(chapters[index - 1], { autoAlpha: 0, y: -24, duration: 0.32 }, start)
              .to(chapters[index], { autoAlpha: 1, y: 0, duration: 0.32 }, start + 0.4)
          }

          return () => timeline.scrollTrigger?.kill()
        })
        revert = () => matchMedia.revert()
      })
      .catch((error: unknown) => {
        console.error('Impossible de charger les animations de la page d’accueil.', error)
      })

    return () => {
      active = false
      revert()
    }
  }, [media])

  if (media.length === 0) return null

  return (
    <section
      ref={sectionRef}
      className="relative isolate h-[100svh] min-h-[620px] overflow-hidden bg-[#111113] text-white"
      aria-label="Campagnes à la une"
    >
      <div className="absolute inset-0">
        {media.map((item, index) => (
          <div
            key={item.id}
            data-story-frame
            className="absolute inset-0 overflow-hidden"
            style={{ opacity: index === 0 ? 1 : 0 }}
            aria-hidden="true"
          >
            {item.type === 'video' ? (
              <video
                className="h-full w-full object-cover"
                src={item.src}
                autoPlay
                muted
                loop
                playsInline
                aria-label={item.alt}
              />
            ) : (
              <ResponsiveImage
                className="h-full w-full object-cover"
                src={item.src}
                alt=""
                loading={index === 0 ? 'eager' : 'lazy'}
                fetchPriority={index === 0 ? 'high' : 'auto'}
                sizes="100vw"
              />
            )}
          </div>
        ))}
        <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/10 to-black/20" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-black/15" />
      </div>

      <div className="absolute left-[8vw] top-[12vh] z-10">
        {media.map((item, index) => (
          <div
            key={item.id}
            data-story-chapter
            className="absolute left-0 top-[28vh] w-[min(650px,75vw)]"
            style={{ opacity: index === 0 ? 1 : 0 }}
            aria-hidden={index !== 0}
            inert={index !== 0}
          >
            {index === 0 ? (
              <h1 className="font-home-display text-[clamp(48px,8vw,112px)] font-medium leading-[0.96] tracking-[-0.075em]">
                {item.title}
              </h1>
            ) : (
              <h2 className="font-home-display text-[clamp(48px,8vw,112px)] font-medium leading-[0.96] tracking-[-0.075em]">
                {item.title}
              </h2>
            )}
            {item.subtitle && (
              <p className="mt-7 max-w-[440px] text-sm leading-7 text-white/80 md:text-base">
                {item.subtitle}
              </p>
            )}
            <button
              type="button"
              onClick={onBrowse}
              className="mt-9 inline-flex h-12 items-center border px-3 pr-1 text-[10px] uppercase tracking-[0.2em] transition-colors hover:border-white"
            >
              Découvrir la collection
            </button>
          </div>
        ))}
      </div>

      
      
    </section>
  )
}
