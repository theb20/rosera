import type { CountryCode } from '../data/cartConfig'
import { readProfile } from './profile'

/**
 * Informations de commande saisies pendant le tunnel.
 *
 * Elles vivent dans le navigateur, le temps de la commande : le parcours
 * compte trois pages et un rafraîchissement ne doit pas effacer une adresse
 * déjà tapée. Rien n’est envoyé nulle part — aucun service de commande n’est
 * branché.
 *
 * ⚠️ Ne jamais ajouter ici de donnée bancaire. Le numéro de carte se saisit
 * chez le prestataire de paiement, jamais dans notre page ni dans notre
 * stockage.
 */
const KEY = 'rosera-commande'

export interface CheckoutContact {
  firstName: string
  lastName: string
  email: string
  phone: string
}

export interface CheckoutAddress {
  address: string
  city: string
  /** Repère de quartier : en Côte d’Ivoire, la rue seule ne suffit pas à livrer. */
  landmark: string
  /** Consigne au livreur, facultative. */
  notes: string
}

export interface CheckoutData {
  contact: CheckoutContact
  shippingAddress: CheckoutAddress
  /** Facturation à la même adresse, cas très majoritaire. */
  billingSame: boolean
  billingAddress: CheckoutAddress
  payment: string | null
  /** Conditions générales acceptées à l’étape du paiement. */
  terms: boolean
  /** Mémoriser ces informations pour les prochaines commandes. */
  save: boolean
}

export const EMPTY_ADDRESS: CheckoutAddress = { address: '', city: '', landmark: '', notes: '' }

export const EMPTY_CHECKOUT: CheckoutData = {
  contact: { firstName: '', lastName: '', email: '', phone: '' },
  shippingAddress: EMPTY_ADDRESS,
  billingSame: true,
  billingAddress: EMPTY_ADDRESS,
  payment: null,
  terms: false,
  save: true,
}

/**
 * État de départ du tunnel : ce que la fiche de profil sait déjà.
 *
 * Retaper son adresse à chaque commande est la première raison d’abandonner
 * un panier. Ce qui a été enregistré sur la page compte remplit donc les
 * champs, sans rien masquer — tout reste modifiable.
 */
export function initialCheckout(): CheckoutData {
  const saved = readCheckout()
  if (saved) return saved
  const profile = readProfile()
  return {
    ...EMPTY_CHECKOUT,
    contact: {
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      phone: profile.phone,
    },
    shippingAddress: {
      address: profile.address,
      city: profile.city,
      landmark: profile.landmark,
      notes: '',
    },
  }
}

export function readCheckout(): CheckoutData | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!raw || typeof raw !== 'object') return null
    const saved = raw as Partial<CheckoutData>
    return {
      contact: {
        firstName: str(saved.contact?.firstName),
        lastName: str(saved.contact?.lastName),
        email: str(saved.contact?.email),
        phone: str(saved.contact?.phone),
      },
      shippingAddress: address(saved.shippingAddress),
      billingSame: saved.billingSame !== false,
      billingAddress: address(saved.billingAddress),
      payment: typeof saved.payment === 'string' ? saved.payment : null,
      // Jamais relu du stockage : une acceptation se donne à chaque commande,
      // devant le texte, pas par héritage d’une visite précédente.
      terms: false,
      save: saved.save !== false,
    }
  } catch {
    return null
  }
}

export function writeCheckout(data: CheckoutData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...data, terms: false }))
  } catch {
    /* stockage indisponible : la saisie reste valable le temps de la visite */
  }
}

export function clearCheckout(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* rien à nettoyer */
  }
}

/* ------------------------------------------------------------- validation */

/** Champs en défaut, nommés par leur clé, avec le message à afficher dessous. */
export type FieldErrors = Record<string, string>

/**
 * Contrôle d’un e-mail : présence d’un nom, d’un @, d’un domaine pointé.
 *
 * Volontairement souple. Une expression régulière sévère refuse des adresses
 * valides (apostrophes, nouveaux domaines) et ne prouve rien de plus : seule
 * la réception d’un message confirme qu’une adresse existe.
 */
export function isEmail(value: string): boolean {
  const v = value.trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)
}

/**
 * Contrôle d’un numéro de téléphone.
 *
 * Les chiffres seuls sont comptés : espaces, points et indicatif écrit
 * `+225` ou `00225` passent tous. Dix chiffres en Côte d’Ivoire depuis 2021 —
 * on accepte de 8 à 15 chiffres, la
 * fourchette des numéros internationaux.
 */
export function isPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15
}

