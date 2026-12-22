import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchReviews, voteReviewHelpful } from './reviews'

afterEach(() => vi.unstubAllGlobals())

/** Intercepte `fetch` et rend l'adresse appelée avec le corps servi. */
function interceptor(corps: unknown) {
  const appels: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      appels.push(url)
      return Promise.resolve(
        new Response(JSON.stringify(corps), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }),
  )
  return appels
}

describe('fetchReviews', () => {
  // Les valeurs par défaut ne doivent rien ajouter à l'adresse : une page
  // « ?tri=recent&page=1 » casserait la mise en cache HTTP pour rien.
  it('n’écrit aucun paramètre pour un appel par défaut', async () => {
    const appels = interceptor({ items: [], count: 0, average: 0 })
    await fetchReviews('oud')
    expect(appels[0]).toMatch(/\/v1\/catalog\/products\/oud\/reviews$/)
  })

  it('transmet le tri, la note, les photos et la page', async () => {
    const appels = interceptor({ items: [], count: 0, average: 0 })
    await fetchReviews('oud', { tri: 'utile', note: 2, avecPhotos: true, page: 3 })
    expect(appels[0]).toContain('tri=utile')
    expect(appels[0]).toContain('note=2')
    expect(appels[0]).toContain('photos=1')
    expect(appels[0]).toContain('page=3')
  })

  it('encode un identifiant de produit qui contient une barre oblique', async () => {
    const appels = interceptor({ items: [], count: 0, average: 0 })
    await fetchReviews('a/b')
    // Sans encodage, « a/b » ouvrirait une sous-route du catalogue.
    expect(appels[0]).toContain('/products/a%2Fb/reviews')
  })

  /*
    Un serveur plus ancien ne renvoie ni répartition, ni photos, ni compteur
    d'utilité. La page doit rester affichable : c'est exactement ce qui se
    passe entre le déploiement du front et celui du backend.
  */
  it('comble les champs qu’un serveur plus ancien ne renvoie pas', async () => {
    interceptor({
      items: [{ id: 'a', author: 'Awa', rating: 5, body: 'Très bien.', createdAt: '2026-01-01T00:00:00Z' }],
      count: 1,
      average: 5,
    })
    const liste = await fetchReviews('oud')
    expect(liste.items[0].photos).toEqual([])
    expect(liste.items[0].helpful).toBe(0)
    expect(liste.distribution).toEqual({ '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 })
    expect(liste.hasMore).toBe(false)
    expect(liste.page).toBe(1)
  })

  it('conserve la répartition et la réponse quand le serveur les donne', async () => {
    interceptor({
      items: [
        {
          id: 'a',
          author: 'Awa',
          rating: 4,
          body: 'Très bien.',
          createdAt: '2026-01-01T00:00:00Z',
          reply: 'Merci Awa.',
          replyAt: '2026-01-02T00:00:00Z',
          helpful: 7,
          photos: ['/v1/catalog/media/avis/2026-01/abc.png'],
        },
      ],
      count: 1,
      average: 4,
      distribution: { '4': 1 },
      matching: 1,
      page: 2,
      hasMore: true,
    })
    const liste = await fetchReviews('oud', { page: 2 })
    expect(liste.items[0].reply).toBe('Merci Awa.')
    expect(liste.items[0].helpful).toBe(7)
    expect(liste.items[0].photos).toHaveLength(1)
    // Les notes absentes restent présentes à zéro : une barre manquante et
    // une barre vide ne se dessinent pas pareil.
    expect(liste.distribution).toEqual({ '1': 0, '2': 0, '3': 0, '4': 1, '5': 0 })
    expect(liste.hasMore).toBe(true)
  })
})

describe('voteReviewHelpful', () => {
  it('rend le compte servi par le serveur, jamais un incrément local', async () => {
    const appels = interceptor({ id: 'a', helpful: 12, counted: false })
    // `counted: false` dit que le vote n'a pas été retenu — le compte
    // affiché doit rester celui du serveur, pas « précédent + 1 ».
    await expect(voteReviewHelpful('oud', 'a')).resolves.toBe(12)
    expect(appels[0]).toContain('/products/oud/reviews/a/utile')
  })

  it('retombe sur zéro si le serveur ne donne pas de compte', async () => {
    interceptor({ id: 'a' })
    await expect(voteReviewHelpful('oud', 'a')).resolves.toBe(0)
  })
})
