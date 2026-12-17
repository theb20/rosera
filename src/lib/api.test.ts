import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiRequest } from './api'

afterEach(() => vi.unstubAllGlobals())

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
})
