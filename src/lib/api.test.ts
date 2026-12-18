import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiRequest, resolveMediaUrl } from './api'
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
