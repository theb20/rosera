import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type Lenis from 'lenis'
import 'lenis/dist/lenis.css'

const LenisContext = createContext<Lenis | null>(null)

/** Accès à l’instance Lenis, par ex. `useLenis()?.scrollTo('#avis')`. Null si désactivé. */
export const useLenis = () => useContext(LenisContext)

/**
 * Défilement amorti façon sites primés (Lenis), branché sur l’horloge de GSAP
 * pour que ScrollTrigger et le scroll avancent exactement au même rythme.
 *
 * Le scroll reste natif sous le capot : `position: sticky`, les ancres,
 * la barre d’espace et les lecteurs d’écran continuent de fonctionner.
 * Désactivé si l’utilisateur a demandé à réduire les animations.
 */
export default function SmoothScroll({ children }: { children: ReactNode }) {
  const [lenis, setLenis] = useState<Lenis | null>(null)
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let active = true
    let dispose = () => {}
    const initialize = async () => {
      const { default: Lenis } = await import('lenis')
      const desktop = window.matchMedia('(min-width: 768px)').matches
      const motion = desktop ? await import('./gsap') : undefined
      if (!active) return

      const instance = new Lenis({
        lerp: 0.085,
        wheelMultiplier: 0.9,
        anchors: true,
        autoRaf: !motion,
      })
      let removeTicker = () => {}
      if (motion) {
        instance.on('scroll', motion.ScrollTrigger.update)
        const tick = (time: number) => instance.raf(time * 1000)
        motion.gsap.ticker.add(tick)
        motion.gsap.ticker.lagSmoothing(0)
        removeTicker = () => motion.gsap.ticker.remove(tick)
      }
      dispose = () => {
        removeTicker()
        instance.destroy()
      }
      setLenis(instance)
    }

    void initialize().catch((error: unknown) => {
      console.error('Impossible de charger le défilement fluide.', error)
    })

    return () => {
      active = false
      dispose()
      setLenis(null)
    }
  }, [])

  // Changement de page : on repart du haut sans glisser depuis l’ancienne position.
  useEffect(() => {
    if (!lenis || hash) return
    lenis.scrollTo(0, { immediate: true, force: true })
  }, [lenis, pathname, hash])

  return <LenisContext.Provider value={lenis}>{children}</LenisContext.Provider>
}
