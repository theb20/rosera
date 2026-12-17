/**
 * Compte client : inscription, connexion, session.
 *
 * La session vit côté serveur (`customer_sessions`) ; le navigateur ne garde
 * que le jeton qui la désigne. Se déconnecter ferme la session sur le serveur,
 * et pas seulement dans cet onglet.
 *
 * À ne pas confondre avec `profile.ts`, qui reste un pense-bête local : le
 * compte dit qui est la cliente, le profil ce qu'elle a saisi.
 */
import { apiRequest } from './api'

const TOKEN_KEY = 'rosera-compte'

export interface Account {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  createdAt: string
}

export interface SignupInput {
  email: string
  password: string
  firstName: string
  lastName?: string
  phone?: string
}

/** Longueur minimale du mot de passe, la même que celle appliquée par le serveur. */
export const PASSWORD_MIN = 10

export function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    /* stockage refusé : la session ne durera que le temps de la page */
  }
}

function forgetToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* rien à nettoyer */
  }
}

function authHeaders(): HeadersInit {
  const token = readToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Rend la cliente connectée, ou `null`. Un jeton périmé ou inconnu est effacé
 * au passage : le garder ne ferait que répéter le même refus à chaque page.
 */
export async function fetchAccount(): Promise<Account | null> {
  if (!readToken()) return null
  try {
    const body = await apiRequest<{ customer: Account }>('/v1/customers/sessions/current', {
      headers: authHeaders(),
    })
    return body.customer
  } catch (cause) {
    const status = cause && typeof cause === 'object' && 'status' in cause ? cause.status : undefined
    if (status === 401) forgetToken()
    throw cause
  }
}

export async function signup(input: SignupInput): Promise<Account> {
  const body = await apiRequest<{ token: string; customer: Account }>('/v1/customers/accounts', {
    method: 'POST',
    body: JSON.stringify({
      email: input.email.trim(),
      password: input.password,
      firstName: input.firstName.trim(),
      lastName: (input.lastName ?? '').trim(),
      phone: (input.phone ?? '').trim(),
    }),
  })
  writeToken(body.token)
  return body.customer
}

export async function signin(email: string, password: string): Promise<Account> {
  const body = await apiRequest<{ token: string; customer: Account }>('/v1/customers/sessions', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), password }),
  })
  writeToken(body.token)
  return body.customer
}

export async function signout(): Promise<void> {
  try {
    await apiRequest<void>('/v1/customers/sessions/current', {
      method: 'DELETE',
      headers: authHeaders(),
    })
  } finally {
    // Le jeton part du navigateur même si le serveur n'a pas répondu : une
    // déconnexion qui échoue à moitié laisserait la cliente connectée à son insu.
    forgetToken()
  }
}

/**
 * Traduit les refus du serveur. Ils arrivent en anglais technique, et une
 * cliente n'a pas à lire « incorrect email address or password ».
 */
export function messageLisible(cause: unknown): string {
  const brut = cause instanceof Error ? cause.message : String(cause)
  const table: Record<string, string> = {
    'a valid email address is required': 'Cette adresse e-mail n’est pas valide.',
    'password too short': `Le mot de passe doit faire au moins ${PASSWORD_MIN} caractères.`,
    'a first name is required': 'Indiquez votre prénom.',
    'an account already exists for this email address':
      'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.',
    'incorrect email address or password': 'Adresse e-mail ou mot de passe incorrect.',
    'too many failed sign-in attempts':
      'Trop de tentatives. Patientez un quart d’heure avant de réessayer.',
    'sign-in required': 'Votre session a expiré. Reconnectez-vous.',
    'invalid request': 'La demande n’a pas pu être lue. Vérifiez les champs saisis.',
  }
  if (table[brut]) return table[brut]
  if (brut.startsWith('API error (5')) {
    return 'Le service de comptes est momentanément indisponible. Réessayez dans un instant.'
  }
  if (brut.includes('Failed to fetch') || brut.includes('NetworkError')) {
    return 'Connexion au service impossible. Vérifiez votre réseau.'
  }
  return brut
}
