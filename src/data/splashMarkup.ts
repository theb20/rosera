/**
 * L’écran de chargement, en HTML pur.
 *
 * Pourquoi ce doublon apparent du composant React : `SplashScreen` ne peut
 * rien montrer avant que le paquet JavaScript soit téléchargé, analysé et
 * exécuté. À la première ouverture sur une connexion lente, cela fait
 * plusieurs secondes de page blanche — puis le monogramme, puis la
 * boutique. L’écran arrivait donc après l’attente qu’il était censé
 * habiller.
 *
 * Ce balisage est injecté dans `index.html` par le greffon `splash()` de
 * `vite.config.ts`, à partir des mêmes tracés que le composant. Il s’affiche
 * dès que le navigateur a le HTML et la feuille de style, sans une ligne de
 * JavaScript. `SplashScreen` ne le redessine pas : il le reprend et l’efface
 * quand la boutique est prête (voir `components/SplashScreen.tsx`).
 *
 * Ce module n’est importé que par la configuration Vite, jamais par le
 * client : il ne part donc pas dans le paquet.
 */
import { SHOP } from '../config'
import { SPLASH_CLE, SPLASH_ID } from '../lib/splashKeys'
import { LOGO_FILL, LOGO_STROKES, LOGO_VIEWBOX } from './logoPaths'

/**
 * Efface l’écran avant le premier rendu chez qui l’a déjà vu dans la
 * session. Sans ce script, l’écran réapparaîtrait à chaque rechargement le
 * temps que React le retire — un clignotement à chaque page.
 *
 * Il tient en quelques lignes et s’exécute avant le corps de page : c’est le
 * seul JavaScript que l’on s’autorise ici.
 */
function scriptReprise(): string {
  return [
    '<script>',
    '(function(){try{',
    `if(sessionStorage.getItem(${JSON.stringify(SPLASH_CLE)})==="vu"){`,
    `var e=document.getElementById(${JSON.stringify(SPLASH_ID)});`,
    'if(e)e.remove();}',
    '}catch(_){}})()',
    '</script>',
  ].join('')
}

/** Le balisage complet, script de reprise compris. */
export function splashHtml(): string {
  const traits = LOGO_STROKES.map(
    (d, i) =>
      `<path d="${d}" fill="none" stroke="#1b1b1f" stroke-width="6"` +
      ` stroke-linecap="round" stroke-linejoin="round" pathLength="1"` +
      // Chaque boucle part un peu après la précédente, comme dans le composant.
      ` style="animation-delay:${i * 110}ms" />`,
  ).join('')

  return (
    `<div id="${SPLASH_ID}" class="ecran-chargement" role="status" aria-live="polite">` +
    '<span class="sr-only">Chargement</span>' +
    '<div class="flex flex-col items-center gap-6">' +
    `<svg viewBox="${LOGO_VIEWBOX}" class="h-[132px] w-[132px] max-md:h-[104px] max-md:w-[104px]"` +
    ' aria-hidden="true" focusable="false">' +
    `<g class="trace-logo">${traits}</g>` +
    `<path class="plein-logo" d="${LOGO_FILL}" fill="#1b1b1f" fill-rule="evenodd" />` +
    '</svg>' +
    `<p class="nom-chargement font-display text-[13px] uppercase text-[#1b1b1f]">${SHOP.name}</p>` +
    '</div></div>' +
    scriptReprise()
  )
}
