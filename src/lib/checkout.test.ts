import { describe, expect, it } from 'vitest'
import {
  completerContact,
  EMPTY_CHECKOUT,
  isEmail,
  isPhone,
  validateAddress,
  validateContact,
  validatePaymentStep,
  validateShippingStep,
  type CheckoutData,
} from './checkout'
import { orderNumber } from './orders'
import { paymentMethodsFor } from '../data/paymentMethods'
import { computeTotals } from './cartService'
import { PROMO_CODES } from '../data/cartConfig'

/** Un dossier complet, dont chaque test retire ce qu’il veut éprouver. */
const complet: CheckoutData = {
  ...EMPTY_CHECKOUT,
  contact: { firstName: 'Awa', lastName: 'Koné', email: 'awa@exemple.ci', phone: '07 00 11 22 33' },
  shippingAddress: { address: 'Riviera 3, rue L104', city: 'Abidjan', landmark: 'Face pharmacie', notes: '' },
}

describe('isEmail', () => {
  it('accepte une adresse ordinaire', () => {
    expect(isEmail('awa@exemple.ci')).toBe(true)
    expect(isEmail('a.b-c+d@sous.domaine.fr')).toBe(true)
  })

  it('refuse ce qui n’a pas de domaine pointé', () => {
    expect(isEmail('awa@exemple')).toBe(false)
    expect(isEmail('awa.exemple.ci')).toBe(false)
    expect(isEmail('awa @exemple.ci')).toBe(false)
    expect(isEmail('')).toBe(false)
  })
})

describe('isPhone', () => {
  it('ignore la mise en forme et l’indicatif', () => {
    expect(isPhone('07 00 11 22 33')).toBe(true)
    expect(isPhone('+225 07 00 11 22 33')).toBe(true)
    expect(isPhone('06.12.34.56.78')).toBe(true)
  })

  it('refuse un numéro trop court ou trop long', () => {
    expect(isPhone('0700')).toBe(false)
    expect(isPhone('1234567890123456')).toBe(false)
  })
})

describe('validateContact', () => {
  it('ne reproche rien à un contact complet', () => {
    expect(validateContact(complet.contact)).toEqual({})
  })

  it('nomme chaque champ manquant', () => {
    const errors = validateContact(EMPTY_CHECKOUT.contact)
    expect(Object.keys(errors).sort()).toEqual(['email', 'firstName', 'lastName', 'phone'])
  })

  it('distingue un champ vide d’un champ mal rempli', () => {
    const vide = validateContact({ ...complet.contact, email: '' })
    const faux = validateContact({ ...complet.contact, email: 'awa@exemple' })
    expect(vide.email).not.toEqual(faux.email)
  })
})

describe('validateAddress', () => {
  it('exige un repère à l’adresse de livraison', () => {
    const sansRepere = { ...complet.shippingAddress, landmark: '' }
    expect(validateAddress(sansRepere, 'ci').landmark).toBeTruthy()
  })

  it('demande une ville ou une commune', () => {
    const vide = { address: '', city: '', landmark: '', notes: '' }
    expect(validateAddress(vide, 'ci').city).toContain('commune')
  })
})

describe('validateShippingStep', () => {
  it('laisse passer un dossier complet avec un mode choisi', () => {
    expect(validateShippingStep(complet, 'ci', 'standard-abidjan')).toEqual({})
  })

  it('réclame un mode de livraison quand aucun n’est choisi', () => {
    expect(validateShippingStep(complet, 'ci', null).shipping).toBeTruthy()
  })

  it('n’exige aucune adresse pour un retrait en boutique', () => {
    const sansAdresse = { ...complet, shippingAddress: EMPTY_CHECKOUT.shippingAddress }
    expect(validateShippingStep(sansAdresse, 'ci', 'retrait', true)).toEqual({})
    // Sans retrait, la même commande est incomplète.
    expect(Object.keys(validateShippingStep(sansAdresse, 'ci', 'retrait', false))).toContain('address')
  })
})

