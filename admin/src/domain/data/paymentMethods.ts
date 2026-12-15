import type { CountryCode } from './cartConfig'

/**
 * Moyens de paiement proposés.
 *
 * ⚠️ AUCUNE PASSERELLE N’EST BRANCHÉE. Les parcours décrits ici — redirection
 * vers Orange Money, Wave, MTN MoMo, ou formulaire bancaire hébergé — sont
 * ceux qui existeront une fois le prestataire choisi. La page de paiement le
 * dit à la cliente plutôt que de simuler un encaissement.
 *
 * Aucun numéro de carte n’est demandé nulle part dans l’application, et ne
 * doit jamais l’être : un champ de carte qui n’aboutit pas à un prestataire
 * certifié est au mieux inutile, au pire un piège.
 */
export type PaymentKind = 'wallet' | 'card' | 'cash'

export interface PaymentMethod {
  id: string
  label: string
  /** Ce qui se passe après la validation, dit simplement. */
  detail: string
  kind: PaymentKind
  /** Frais ajoutés par ce moyen de paiement. 0 : aucun. */
  fee: number
  /** Modes de livraison incompatibles — le paiement à la livraison n’a pas de sens en retrait. */
  excludesShipping?: string[]
}

export const PAYMENT_METHODS: Record<CountryCode, PaymentMethod[]> = {
  ci: [
    {
      id: 'orange-money',
      label: 'Orange Money',
      detail: 'Vous recevrez une demande de paiement sur votre téléphone.',
      kind: 'wallet',
      fee: 0,
    },
    {
      id: 'wave',
      label: 'Wave',
      detail: 'Vous serez redirigée vers Wave pour confirmer le montant.',
      kind: 'wallet',
      fee: 0,
    },
    {
      id: 'mtn-momo',
      label: 'MTN Mobile Money',
      detail: 'Vous recevrez une demande de paiement sur votre téléphone.',
      kind: 'wallet',
      fee: 0,
    },
    {
      id: 'carte',
      label: 'Carte bancaire',
      detail: 'Visa, Mastercard ou American Express, sur la page sécurisée de notre banque.',
      kind: 'card',
      fee: 0,
    },
    {
      id: 'especes',
      label: 'Paiement à la livraison',
      detail: 'En espèces, au livreur. Prévoyez l’appoint.',
      kind: 'cash',
      fee: 1000,
      excludesShipping: ['retrait'],
    },
  ],
  fr: [
    {
      id: 'carte',
      label: 'Carte bancaire',
      detail: 'Visa, Mastercard ou American Express, sur la page sécurisée de notre banque.',
      kind: 'card',
      fee: 0,
    },
    {
      id: 'paypal',
      label: 'PayPal',
      detail: 'Vous serez redirigée vers PayPal pour vous identifier.',
      kind: 'wallet',
      fee: 0,
    },
  ],
}

export function paymentMethodsFor(country: CountryCode, shippingId: string | null): PaymentMethod[] {
  return PAYMENT_METHODS[country].filter((m) => !shippingId || !m.excludesShipping?.includes(shippingId))
}

export function findPaymentMethod(country: CountryCode, id: string | null): PaymentMethod | null {
  if (!id) return null
  return PAYMENT_METHODS[country].find((m) => m.id === id) ?? null
}
