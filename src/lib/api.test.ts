import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiRequest, fetchAllProducts, fetchHomepageProducts, resolveMediaUrl } from './api'
import { getActiveRequests } from './loading'

afterEach(() => vi.unstubAllGlobals())

describe('resolveMediaUrl', () => {
  it('pointe les médias téléversés vers le serveur API', () => {
    expect(resolveMediaUrl('/v1/catalog/media/2026-12/photo.webp', 'https://api.example/'))
      .toBe('https://api.example/v1/catalog/media/2026-12/photo.webp')
  })

  it('normalise les entités HTML sans modifier les URL publiques', () => {
    expect(resolveMediaUrl('https://cdn.example/photo.jpg?a=1&amp;b=2'))
      .toBe('https://cdn.example/photo.jpg?a=1&b=2')
  })

  // En production, `images.map(resolveMediaUrl)` passait l'index du tableau
  // comme base d'API : « r.replace is not a function » faisait tomber toute
  // la requête de catalogue dès qu'un produit portait une image téléversée.
  it('ignore un second argument qui n’est pas une adresse', () => {
    const resolues = ['/v1/catalog/media/2026-12/photo.avif'].map(resolveMediaUrl)
    expect(resolues[0]).toMatch(/\/v1\/catalog\/media\/2026-12\/photo\.avif$/)
    expect(resolues[0]).not.toMatch(/^0/)
  })
})

describe('apiRequest', () => {
  it('signale une page HTML renvoyée à la place du JSON API', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    )

    await expect(apiRequest('/v1/catalog/home-content')).rejects.toThrow('Réponse API non JSON')
  })

  it('refuse une réponse JSON null pour une requête réussie', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('null', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )

    await expect(apiRequest('/v1/catalog/home-content')).rejects.toThrow('Réponse API invalide')
  })

  it('signale une requête en cours puis retire le chargement à sa résolution', async () => {
    let resolveResponse!: (response: Response) => void
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve
    })
    vi.stubGlobal('fetch', vi.fn(() => response))

    const request = apiRequest('/v1/catalog/home-content')
    expect(getActiveRequests()).toBe(1)

    resolveResponse(new Response('{"items":[]}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    await expect(request).resolves.toEqual({ items: [] })
    expect(getActiveRequests()).toBe(0)
  })
})

describe('product catalog loading', () => {
  it('loads full catalogs in sequential pages and returns every product once', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: `product-${index}`,
      name: `Product ${index}`,
      brand: 'ROSERA',
      category: 'soin',
      subcategory: 'visage',
      type: 'serum',
      price: 1000,
      rating: 4.5,
      reviews: 10,
      tint: ['#ffffff', '#000000'],
    }))
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: firstPage,
        total: 101,
        page: 1,
        limit: 100,
        hasMore: true,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        items: [{
          id: 'product-100',
          name: 'Product 100',
          brand: 'ROSERA',
          category: 'soin',
          subcategory: 'visage',
          type: 'serum',
          price: 1000,
          rating: 4.5,
          reviews: 10,
          tint: ['#ffffff', '#000000'],
        }],
        total: 101,
        page: 2,
        limit: 100,
        hasMore: false,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const products = await fetchAllProducts()

    expect(products).toHaveLength(101)
    expect(products[100].id).toBe('product-100')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/v1/catalog/products?page=1&limit=100',
      '/v1/catalog/products?page=2&limit=100',
    ])
  })

  it('requests only the homepage product selection and maps its thumbnail', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      items: [{
        id: 'homepage-product',
        name: 'Soin',
        brand: 'ROSERA',
        category: 'maquillage',
        subcategory: 'teint',
        type: 'blush',
        price: 2500,
        rating: 4.5,
        reviews: 10,
        tint: ['#ffffff', '#000000'],
        thumbnail: 'https://cdn.example/thumbnail.webp',
      }],
      total: 1,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const products = await fetchHomepageProducts()
    const requestedUrl = String(fetchMock.mock.calls[0][0])

    expect(requestedUrl).toContain('/v1/catalog/products?view=home&limit=32&fields=')
    expect(products[0].images).toEqual(['https://cdn.example/thumbnail.webp'])
    expect(products[0].id).toBe('homepage-product')
  })
})
