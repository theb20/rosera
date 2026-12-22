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

/**
 * Le second paramètre est un piège en `map()` : `images.map(resolveMediaUrl)`
 * passe l’index du tableau, et `(0).replace` fait tomber toute la requête de
 * catalogue. Il est donc normalisé plutôt que pris tel quel.
 */
export function resolveMediaUrl(source: string, apiBaseUrl: unknown = API_BASE_URL): string {
  const normalized = source.replace(/&amp;/g, '&')
  if (!normalized.startsWith('/v1/catalog/media/')) return normalized
  const base = typeof apiBaseUrl === 'string' ? apiBaseUrl : API_BASE_URL
  return `${base.replace(/\/$/, '')}${normalized}`
}

/** `map()` ne doit jamais atteindre le second paramètre de resolveMediaUrl. */
const resolveMediaUrls = (sources: string[]): string[] =>
  sources.map((source) => resolveMediaUrl(source))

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

type ProductPageResponse = {
  items?: Product[]
  total?: number
  page?: number
}

type HomepageProduct = Pick<
  Product,
  'id' | 'name' | 'brand' | 'category' | 'subcategory' | 'type' | 'price' | 'rating' | 'reviews' | 'tint'
> & Partial<Omit<Product, 'id' | 'name' | 'brand' | 'category' | 'subcategory' | 'type' | 'price' | 'rating' | 'reviews' | 'tint'>> & {
  thumbnail?: string
}

const PRODUCT_PAGE_SIZE = 100
const HOMEPAGE_PRODUCT_FIELDS = [
  'id', 'slug', 'name', 'brand', 'category', 'subcategory', 'type', 'price', 'oldPrice',
  'rating', 'reviews', 'stock', 'thumbnail', 'tint', 'parentProductId', 'shadeLabel',
  'shadeColor', 'shades', 'variants', 'isNew', 'isBestSeller',
].join(',')

function normalizeProducts(products: Product[]): Product[] {
  return products.map((product) => ({
    ...product,
    images: product.images && resolveMediaUrls(product.images),
    story: product.story?.map((block) => ({ ...block, image: resolveMediaUrl(block.image) })),
  }))
}

export async function fetchHomepageProducts(): Promise<Product[]> {
  const body = await apiRequest<{ items?: HomepageProduct[] }>(
    `/v1/catalog/products?view=home&limit=32&fields=${encodeURIComponent(HOMEPAGE_PRODUCT_FIELDS)}`,
  )
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse des produits de la page d’accueil invalide')
  }
  return body.items.map(({ thumbnail, ...product }) => ({
    ...product,
    description: product.description ?? '',
    images: thumbnail
      ? [resolveMediaUrl(thumbnail)]
      : product.images && resolveMediaUrls(product.images),
  }))
}

export async function fetchAllProducts(): Promise<Product[]> {
  const products: Product[] = []
  let page = 1
  let total = Number.POSITIVE_INFINITY

  while (products.length < total) {
    const body = await apiRequest<ProductPageResponse>(
      `/v1/catalog/products?page=${page}&limit=${PRODUCT_PAGE_SIZE}`,
    )
    if (!Array.isArray(body.items) || typeof body.total !== 'number' ||
      !Number.isInteger(body.total) || body.total < 0) {
      throw new Error('Réponse paginée du catalogue invalide')
    }
    if (body.page !== undefined && body.page !== page) {
      throw new Error('Page de catalogue inattendue')
    }
    products.push(...body.items)
    total = body.total
    if (body.page === undefined) {
      if (products.length !== total) {
        throw new Error('Le backend ne renvoie pas les métadonnées de pagination attendues')
      }
      break
    }
    if (body.items.length === 0 && products.length < total) {
      throw new Error('La pagination du catalogue est incomplète')
    }
    page += 1
  }

  if (products.length !== total) {
    throw new Error('La pagination du catalogue ne correspond pas au nombre de produits annoncé')
  }
  return normalizeProducts(products)
}

export async function fetchHomepageSlides(): Promise<BackgroundMedia[]> {
  const body = await apiRequest<{ items?: BackgroundMedia[] }>('/v1/catalog/home-content')
  if (!Array.isArray(body.items)) {
    throw new Error('Réponse de contenu de la page d’accueil invalide')
  }
  return body.items
}
