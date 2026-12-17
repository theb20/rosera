import type { Product } from '../data/products'
import type { BackgroundMedia } from '../data/home'

const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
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
}

export async function fetchProducts(): Promise<Product[]> {
  const body = await apiRequest<{ items?: Product[] }>('/v1/catalog/products')
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse catalogue invalide')
  }
  return body.items
}

export async function fetchHomepageSlides(): Promise<BackgroundMedia[]> {
  const body = await apiRequest<{ items?: BackgroundMedia[] }>('/v1/catalog/home-content')
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse de contenu de la page d’accueil invalide')
  }
  return body.items
}