export function validateContact(contact: CheckoutContact): FieldErrors {
  const errors: FieldErrors = {}
  if (!contact.firstName.trim()) errors.firstName = 'Indiquez votre prénom.'
  if (!contact.lastName.trim()) errors.lastName = 'Indiquez votre nom.'
  if (!contact.email.trim()) errors.email = 'Indiquez votre e-mail, pour recevoir la confirmation.'
  else if (!isEmail(contact.email)) errors.email = 'Cette adresse e-mail semble incomplète.'
  if (!contact.phone.trim()) errors.phone = 'Indiquez un numéro : le livreur vous appellera.'
  else if (!isPhone(contact.phone)) errors.phone = 'Ce numéro semble incomplet.'
  return errors
}

/**
 * Contrôle d’une adresse.
 *
 * Le repère est indispensable en Côte d’Ivoire, où un livreur ne trouve pas
 * sans indication de quartier.
 */
export function validateAddress(addr: CheckoutAddress, _country: CountryCode): FieldErrors {
  const errors: FieldErrors = {}
  if (!addr.address.trim()) errors.address = 'Indiquez votre adresse.'
  if (!addr.city.trim()) errors.city = 'Indiquez votre ville ou commune.'
  if (!addr.landmark.trim()) errors.landmark = 'Un repère aide le livreur à vous trouver.'
  return errors
}

/** Tout ce qui manque à l’étape « Livraison », prêt à afficher. */
export function validateShippingStep(
  data: CheckoutData,
  country: CountryCode,
  shippingMethod: string | null,
  pickup = false,
): FieldErrors {
  const errors: FieldErrors = { ...validateContact(data.contact) }
  // Un retrait en boutique n’a pas d’adresse de livraison à vérifier.
  if (!pickup) {
    for (const [field, message] of Object.entries(validateAddress(data.shippingAddress, country))) {
      errors[field] = message
    }
  }
  if (!shippingMethod) errors.shipping = 'Choisissez un mode de livraison.'
  return errors
}

export function validatePaymentStep(
  data: CheckoutData,
  paymentAvailable = true,
  paymentSelectionValid = Boolean(data.payment),
): FieldErrors {
  const errors: FieldErrors = {}
  if (!paymentAvailable) {
    errors.payment = 'Les moyens de paiement ne sont actuellement disponibles que pour la Côte d’Ivoire.'
  } else if (!paymentSelectionValid) {
    errors.payment = 'Choisissez un moyen de paiement disponible.'
  }
  if (!data.terms) errors.terms = 'Acceptez les conditions générales de vente pour commander.'
  return errors
}

export function hasErrors(errors: FieldErrors): boolean {
  return Object.keys(errors).length > 0
}

/* ------------------------------------------------------------- utilitaires */

/** « Awa Koné » — ce qu’on affiche en tête d’une adresse. */
export function fullName(contact: CheckoutContact): string {
  return [contact.firstName.trim(), contact.lastName.trim()].filter(Boolean).join(' ')
}

/** L’adresse de facturation effective, selon la case « même adresse ». */
export function billingOf(data: CheckoutData): CheckoutAddress {
  return data.billingSame ? data.shippingAddress : data.billingAddress
}

function address(value: Partial<CheckoutAddress> | undefined): CheckoutAddress {
  return {
    address: str(value?.address),
    city: str(value?.city),
    landmark: str(value?.landmark),
    notes: str(value?.notes),
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Complète les coordonnées avec ce que le compte connu de la boutique sait
 * déjà, sans jamais écraser ce qui a été saisi.
 *
 * Seuls les champs vides sont remplis : une cliente peut se faire livrer au
 * nom d'une autre personne, ou donner le numéro de celle qui recevra le
 * colis. Revenir sur sa saisie parce que le serveur a fini par répondre
 * serait la contredire à retardement.
 *
 * Rend l'objet reçu tel quel quand rien ne change, pour que l'appelant
 * puisse s'en servir comme test d'égalité et éviter un rendu inutile.
 */
export function completerContact(
  contact: CheckoutContact,
  compte: { firstName: string; lastName: string; email: string; phone: string } | null,
): CheckoutContact {
  if (!compte) return contact
  const complete: CheckoutContact = {
    firstName: contact.firstName || compte.firstName,
    lastName: contact.lastName || compte.lastName,
    email: contact.email || compte.email,
    phone: contact.phone || compte.phone,
  }
  const inchange =
    complete.firstName === contact.firstName &&
    complete.lastName === contact.lastName &&
    complete.email === contact.email &&
    complete.phone === contact.phone
  return inchange ? contact : complete
}
