import { lazy, type ComponentType } from 'react'

/**
 * `React.lazy`, mais qui survit à une mise en ligne pendant la visite.
 *
 * Les paquets de pages portent une empreinte dans leur nom : `Profile-DdAe…js`
 * devient `Profile-7fK2…js` à la version suivante, et l'ancien disparaît. Un
 * onglet resté ouvert garde pourtant l'ancien `index.html`, donc les anciens
 * noms. À la première navigation vers une page différée, il réclame un fichier
 * qui n'existe plus : l'import échoue, et React remonte l'erreur jusqu'à
 * l'écran — « Failed to fetch dynamically imported module ».
 *
 * Ce n'est pas une panne, c'est une page périmée. La réponse est donc de
 * recharger : le navigateur reprend `index.html`, qui n'est jamais mis en
 * cache (voir `admin/firebase.json`), et repart sur les bons noms.
 *
 * Un seul rechargement, et seulement si l'on n'en revient pas déjà : une
 * erreur qui tiendrait après le rechargement — un réseau coupé, un fichier
 * vraiment absent — doit être montrée, pas transformée en boucle de
 * rechargements devant laquelle la visiteuse n'a plus la main.
 */
const CLE_REPRISE = 'rosera-admin:reprise-module'

export function lazyPage<T extends ComponentType<unknown>>(
  charger: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      const module = await charger()
      // Un import réussi referme la parenthèse : la prochaine mise en ligne
      // aura droit à son propre rechargement.
      try {
        sessionStorage.removeItem(CLE_REPRISE)
      } catch {
        /* Stockage refusé (navigation privée stricte) : sans importance ici. */
      }
      return module
    } catch (cause) {
      let dejaTente = true
      try {
        dejaTente = sessionStorage.getItem(CLE_REPRISE) === '1'
        if (!dejaTente) sessionStorage.setItem(CLE_REPRISE, '1')
      } catch {
        // Sans stockage, on ne peut pas savoir si l'on a déjà rechargé : on
        // s'abstient plutôt que de risquer la boucle.
        dejaTente = true
      }

      if (dejaTente) throw cause

      window.location.reload()
      // La page s'en va : cette promesse n'a pas à se résoudre, et surtout pas
      // à rejeter — un rejet afficherait l'erreur le temps du rechargement.
      return new Promise<never>(() => {})
    }
  })
}
