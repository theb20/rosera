/**
 * L’écran de chargement, en HTML pur.
 *
 * Pourquoi ce doublon apparent du composant React : `SplashScreen` ne peut
 * rien montrer avant que le paquet JavaScript soit téléchargé, analysé et
 * exécuté. À la première ouverture sur une connexion lente, cela fait
 * plusieurs secondes de page blanche — puis le logo, puis la
 * boutique. L’écran arrivait donc après l’attente qu’il était censé
 * habiller.
 *
 * Ce balisage est injecté dans `index.html` par le greffon `splash()` de
 * `vite.config.ts`. Il s’affiche
 * dès que le navigateur a le HTML et la feuille de style, sans une ligne de
 * JavaScript. `SplashScreen` ne le redessine pas : il le reprend et l’efface
 * quand la boutique est prête (voir `components/SplashScreen.tsx`).
 *
 * Ce module n’est importé que par la configuration Vite, jamais par le
 * client : il ne part donc pas dans le paquet.
 *
 * ⚠️ Ses imports portent leur extension `.ts`, contrairement au reste des
 * sources. C’est une exigence du chargeur natif de `vite.config.ts` — celui
 * qui deviendra la norme dans une prochaine version de Vite — qui ne résout
 * pas les extensions implicites. Sans elles, Vite avertit à chaque démarrage.
 */
import { SPLASH_CLE, SPLASH_ID } from '../lib/splashKeys.ts'
import { LOGO_WORDMARK_STATIC_SRC } from './logoAssets.ts'

const LOGO_WIDTH = 1917
const LOGO_HEIGHT = 366

const LOGO_FRAGMENTS = [
  { x: 0, width: 263 },
  { x: 263, width: 356 },
  { x: 619, width: 268 },
  { x: 887, width: 349 },
  { x: 1236, width: 232 },
  { x: 1468, width: 370 },
  { x: 1838, width: 79 },
]

function logoSvg(): string {
  const lettres = LOGO_FRAGMENTS.map(({ x, width }, index) =>
    `<svg class="logo-chargement__lettre" x="${x}" y="0" width="${width}" height="${LOGO_HEIGHT}"` +
    ` viewBox="0 0 ${width} ${LOGO_HEIGHT}" style="animation-delay:${index * 140}ms">` +
    `<image href="${LOGO_WORDMARK_STATIC_SRC}" x="${-x}" y="0" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" />` +
    '</svg>',
  ).join('')

  return (
    `<svg class="logo-chargement" viewBox="0 0 ${LOGO_WIDTH} ${LOGO_HEIGHT}"` +
    ' aria-hidden="true" focusable="false">' +
    lettres +
    '</svg>'
  )
}

/**
 * Note les visites précédentes sans retirer l’écran : il doit rester visible
 * jusqu’à ce que le catalogue soit chargé, même si une requête échoue.
 * React utilise cette marque pour éviter de rejouer la durée minimale du logo.
 *
 * Il tient en quelques lignes et s’exécute avant le corps de page : c’est le
 * seul JavaScript que l’on s’autorise ici.
 */
function scriptReprise(allowLocalDisable: boolean): string {
  return [
    '<script>',
    '(function(){try{',
    `var e=document.getElementById(${JSON.stringify(SPLASH_ID)});`,
    ...(allowLocalDisable
      ? ['if(new URLSearchParams(location.search).get("sans-chargement")==="1"){if(e)e.remove();return;}']
      : []),
    `if(sessionStorage.getItem(${JSON.stringify(SPLASH_CLE)})==="vu"){`,
    'if(e){e.dataset.dejaVu="true";e.classList.add("ecran-chargement--deja-vu");}}',
    '}catch(_){}})()',
    '</script>',
  ].join('')
}

/** Le balisage complet, script de reprise compris. */
export function splashHtml(allowLocalDisable = false): string {
  return (
    `<div id="${SPLASH_ID}" class="ecran-chargement" role="status" aria-live="polite">` +
    '<span class="sr-only">Chargement</span>' +
    logoSvg() +
    '</div>' +
    scriptReprise(allowLocalDisable)
  )
}
