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
  turnstileToken: string
}

/** Longueur minimale du mot de passe, la même que celle appliquée par le serveur. */
export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 200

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
      turnstileToken: input.turnstileToken,
    }),
  })
  writeToken(body.token)
  return body.customer
}

export async function signin(email: string, password: string, turnstileToken: string): Promise<Account> {
  const body = await apiRequest<{ token: string; customer: Account }>('/v1/customers/sessions', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), password, turnstileToken }),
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

/**
 * Demande un lien de réinitialisation.
 *
 * La réponse est volontairement la même que l'adresse soit connue ou non
 * (202 et une phrase neutre) : dire « ce compte n'existe pas » offrirait à
 * n'importe qui la liste des clientes inscrites. L'appelant n'a donc rien à
 * distinguer, et affiche la confirmation dans tous les cas.
 */
export async function requestPasswordReset(email: string, turnstileToken: string): Promise<string> {
  const body = await apiRequest<{ message?: string }>('/v1/customers/mot-de-passe', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), turnstileToken }),
  })
  return (
    body.message ??
    'Si un compte existe pour cette adresse, un lien de réinitialisation lui sera envoyé.'
  )
}

/**
 * Pose le nouveau mot de passe à partir du jeton reçu par courrier.
 *
 * Le serveur ferme au passage toutes les sessions ouvertes du compte : c'est
 * tout l'intérêt du geste pour qui se croit compromis. Il rend leur nombre,
 * que la page annonce plutôt que de le taire.
 */
export async function applyPasswordReset(
  token: string,
  password: string,
  turnstileToken: string,
): Promise<{ message: string; sessionsClosed: number }> {
  const body = await apiRequest<{ message?: string; sessionsClosed?: number }>(
    '/v1/customers/mot-de-passe/nouveau',
    {
      method: 'POST',
      body: JSON.stringify({ token: token.trim(), password, turnstileToken }),
    },
  )
  return {
    message: body.message ?? 'Votre mot de passe a été modifié. Vous pouvez vous connecter.',
    sessionsClosed: body.sessionsClosed ?? 0,
  }
}

/**
 * Traduit les refus propres à la réinitialisation.
 *
 * Ils sont distincts de ceux de la connexion: un lien périmé, un lien déjà
 * consommé et un lien inconnu n'appellent pas la même suite, et « API error
 * (410) » n'apprend rien à une cliente.
 */
export function messageReset(cause: unknown): string {
  const brut = cause instanceof Error ? cause.message : String(cause)
  const table: Record<string, string> = {
    'a reset token is required':
      'Ce lien est incomplet. Ouvrez-le directement depuis l’e-mail reçu, ou demandez-en un nouveau.',
    'the password is too short': `Le mot de passe doit faire au moins ${PASSWORD_MIN} caractères.`,
    'the password must be between 10 and 200 characters':
      `Le mot de passe doit faire entre ${PASSWORD_MIN} et ${PASSWORD_MAX} caractères.`,
    'this reset link is not valid':
      'Ce lien n’est pas valide. Il a pu être tronqué par votre messagerie : demandez-en un nouveau.',
    'this reset link has already been used':
      'Ce lien a déjà servi. Si vous avez bien changé votre mot de passe, connectez-vous ; sinon, demandez-en un nouveau.',
    'this reset link has expired':
      'Ce lien a expiré — il reste valable une heure. Demandez-en un nouveau.',
    'this account is suspended': 'Ce compte est suspendu. Écrivez-nous pour le rouvrir.',
  }
  if (table[brut]) return table[brut]
  return messageLisible(cause)
}
