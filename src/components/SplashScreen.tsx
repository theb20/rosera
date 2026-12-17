import { useEffect } from 'react'
import { contenuPret, markAppReady } from '../lib/appReady'
import { SPLASH_CLE, SPLASH_ID } from '../lib/splashKeys'

/**
 * Pilote l’écran de chargement — il ne le dessine pas.
 *
 * Le monogramme qui se trace puis se remplit est écrit dans `index.html`
 * (voir `data/splashMarkup.ts`), et non ici. La raison tient à l’ordre des
 * choses : un composant React n’existe qu’une fois le paquet JavaScript
 * téléchargé, analysé et exécuté. À la première ouverture sur une connexion
 * lente, cela faisait plusieurs secondes de page blanche, *puis* l’écran de
 * chargement — l’habillage arrivait après l’attente qu’il devait habiller.
 * Écrit dans le HTML, le monogramme s’affiche dès la feuille de style
 * arrivée, sans une ligne de JavaScript.
 *
 * Ce composant ne garde donc qu’un rôle : décider quand l’écran s’en va.
 * Il attend trois choses, et non plus un simple minuteur :
 *   — le tracé joué en entier, pour ne pas couper l’animation au milieu ;
 *   — les polices d’affichage, dont l’arrivée tardive faisait sauter le
 *     texte de la page sous les yeux de la visiteuse ;
 *   — le catalogue, pour qu’elle découvre une boutique garnie et non des
 *     rayons qui se remplissent après coup.
 *
 * Il peut donc durer : c’est voulu. Une attente habillée se supporte, une
 * page blanche non. Reste le filet de `SECURITE_MS` — une API muette ne doit
 * pas retenir la boutique pour toujours.
 *
 * Ce qu’il ne fait pas, volontairement :
 *   — il ne revient pas à chaque page. Une fois par session : revoir
 *     l’animation en revenant de la page d’aide serait une punition.
 *   — il ne piège pas la lecture : `aria-hidden` sur le dessin, et un
 *     `role="status"` discret annonce simplement « Chargement ».
 */

/** Durée du tracé, en ms : en deçà, l’animation serait tronquée. */
const TRACE_MS = 1700

/** Version sans mouvement : le monogramme fini, montré brièvement. */
const TRACE_REDUIT_MS = 400

/**
 * Filet de sécurité.
 *
 * Généreux à dessein — c’est tout l’objet du réglage : à la première
 * ouverture, le chargement a le droit de prendre du temps. Il ne borne pas
 * une attente normale, il empêche seulement l’écran de rester indéfiniment
 * si une police ou l’API ne répond jamais.
 */
const SECURITE_MS = 15000

/** Durée du fondu de sortie, accordée à `.ecran-chargement` dans `index.css`. */
const FONDU_MS = 420

export default function SplashScreen() {
  useEffect(() => {
    const ecran = document.getElementById(SPLASH_ID)

    // Absent : le petit script d’`index.html` l’a déjà retiré, parce que la
    // visiteuse l’a vu plus tôt dans la session. Rien ne masque la boutique,
    // elle est prête tout de suite.
    if (!ecran) {
      markAppReady()
      return
    }

    try {
      sessionStorage.setItem(SPLASH_CLE, 'vu')
    } catch {
      /* stockage refusé : l’écran se reverra, sans conséquence */
    }

    const minuteurs: number[] = []
    const apres = (ms: number) =>
      new Promise<void>((resolve) => {
        minuteurs.push(window.setTimeout(resolve, ms))
      })

    let fini = false
    const effacer = () => {
      if (fini) return
      fini = true
      ecran.classList.add('ecran-chargement--sort')
      // Le signal part avec le début du fondu, pas à la fin : la fenêtre de
      // consentement apparaît ainsi dans le même mouvement, sans temps mort.
      markAppReady()
      minuteurs.push(window.setTimeout(() => ecran.remove(), FONDU_MS))
    }

    const reduit = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const polices = document.fonts?.ready ?? Promise.resolve()

    Promise.all([polices, contenuPret, apres(reduit ? TRACE_REDUIT_MS : TRACE_MS)])
      .then(effacer)
      .catch(effacer)

    minuteurs.push(window.setTimeout(effacer, SECURITE_MS))

    return () => minuteurs.forEach(clearTimeout)
  }, [])

  return null
}