describe('validatePaymentStep', () => {
  it('exige un moyen de paiement et l’acceptation des conditions', () => {
    const errors = validatePaymentStep(complet)
    expect(Object.keys(errors).sort()).toEqual(['payment', 'terms'])
  })

  it('ne reproche plus rien une fois les deux donnés', () => {
    expect(validatePaymentStep({ ...complet, payment: 'wave', terms: true })).toEqual({})
  })

  it('refuse une sélection de paiement indisponible pour le pays', () => {
    const errors = validatePaymentStep({ ...complet, payment: 'carte', terms: true }, false, false)
    expect(errors.payment).toContain('que pour la Côte d’Ivoire')
  })
})

describe('paymentMethodsFor', () => {
  it('retire le paiement à la livraison quand la commande est à retirer', () => {
    const ids = paymentMethodsFor('ci', 'retrait').map((m) => m.id)
    expect(ids).not.toContain('especes')
    expect(paymentMethodsFor('ci', 'standard-abidjan').map((m) => m.id)).toContain('especes')
  })

})

describe('orderNumber', () => {
  it('porte la date du jour et quatre caractères', () => {
    const number = orderNumber(new Date('2026-03-07T10:00:00'), () => 0)
    expect(number).toBe('RO-20260307-AAAA')
  })

  it('évite les caractères qui se confondent à l’oral', () => {
    // 50 tirages couvrent largement l’alphabet employé.
    const suffixes = Array.from({ length: 50 }, () => orderNumber().split('-')[2]).join('')
    expect(suffixes).not.toMatch(/[IO01]/)
  })
})

describe('computeTotals avec frais de paiement', () => {
  it('ajoute les frais au total sans toucher au sous-total', () => {
    const sans = computeTotals({ subtotal: 30000 })
    const avec = computeTotals({ subtotal: 30000, fee: 1000 })
    expect(avec.total).toBe(sans.total + 1000)
    expect(avec.subtotal).toBe(30000)
    expect(avec.fee).toBe(1000)
  })

  it('n’inclut pas les frais dans le seuil de livraison offerte', () => {
    // 24 000 + 1 000 de frais dépasse 25 000, mais ne doit pas offrir le port.
    const totals = computeTotals({
      subtotal: 24000,
      fee: 1000,
      method: { id: 'x', label: 'x', detail: '', price: 2000, delay: [2, 3] },
    })
    expect(totals.shipping).toBe(2000)
    expect(totals.remainingForFreeShipping).toBe(1000)
  })

  it('compte les points de fidélité sur le montant réellement payé, frais compris', () => {
    const promo = PROMO_CODES.find((p) => p.code === 'BIENVENUE10') ?? null
    const totals = computeTotals({ subtotal: 20000, promo, fee: 1000 })
    expect(totals.total).toBe(19000)
    expect(totals.points).toBe(190)
  })
})

describe('completerContact', () => {
  const compte = {
    firstName: 'Awa',
    lastName: 'Koné',
    email: 'awa@exemple.ci',
    phone: '0700000000',
  }
  const vide = { firstName: '', lastName: '', email: '', phone: '' }

  it('remplit les champs vides avec ce que le compte sait', () => {
    expect(completerContact(vide, compte)).toEqual(compte)
  })

  it('ne touche pas à ce que la cliente a saisi', () => {
    // Le cas qui compte : on se fait livrer au nom de quelqu'un d'autre.
    const saisi = { firstName: 'Mariam', lastName: 'Traoré', email: '', phone: '0501020304' }
    expect(completerContact(saisi, compte)).toEqual({
      firstName: 'Mariam',
      lastName: 'Traoré',
      email: 'awa@exemple.ci',
      phone: '0501020304',
    })
  })

  it('rend le même objet quand il n’y a rien à compléter', () => {
    const deja = { ...compte }
    expect(completerContact(deja, compte)).toBe(deja)
  })

  it('rend le même objet quand aucun compte n’est connu', () => {
    expect(completerContact(vide, null)).toBe(vide)
  })
})
