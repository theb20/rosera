import { useEffect } from 'react'
import { contenuPret, markAppReady } from '../lib/appReady'
import { SPLASH_CLE, SPLASH_ID } from '../lib/splashKeys'

/**
 * Pilote l’écran de chargement — il ne le dessine pas.
 *
 * Le logo ROSERA est affiché depuis le HTML de `index.html`
 * (voir `data/splashMarkup.ts`), et non ici. La raison tient à l’ordre des
 * choses : un composant React n’existe qu’une fois le paquet JavaScript
 * téléchargé, analysé et exécuté. À la première ouverture sur une connexion
 * lente, cela faisait plusieurs secondes de page blanche, *puis* l’écran de
 * chargement — l’habillage arrivait après l’attente qu’il devait habiller.
 * Écrit dans le HTML, le logo s’affiche dès que le CSS critique est lu, sans
 * attendre le chargement d’une feuille liée ou d’une ligne de JavaScript.
 *
 * Ce composant ne garde donc qu’un rôle : décider quand l’écran s’en va.
 * Il attend trois choses, et non plus un simple minuteur :
 *   — l’apparition du logo terminée, pour éviter de couper son entrée ;
 *   — les polices d’affichage, dont l’arrivée tardive faisait sauter le
 *     texte de la page sous les yeux de la visiteuse ;
 *   — le catalogue, pour qu’elle découvre une boutique garnie et non des
 *     rayons qui se remplissent après coup.
 *
 * Il reste affiché tant que le catalogue critique n’est pas chargé — mais
 * jamais au-delà de `ATTENTE_MAX_MS`. Sans ce plafond, une API muette
 * laissait le logo tourner indéfiniment : la boutique semblait morte, et
 * l’écran de panne lui-même restait caché derrière.
 *
 * Ce qu’il ne fait pas, volontairement :
 *   — il ne revient pas à chaque changement de route. Un rechargement
 *     complet le réaffiche jusqu’à ce que le catalogue soit de nouveau prêt.
 *   — il ne piège pas la lecture : `aria-hidden` sur le dessin, et un
 *     `role="status"` discret annonce simplement « Chargement ».
 */

/**
 * Temps au bout duquel l’écran s’efface quoi qu’il arrive, en ms.
 *
 * Mieux vaut une boutique qui s’avoue en difficulté qu’un logo qui tourne :
 * derrière cet écran se trouvent la bannière d’erreur, la navigation, le
 * panier et les pages qui, elles, fonctionnent peut-être très bien.
 */
const ATTENTE_MAX_MS = 8000

/** Durée minimale d’affichage du logo à la première visite, en ms. */
const LOGO_MS = 1700

/** Durée minimale sans mouvement à la première visite, en ms. */
const LOGO_REDUIT_MS = 400

/** Durée du fondu de sortie, accordée à `.ecran-chargement` dans `index.css`. */
const FONDU_MS = 420

export default function SplashScreen() {
  useEffect(() => {
    const ecran = document.getElementById(SPLASH_ID)

    // Absent : aucun écran de chargement n’a été injecté dans le HTML.
    if (!ecran) {
      markAppReady()
      return
    }

    const dejaVu = ecran.dataset.dejaVu === 'true'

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
    const dureeLogo = dejaVu ? 0 : reduit ? LOGO_REDUIT_MS : LOGO_MS

    // Course entre le départ normal et le plafond : le premier arrivé
    // l'emporte, et `effacer` ne s'exécute qu'une fois de toute façon.
    const depart = Promise.all([polices, contenuPret, apres(dureeLogo)]).then(() => undefined)
    const plafond = apres(ATTENTE_MAX_MS).then(() => {
      if (!fini) console.warn('Catalogue toujours absent : écran de chargement levé sans lui.')
    })

    Promise.race([depart, plafond])
      .then(effacer)
      .catch((error: unknown) => {
        console.error('Le démarrage de la boutique reste en attente.', error)
        // Même en cas d'échec : laisser l'écran en place serait pire.
        effacer()
      })

    return () => minuteurs.forEach(clearTimeout)
  }, [])

  return null
}
