import { describe, expect, it } from 'vitest'
import {
  compterAttention,
  demandeAttention,
  expliquerTentative,
  libelleIssue,
  messageConfiguration,
  quand,
  resumeReconciliation,
  type EtatPaiementEnLigne,
  type Tentative,
} from './paiementsEnLigne'

/**
 * Ce que cet écran doit dire, et surtout ce qu'il ne doit pas laisser croire.
 *
 * Deux affirmations fausses coûteraient cher : annoncer « échec » là où l'on
 * ne sait pas — ce qui pousse à refaire payer quelqu'un qui a déjà payé — et
 * annoncer « payé » là où le registre est vide.
 */

function tentative(partiel: Partial<Tentative> = {}): Tentative {
  return {
    id: 'pi-1',
    orderNumber: 'RO-20261221-AAAA',
    amount: 15000,
    currency: 'XOF',
    status: 'en-cours',
    attempts: 1,
    settled: false,
    createdAt: '2026-12-21T08:00:00Z',
    updatedAt: '2026-12-21T08:00:00Z',
    ...partiel,
  }
}

describe('demandeAttention', () => {
  it('signale une tentative incertaine', () => {
    // « Incertain » veut dire « on ne sait pas », et c'est le cas qui exige un
    // humain : le paiement existe peut-être chez le prestataire.
    expect(demandeAttention(tentative({ status: 'incertain' }))).toBe(true)
  })

  it('signale un paiement abouti que le registre ignore', () => {
    expect(demandeAttention(tentative({ status: 'abouti', settled: false }))).toBe(true)
  })

  it('ne signale pas un paiement abouti et inscrit', () => {
    expect(demandeAttention(tentative({ status: 'abouti', settled: true }))).toBe(false)
  })

  it('ne signale pas un échec, ni une annulation, ni une expiration', () => {
    // Une cliente qui renonce n'est pas un incident : le signaler noierait
    // les deux cas qui comptent vraiment.
    for (const statut of ['echoue', 'annule', 'expire'] as const) {
      expect(demandeAttention(tentative({ status: statut }))).toBe(false)
    }
  })

  it('compte les tentatives à regarder dans une liste', () => {
    expect(
      compterAttention([
        tentative({ status: 'incertain' }),
        tentative({ status: 'abouti', settled: true }),
        tentative({ status: 'abouti', settled: false }),
        tentative({ status: 'echoue' }),
      ]),
    ).toBe(2)
  })
})

describe('expliquerTentative', () => {
  it('n’appelle jamais « échec » une tentative incertaine', () => {
    const phrase = expliquerTentative(tentative({ status: 'incertain' }))
    expect(phrase).not.toMatch(/échec|échou/i)
    expect(phrase).toMatch(/peut-être/)
  })

  it('dit qu’un paiement abouti sans registre a été refusé à l’écriture', () => {
    const phrase = expliquerTentative(tentative({ status: 'abouti', settled: false }))
    expect(phrase).toMatch(/registre/)
  })

  it('confirme un paiement abouti et inscrit', () => {
    expect(expliquerTentative(tentative({ status: 'abouti', settled: true }))).toMatch(/inscrite/)
  })
})

describe('messageConfiguration', () => {
  function etat(partiel: Partial<EtatPaiementEnLigne> = {}): EtatPaiementEnLigne {
    return {
      active: true,
      sandbox: true,
      webhookConfigured: true,
      currency: 'XOF',
      minimumAmount: 200,
      reconcileMinutes: 10,
      ...partiel,
    }
  }

  it('ne dit rien quand tout est en place en mode essai', () => {
    expect(messageConfiguration(etat())).toBeNull()
  })

  it('alerte quand aucun secret de webhook n’est configuré', () => {
    const avis = messageConfiguration(etat({ warning: 'webhook-absent' }))
    expect(avis?.ton).toBe('alerte')
    expect(avis?.texte).toMatch(/refusés/)
  })

  it('alerte quand la réconciliation est éteinte', () => {
    const avis = messageConfiguration(etat({ reconcileMinutes: 0, warning: 'reconciliation-eteinte' }))
    expect(avis?.ton).toBe('alerte')
    expect(avis?.texte).toMatch(/à la main/)
  })

  it('signale le mode réel comme une information, pas comme un défaut', () => {
    const avis = messageConfiguration(etat({ sandbox: false, warning: 'mode-reel' }))
    expect(avis?.ton).toBe('info')
    expect(avis?.texte).toMatch(/vrai débit/)
  })

  it('explique une passerelle éteinte sans parler de panne', () => {
    const avis = messageConfiguration(etat({ active: false, warning: 'non-configure' }))
    expect(avis?.texte).toMatch(/éteint/)
    expect(avis?.texte).toMatch(/rien n’est simulé/)
  })
})

describe('resumeReconciliation', () => {
  it('dit franchement qu’il n’y avait rien à vérifier', () => {
    expect(resumeReconciliation({ examined: 0, collected: 0, items: [] })).toMatch(/rien à vérifier/)
  })

  it('accorde le singulier et le pluriel', () => {
    expect(resumeReconciliation({ examined: 1, collected: 1, items: [] })).toBe(
      '1 tentative examinée, 1 encaissement retrouvé.',
    )
    expect(resumeReconciliation({ examined: 3, collected: 2, items: [] })).toBe(
      '3 tentatives examinées, 2 encaissements retrouvés.',
    )
  })

  it('ne laisse pas croire à un encaissement quand il n’y en a pas', () => {
    expect(resumeReconciliation({ examined: 4, collected: 0, items: [] })).toMatch(/aucun encaissement/)
  })
})

describe('libelleIssue', () => {
  it('traduit les codes du serveur', () => {
    expect(libelleIssue('montant-divergent')).toBe('Montant divergent')
    expect(libelleIssue('encaisse')).toBe('Encaissé')
  })

  it('rend le code brut plutôt que de masquer un cas inconnu', () => {
    // Un code non traduit doit rester visible : l'inventer ou l'effacer
    // ferait disparaître l'information au moment du dépannage.
    expect(libelleIssue('issue-inedite')).toBe('issue-inedite')
    expect(libelleIssue()).toBe('—')
  })
})

describe('quand', () => {
  it('lit le format SQLite comme de l’UTC', () => {
    // SQLite écrit « 2026-12-21 08:53:00 » sans fuseau, mais c'est de l'UTC.
    // Le lire comme une heure locale décalerait tout l'écran.
    expect(quand('2026-12-21 08:53:00')).toBe(quand('2026-12-21T08:53:00Z'))
  })

  it('rend un tiret pour une date absente ou illisible', () => {
    expect(quand()).toBe('—')
    expect(quand('')).toBe('—')
    expect(quand('pas une date')).toBe('—')
  })
})
