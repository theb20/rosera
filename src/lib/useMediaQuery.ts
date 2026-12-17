import { useEffect, useState } from 'react'

/**
 * Suit une requête média depuis React.
 *
 * Sert à choisir un arbre de composants plutôt qu’à le masquer en CSS. La
 * distinction compte : un bloc caché par `display:none` est bien dans la
 * page, et tout ce qui le mesure s’y casse les dents — c’est arrivé à
 * l’accueil, dont la composition de bureau masquée faisait planter les
 * animations au scroll, GSAP ne sachant pas mesurer un élément sans
 * dimensions.
 *
 * La valeur est juste dès le premier rendu : `matchMedia` répond tout de
 * suite, il n’y a donc pas de passage par une valeur par défaut, donc pas de
 * clignotement entre les deux mises en page.
 */
export function useMediaQuery(query: string): boolean {
  const [correspond, setCorrespond] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )

  useEffect(() => {
    const mq = window.matchMedia(query)
    const auChangement = () => setCorrespond(mq.matches)
    // Une rotation d’écran ou une fenêtre redimensionnée doit basculer.
    auChangement()
    mq.addEventListener('change', auChangement)
    return () => mq.removeEventListener('change', auChangement)
  }, [query])

  return correspond
}

/**
 * Vrai en dessous du point de rupture `md` de Tailwind (768 px).
 *
 * Écrit en dur plutôt que lu dans le thème : la valeur sert ici à choisir du
 * JavaScript, pas à générer une classe, et les deux doivent rester
 * d’accord. ⚠️ À suivre si `--breakpoint-md` change dans `index.css`.
 */
export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 767.98px)')
}
