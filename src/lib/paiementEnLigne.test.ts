import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { paymentIdempotencyKey, startOnlinePayment } from './orders'

/**
 * Le garde-fou du double clic, côté navigateur.
 *
 * GeniusPay ne connaît aucune idempotence : deux créations, ce sont deux
 * paiements pour une seule dette. Le serveur retombe sur la même tentative
 * quand la clé est la même ; encore faut-il que le navigateur renvoie la
 * même clé, y compris après un aller-retour sur la page du prestataire.
 */

/**
 * Les tests tournent en Node, sans navigateur : `localStorage` n'existe pas.
 * On en pose un en mémoire plutôt que d'ajouter jsdom pour quatre méthodes.
 */
function stockageEnMemoire() {
  const table = new Map<string, string>()
  return {
    getItem: (cle: string) => table.get(cle) ?? null,
    setItem: (cle: string, valeur: string) => void table.set(cle, valeur),
    removeItem: (cle: string) => void table.delete(cle),
    clear: () => table.clear(),
  }
}

beforeEach(() => vi.stubGlobal('localStorage', stockageEnMemoire()))

afterEach(() => vi.unstubAllGlobals())

describe('paymentIdempotencyKey', () => {
  it('rend la même clé tant que la commande et le montant ne changent pas', () => {
    const premiere = paymentIdempotencyKey('RO-20261221-AAAA', 15000)
    const seconde = paymentIdempotencyKey('RO-20261221-AAAA', 15000)
    expect(seconde).toBe(premiere)
  })

  it('change de clé quand le montant dû change', () => {
    // Un acompte encaissé entre-temps laisse un solde différent : c'est une
    // autre dette, donc une autre tentative.
    const avant = paymentIdempotencyKey('RO-20261221-AAAA', 15000)
    const apres = paymentIdempotencyKey('RO-20261221-AAAA', 9000)
    expect(apres).not.toBe(avant)
  })

  it('sépare deux commandes différentes', () => {
    const une = paymentIdempotencyKey('RO-20261221-AAAA', 15000)
    const autre = paymentIdempotencyKey('RO-20261221-BBBB', 15000)
    expect(autre).not.toBe(une)
  })

  it('reste stable même sans stockage disponible', () => {
    // Navigation privée, stockage plein : la clé doit rester déterministe,
    // sinon un rechargement de page ouvrirait un second paiement.
    const casse = {
      getItem: () => {
        throw new Error('stockage indisponible')
      },
      setItem: () => {
        throw new Error('stockage indisponible')
      },
    }
    vi.stubGlobal('localStorage', casse)
    const premiere = paymentIdempotencyKey('RO-20261221-CCCC', 15000)
    const seconde = paymentIdempotencyKey('RO-20261221-CCCC', 15000)
    expect(seconde).toBe(premiere)
  })
})

describe('startOnlinePayment', () => {
  it('porte le jeton de la commande et la clé d’idempotence', async () => {
    const appels: RequestInit[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init: RequestInit) => {
        appels.push(init)
        return Promise.resolve(
          new Response(
            JSON.stringify({
              intentId: 'pi-1',
              reference: 'MTX-1',
              checkoutUrl: 'https://geniuspay.ci/pay/MTX-1',
              amount: 15000,
              currency: 'XOF',
              status: 'en-cours',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }),
    )

    const paiement = await startOnlinePayment('RO-20261221-AAAA', 'jeton-secret', 'cle-1', 'wave')
    expect(paiement.checkoutUrl).toBe('https://geniuspay.ci/pay/MTX-1')

    const entetes = new Headers(appels[0]?.headers)
    expect(entetes.get('X-Order-Access-Token')).toBe('jeton-secret')
    expect(entetes.get('Idempotency-Key')).toBe('cle-1')
  })

  it('remonte le refus du serveur sans inventer de page de paiement', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'this order is already settled' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    await expect(
      startOnlinePayment('RO-20261221-AAAA', 'jeton-secret', 'cle-1'),
    ).rejects.toThrow('already settled')
  })
})
