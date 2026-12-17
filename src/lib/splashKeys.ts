/**
 * Les deux repères de l’écran de chargement, partagés par les deux bouts.
 *
 * L’écran est écrit dans `index.html` (voir `data/splashMarkup.ts`) et
 * effacé par `components/SplashScreen.tsx`. Ils doivent donc s’accorder sur
 * un identifiant et une clé de session — mais le composant ne peut pas
 * importer le générateur de balisage, qui tire avec lui les 4 Ko de tracés
 * du monogramme. D’où ce module, volontairement réduit à deux chaînes.
 */

/** Identifiant par lequel le composant retrouve l’écran déjà en place. */
export const SPLASH_ID = 'ecran-chargement'

/** Clé de session : l’écran se joue une fois, pas à chaque page. */
export const SPLASH_CLE = 'rosera-splash'
