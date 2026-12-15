/**
 * Fiche de profil locale.
 *
 * Elle n’est pas un compte : rien n’est envoyé nulle part, rien n’est vérifié.
 * C’est un pense-bête rangé dans le navigateur, qui permet à la page compte
 * d’afficher autre chose que des champs vides tant que le service de comptes
 * n’est pas branché. La page le dit à l’utilisateur, sans détour.
 */
const KEY = 'rosera-profil'

export interface ProfileData {
  firstName: string
  lastName: string
  email: string
  phone: string
  /** Adresse de livraison, en texte libre : les formats varient trop d’un pays à l’autre. */
  address: string
  city: string
  /** Repère de quartier, courant en Afrique de l’Ouest où la rue ne suffit pas. */
  landmark: string
  newsletter: boolean
  sms: boolean
  /** Adhésion au programme de fidélité. */
  member: boolean
  /** Date d’adhésion, au format ISO. Vide tant qu’on n’a pas adhéré. */
  memberSince: string
  /** Date de naissance, au format jj/mm ou aaaa-mm-jj. Sert au cadeau d’anniversaire. */
  birthday: string
}

export const EMPTY_PROFILE: ProfileData = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  landmark: '',
  newsletter: false,
  sms: false,
  member: false,
  memberSince: '',
  birthday: '',
}

export function readProfile(): ProfileData {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (!raw || typeof raw !== 'object') return EMPTY_PROFILE
    const saved = raw as Partial<Record<keyof ProfileData, unknown>>
    // Relecture champ par champ : un stockage modifié à la main ne doit pas
    // glisser un nombre ou un objet dans un `value` d’input.
    return {
      ...EMPTY_PROFILE,
      firstName: str(saved.firstName),
      lastName: str(saved.lastName),
      email: str(saved.email),
      phone: str(saved.phone),
      address: str(saved.address),
      city: str(saved.city),
      landmark: str(saved.landmark),
      newsletter: saved.newsletter === true,
      sms: saved.sms === true,
      member: saved.member === true,
      memberSince: str(saved.memberSince),
      birthday: str(saved.birthday),
    }
  } catch {
    return EMPTY_PROFILE
  }
}

export function writeProfile(data: ProfileData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
  } catch {
    /* stockage indisponible : la saisie reste valable le temps de la visite */
  }
}

export function clearProfile(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* rien à nettoyer */
  }
}

/** Vrai dès qu’une adresse de livraison exploitable a été saisie. */
export function hasAddress(data: ProfileData): boolean {
  return data.address.trim() !== '' && data.city.trim() !== ''
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
