/**
 * Favoris, gardés dans le navigateur.
 *
 * Aucun service de comptes n’étant branché, la liste ne quitte pas l’appareil :
 * elle survit au rechargement, pas au changement de navigateur. Le jour où un
 * compte existera, il suffira de remplacer `read` et `write` par des appels
 * réseau — le reste de l’application passe par les fonctions ci-dessous.
 *
 * Le store est partagé : la fiche produit, l’en-tête et la page compte lisent
 * la même source et se redessinent ensemble, via `useSyncExternalStore`.
 */
import { useSyncExternalStore } from 'react'

const KEY = 'rosera-favoris'

/** Instantané mémorisé : `useSyncExternalStore` compare les références, et un
 *  nouveau tableau à chaque lecture provoquerait une boucle de rendu. */
let snapshot: string[] = load()
const listeners = new Set<() => void>()

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []
  } catch {
    // Stockage refusé (navigation privée, réglages) : on s’en passe.
    return []
  }
}

function commit(next: string[]): void {
  snapshot = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* la liste reste en mémoire pour la session */
  }
  listeners.forEach((notify) => notify())
}

export function readFavorites(): string[] {
  return snapshot
}

export function isFavorite(id: string): boolean {
  return snapshot.includes(id)
}

/** Ajoute ou retire `id`. Renvoie l’état après le basculement. */
export function toggleFavorite(id: string): boolean {
  const had = snapshot.includes(id)
  commit(had ? snapshot.filter((other) => other !== id) : [id, ...snapshot])
  return !had
}

export function removeFavorite(id: string): void {
  if (snapshot.includes(id)) commit(snapshot.filter((other) => other !== id))
}

export function clearFavorites(): void {
  commit([])
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  // Un autre onglet qui modifie la liste écrit dans le même stockage : on se
  // recale dessus plutôt que d’afficher deux vérités.
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) {
      snapshot = load()
      listeners.forEach((l) => l())
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', onStorage)
  }
}

/** Liste réactive des favoris. */
export function useFavorites(): string[] {
  return useSyncExternalStore(subscribe, readFavorites, () => snapshot)
}
