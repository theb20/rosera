/**
 * Connexion sociale via Firebase.
 *
 * Firebase établit l’identité auprès de Google ou Facebook puis remet un
 * jeton vérifié côté serveur avant d’ouvrir une session ROSERA.
 */
import { apiRequest } from './api'
import { firebaseApp, firebaseConfigured } from './firebase'
import type { Account } from './account'

const TOKEN_KEY = 'rosera-compte'

export { firebaseConfigured as googleSignInAvailable }

async function exchangeToken(
  provider: 'google' | 'facebook',
  idToken: string,
  turnstileToken: string,
): Promise<Account> {
  const body = await apiRequest<{ token: string; customer: Account }>(
    `/v1/customers/sessions/${provider}`,
    { method: 'POST', body: JSON.stringify({ idToken, turnstileToken }) },
  )
  try {
    localStorage.setItem(TOKEN_KEY, body.token)
  } catch {
    /* stockage refusé : la session ne durera que le temps de la page */
  }
  return body.customer
}

export async function signinWithGoogle(turnstileToken: string): Promise<Account> {
  const [app, auth] = await Promise.all([firebaseApp(), import('firebase/auth')])
  const instance = auth.getAuth(app)
  instance.useDeviceLanguage()

  const provider = new auth.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const credential = await auth.signInWithPopup(instance, provider)
  const idToken = await credential.user.getIdToken()

  try {
    return await exchangeToken('google', idToken, turnstileToken)
  } finally {
    await auth.signOut(instance).catch(() => {})
  }
}

export async function signinWithFacebook(turnstileToken: string): Promise<Account> {
  const [app, auth] = await Promise.all([firebaseApp(), import('firebase/auth')])
  const instance = auth.getAuth(app)
  instance.useDeviceLanguage()

  const provider = new auth.FacebookAuthProvider()
  provider.addScope('email')
  provider.setCustomParameters({ auth_type: 'rerequest' })
  const credential = await auth.signInWithPopup(instance, provider)
  const idToken = await credential.user.getIdToken()

  try {
    return await exchangeToken('facebook', idToken, turnstileToken)
  } finally {
    await auth.signOut(instance).catch(() => {})
  }
}

export function messageGoogle(cause: unknown): string {
  const code =
    cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : ''
  const table: Record<string, string> = {
    'auth/popup-closed-by-user': 'La fenêtre Google a été fermée avant la fin.',
    'auth/cancelled-popup-request': 'La fenêtre Google a été fermée avant la fin.',
    'auth/popup-blocked': 'Votre navigateur a bloqué la fenêtre Google. Autorisez-la puis réessayez.',
    'auth/account-exists-with-different-credential':
      'Cette adresse est déjà utilisée avec un autre moyen de connexion.',
    'auth/network-request-failed': 'Connexion à Google impossible. Vérifiez votre réseau.',
    'auth/unauthorized-domain':
      'Ce domaine n’est pas autorisé dans la console Firebase pour la connexion Google.',
    'auth/operation-not-allowed': 'La connexion Google n’est pas activée dans la console Firebase.',
  }
  if (table[code]) return table[code]

  const brut = cause instanceof Error ? cause.message : String(cause)
  if (brut === 'this Google sign-in could not be verified') {
    return 'Cette connexion Google n’a pas pu être vérifiée. Réessayez.'
  }
  if (brut === 'this Google account has no verified email address') {
    return 'Ce compte Google n’a pas d’adresse e-mail vérifiée.'
  }
  if (brut === 'Firebase n’est pas configuré.') {
    return 'La connexion Google n’est pas configurée sur ce site.'
  }
  return brut
}

export function messageFacebook(cause: unknown): string {
  const code =
    cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : ''
  const table: Record<string, string> = {
    'auth/popup-closed-by-user': 'La fenêtre Facebook a été fermée avant la fin.',
    'auth/cancelled-popup-request': 'La fenêtre Facebook a été fermée avant la fin.',
    'auth/popup-blocked': 'Votre navigateur a bloqué la fenêtre Facebook. Autorisez-la puis réessayez.',
    'auth/account-exists-with-different-credential':
      'Cette adresse est déjà utilisée avec un autre moyen de connexion.',
    'auth/network-request-failed': 'Connexion à Facebook impossible. Vérifiez votre réseau.',
    'auth/unauthorized-domain':
      'Ce domaine n’est pas autorisé dans la console Firebase pour la connexion Facebook.',
    'auth/operation-not-allowed': 'La connexion Facebook n’est pas activée dans la console Firebase.',
  }
  if (table[code]) return table[code]

  const brut = cause instanceof Error ? cause.message : String(cause)
  if (brut === 'this Facebook sign-in could not be verified') {
    return 'Cette connexion Facebook n’a pas pu être vérifiée. Réessayez.'
  }
  if (brut === 'this Facebook account has no verified email address') {
    return 'Facebook n’a pas confirmé votre adresse e-mail. Vous pouvez continuer si vous autorisez le partage de l’adresse dans Facebook.'
  }
  if (brut === 'this Facebook account did not share an email address') {
    return 'Autorisez Facebook à partager votre adresse e-mail, puis réessayez.'
  }
  if (brut === 'this email is already in Rosera records but Facebook has not verified it') {
    return 'Cette adresse figure déjà dans les dossiers Rosera (par exemple une commande invitée), mais Facebook ne la confirme pas. Pour protéger ces données, elle ne peut pas être rattachée automatiquement.'
  }
  if (brut === 'Firebase n’est pas configuré.') {
    return 'La connexion Facebook n’est pas configurée sur ce site.'
  }
  return brut
}
