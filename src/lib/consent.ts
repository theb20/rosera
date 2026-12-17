/**
 * Consentement au dépôt d’informations dans le navigateur.
 *
 * Ce fichier n’existe pas pour afficher une fenêtre : il existe pour que le
 * choix du visiteur ait un effet. Une bannière qui enregistre « refusé » puis
 * continue de mesurer comme avant est pire que pas de bannière du tout —
 * elle fait croire à un contrôle qui n’existe pas. Chaque catégorie décrite
 * ici commande donc du code réel :
 *
 *   — `personnalisation` : l’historique des fiches consultées
 *     (`lib/recentlyViewed`). Refusé, il n’est plus écrit, et ce qui avait
 *     été gardé est effacé.
 *   — `audience` : les événements de mesure (`lib/analytics`). Refusé,
 *     `track()` ressort sans rien faire.
 *
 * Le nécessaire — panier, favoris, coordonnées gardées à votre demande, et
 * ce choix lui-même — ne se refuse pas : sans lui la boutique ne fonctionne
 * pas, et la loi ne demande pas de consentement pour cela.
 *
 * ⚠️ Un tiers est désormais en jeu : accepter « audience », c’est transmettre
 * à Google Analytics. La maison n’a en revanche aucun partenaire publicitaire
 * et ne revend rien. Le jour où une régie entre ici, il faudra ajouter sa
 * catégorie — et la décrire telle qu’elle est.
 */
const KEY = 'rosera-consentement'

/**
 * Version des catégories proposées.
 *
 * Un choix fait sur une liste de catégories ne vaut pas pour une autre :
 * si une catégorie apparaît, ce numéro change et la question est reposée.
 *
 * Version 2 : « audience » envoie désormais vers Google Analytics. Un « oui »
 * donné en version 1 portait sur une mesure interne sans tiers ; il ne vaut
 * pas accord pour transmettre à Google, alors la question est reposée.
 */
const VERSION = 2

export interface Consent {
  /** Toujours vrai : panier, favoris, sécurité. Présent pour être lisible. */
  necessaire: true
  personnalisation: boolean
  audience: boolean
  /** Date du choix, en ISO. Preuve de la date, et point de départ du délai. */
  date: string
  version: number
}

export const ALL_REFUSED = { personnalisation: false, audience: false }
export const ALL_ACCEPTED = { personnalisation: true, audience: true }

/** Le choix enregistré, ou `null` si la question n’a pas encore été posée. */
export function readConsent(): Consent | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<Consent>
    // Un choix d’une version antérieure ne porte pas sur les mêmes
    // catégories : il est ignoré, et la question revient.
    if (parsed.version !== VERSION) return null
    return {
      necessaire: true,
      personnalisation: parsed.personnalisation === true,
      audience: parsed.audience === true,
      date: typeof parsed.date === 'string' ? parsed.date : new Date().toISOString(),
      version: VERSION,
    }
  } catch {
    // Stockage indisponible (navigation privée verrouillée, quota) : on
    // se comporte comme si rien n’avait été accepté.
    return null
  }
}

/** Enregistre le choix et prévient le reste de la page. */
export function saveConsent(choix: { personnalisation: boolean; audience: boolean }): Consent {
  const consent: Consent = {
    necessaire: true,
    personnalisation: choix.personnalisation,
    audience: choix.audience,
    date: new Date().toISOString(),
    version: VERSION,
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(consent))
  } catch {
    /* Le refus de stocker n’empêche pas d’appliquer le choix de la visite. */
  }
  // Le refus doit effacer, pas seulement empêcher d’écrire ensuite : ce qui
  // a été gardé avant le choix n’a plus de raison d’être conservé.
  if (!choix.personnalisation) {
    try {
      localStorage.removeItem('rosera-recents')
    } catch {
      /* rien à faire */
    }
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: consent }))
  return consent
}

/** Efface le choix : la question sera reposée. */
export function clearConsent(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* rien à faire */
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: null }))
}

/** Une catégorie est-elle autorisée ? Sans choix, la réponse est non. */
export function allows(categorie: 'personnalisation' | 'audience'): boolean {
  return readConsent()?.[categorie] === true
}

/** Nom de l’événement émis à chaque changement de choix. */
export const CONSENT_EVENT = 'rosera:consentement'

/** Nom de l’événement qui rouvre la fenêtre de choix. */
export const REOPEN_EVENT = 'rosera:rouvrir-consentement'

/** Rouvre la fenêtre de choix depuis n’importe où (pied de page, confidentialité). */
export function reopenConsent(): void {
  window.dispatchEvent(new Event(REOPEN_EVENT))
}
