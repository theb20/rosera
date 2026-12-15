/**
 * Mémoire des produits consultés, gardée dans le navigateur.
 *
 * Aucun compte n’étant branché, c’est le seul endroit où cet historique peut
 * vivre. Il ne quitte pas l’appareil et ne sert qu’à réafficher des fiches
 * déjà vues.
 */
import { allows } from './consent'

const KEY = 'rosera-recents'
const MAX = 8

export function readRecents(): string[] {
  if (!allows('personnalisation')) return []
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  } catch {
    // Stockage refusé (navigation privée, réglages) : on s’en passe.
    return []
  }
}

/**
 * Place `id` en tête, sans doublon, et oublie au-delà de huit.
 *
 * Rien n’est écrit sans la catégorie « personnalisation » : c’est elle que
 * le visiteur accepte ou refuse dans la fenêtre de consentement. Le refus se
 * voit ici, pas seulement dans un stockage marqué « refusé ».
 */
export function pushRecent(id: string): void {
  if (!allows('personnalisation')) return
  try {
    const next = [id, ...readRecents().filter((other) => other !== id)].slice(0, MAX)
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* rien à faire : l’historique est un confort, pas une fonction du panier */
  }
}

/** Oublie tout l’historique. Appelé depuis la page compte. */
export function clearRecents(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* rien à nettoyer */
  }
}
