export interface Merchant {
  id: string
  email: string
  name: string
  expiresAt?: string
}

export interface Category {
  id: string
  label: string
  subcategories: Array<{
    id: string
    label: string
    types: Array<{ id: string; label: string }>
  }>
}

export interface Variant {
  name: string
  value: string
  sku: string
  stock: number
  label?: string
  price?: number
}

export interface Product {
  id: string
  publicId: string
  sku: string
  name: string
  brand: string
  categoryId: string
  subcategoryId: string
  typeId: string
  description: string
  price: number
  promoPrice?: number
  stock: number
  variants: Variant[]
  images: string[]
  validationStatus: string
}

export type RevisionStatus =
  | 'draft' | 'submitted' | 'in_review' | 'pending_approval' | 'approved' | 'rejected' | 'published'

export interface Revision {
  id: string
  version: number
  status: RevisionStatus
  reviewNote: string
  createdAt: string
  updatedAt: string
  submittedAt?: string
  publishedAt?: string
}

export interface Catalog {
  revision: Revision
  items: Product[]
}

const API_BASE = (import.meta.env.VITE_MERCHANT_API_URL ?? '').replace(/\/$/, '')
const TOKEN_KEY = 'rosera-merchant-token'

export const getToken = () => sessionStorage.getItem(TOKEN_KEY)
export const saveToken = (token: string) => sessionStorage.setItem(TOKEN_KEY, token)
export const clearToken = () => sessionStorage.removeItem(TOKEN_KEY)

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (import.meta.env.PROD && !API_BASE) {
    throw new Error('Le service marchand n’est pas configuré.')
  }
  const headers = new Headers(init.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  if (response.status === 204) return undefined as T
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Le service marchand a répondu ${response.status}.`
    throw Object.assign(new Error(message), { status: response.status })
  }
  return body as T
}

export const api = {
  login: (email: string, password: string, turnstileToken: string) =>
    request<{ accessToken: string; merchant: Merchant }>('/v1/merchant/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, turnstileToken }),
    }),
  me: () => request<Merchant>('/v1/merchant/auth/me'),
  logout: () => request('/v1/merchant/auth/logout', { method: 'POST' }),
  categories: () => request<{ items: Category[] }>('/v1/merchant/categories'),
  catalog: () => request<Catalog>('/v1/merchant/catalog'),
  revisions: () => request<{ items: Revision[] }>('/v1/merchant/catalog/revisions'),
  createDraft: () => request<Catalog>('/v1/merchant/catalog/drafts', { method: 'POST' }),
  createProducts: (items: Omit<Product, 'id' | 'publicId' | 'validationStatus'>[]) =>
    request<{ createdIds: string[] }>('/v1/merchant/catalog/products/bulk', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  updateProduct: (product: Product) =>
    request(`/v1/merchant/catalog/products/${encodeURIComponent(product.id)}`, {
      method: 'PUT',
      body: JSON.stringify({
        sku: product.sku,
        name: product.name,
        brand: product.brand,
        categoryId: product.categoryId,
        subcategoryId: product.subcategoryId,
        typeId: product.typeId,
        description: product.description,
        price: product.price,
        promoPrice: product.promoPrice ?? null,
        stock: product.stock,
        variants: product.variants,
        images: product.images,
      }),
    }),
  bulkUpdate: (ids: string[], changes: { price?: number; promoPrice?: number; stock?: number }) =>
    request<{ updated: number }>('/v1/merchant/catalog/products/bulk', {
      method: 'PATCH',
      body: JSON.stringify({ ids, ...changes }),
    }),
  bulkDelete: (ids: string[]) =>
    request<{ deleted: number }>('/v1/merchant/catalog/products/bulk', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
    }),
  uploadImage: (file: File) => {
    const body = new FormData()
    body.append('file', file)
    return request<{ id: string; url: string; name: string }>('/v1/merchant/catalog/images', {
      method: 'POST',
      body,
    })
  },
  submit: () => request('/v1/merchant/catalog/submit', { method: 'POST' }),
  image: async (id: string) => {
    const token = getToken()
    const response = await fetch(`${API_BASE}/v1/merchant/catalog/images/${encodeURIComponent(id)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!response.ok) throw new Error('Image non disponible.')
    return URL.createObjectURL(await response.blob())
  },
}
