import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Place le défilement à chaque changement de page.
 *
 * Sans ancre : on remonte en haut.
 *
 * Avec ancre : il faut rejoindre l’élément visé, et c’est à nous de le
 * faire. Le navigateur ne s’en charge que lorsqu’il reçoit la page du
 * serveur ; ici la navigation se fait côté client, et la section n’existe
 * pas encore au moment où l’URL change — les pages éditoriales sont
 * chargées à la demande. Un lien `/aide#paiement` laissait donc le lecteur
 * en haut de la page d’aide, à lui de chercher.
 *
 * D’où l’attente active : on retente à chaque image tant que l’élément
 * n’est pas monté, pendant une seconde au plus. `scroll-mt` posé sur les
 * sections laisse la place de l’en-tête collant.
 */
export default function ScrollToTop() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0)
      return
    }

    const id = decodeURIComponent(hash.slice(1))
    let frame = 0
    let tries = 0

    const seek = () => {
      const target = document.getElementById(id)
      if (target) {
        target.scrollIntoView({ block: 'start' })
        // Le lecteur d’écran et le clavier doivent suivre le regard :
        // sans cela, la touche Tab repartirait du haut de la page.
        // `tabIndex = -1` rend la section focalisable sans l’insérer
        // dans l’ordre de tabulation.
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
        ;(target as HTMLElement).focus({ preventScroll: true })
        return
      }
      // ~60 images, soit environ une seconde : au-delà, la section
      // n’existe pas et insister ne la fera pas apparaître.
      if (++tries < 60) frame = requestAnimationFrame(seek)
    }

    frame = requestAnimationFrame(seek)
    return () => cancelAnimationFrame(frame)
  }, [pathname, hash])

  return null
}
