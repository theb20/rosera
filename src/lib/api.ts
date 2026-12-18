import type { Product } from '../data/products'
import type { BackgroundMedia } from '../data/home'
import { beginLoadingRequest } from './loading'

/**
 * Adresse du backend.
 *
 * En développement, elle reste vide : les appels partent en relatif sur le
 * serveur Vite, dont le proxy (`vite.config.ts`) les renvoie vers le backend
 * local. C’est ce qu’on veut — on ne développe pas contre la production.
 *
 * En production, il faut une adresse absolue. Sans elle, les appels partaient
 * en relatif sur Firebase Hosting, dont la règle de réécriture renvoie tout
 * vers `index.html` : l’API répondait donc 200 avec une page HTML, et la
 * boutique s’ouvrait sans catalogue.
 *
 * L’adresse est écrite ici plutôt que dans le seul `.env.production`, parce
 * que `.env.*` est ignoré par git : un build fait ailleurs — intégration
 * continue, autre machine — repartirait sans adresse et reproduirait la
 * panne. `VITE_API_URL` reste prioritaire pour viser une préproduction.
 *
 * ⚠️ À changer ici le jour où le backend déménage.
 */
const API_PRODUCTION = 'https://renewed-imagination-production.up.railway.app'

const API_BASE_URL = (
  import.meta.env.VITE_API_URL ?? (import.meta.env.PROD ? API_PRODUCTION : '')
).replace(/\/$/, '')

export function resolveMediaUrl(source: string, apiBaseUrl = API_BASE_URL): string {
  const normalized = source.replace(/&amp;/g, '&')
  if (!normalized.startsWith('/v1/catalog/media/')) return normalized
  return `${apiBaseUrl.replace(/\/$/, '')}${normalized}`
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const finishLoading = beginLoadingRequest()
  try {
    const headers = new Headers(init.headers)
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
    if (response.status === 204) return undefined as T

    let body: unknown
    try {
      body = await response.json()
    } catch {
      if (response.ok) {
        throw Object.assign(new Error(`Réponse API non JSON (${response.status}) pour ${path}`), {
          status: response.status,
        })
      }
    }
    if (!response.ok) {
      const message =
        body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error
          : `API error (${response.status})`
      throw Object.assign(new Error(message), { status: response.status })
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw Object.assign(new Error(`Réponse API invalide (${response.status}) pour ${path}`), {
        status: response.status,
      })
    }
    return body as T
  } finally {
    finishLoading()
  }
}

export async function fetchProducts(): Promise<Product[]> {
  const body = await apiRequest<{ items?: Product[] }>('/v1/catalog/products')
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse catalogue invalide')
  }
  return body.items.map((product) => ({
    ...product,
    images: product.images?.map(resolveMediaUrl),
    story: product.story?.map((block) => ({ ...block, image: resolveMediaUrl(block.image) })),
  }))
}

export async function fetchHomepageSlides(): Promise<BackgroundMedia[]> {
  const body = await apiRequest<{ items?: BackgroundMedia[] }>('/v1/catalog/home-content')
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse de contenu de la page d’accueil invalide')
  }
  return body.items
}
