import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { gsap, ScrollTrigger } from './gsap'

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

    const instance = new Lenis({
      lerp: 0.085, // inertie : plus bas = plus soyeux, plus haut = plus nerveux
      wheelMultiplier: 0.9,
      anchors: true,
      autoRaf: false,
    })
    instance.on('scroll', ScrollTrigger.update)

    const tick = (time: number) => instance.raf(time * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)
    setLenis(instance)

    return () => {
      gsap.ticker.remove(tick)
      instance.destroy()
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
