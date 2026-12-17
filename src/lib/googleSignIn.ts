/**
 * Connexion par Google.
 *
 * Firebase ne fait qu'une chose ici: établir que la personne est bien
 * titulaire de son compte Google, et remettre un jeton qui le prouve. Ce jeton
 * est aussitôt échangé contre une session ROSERA — la même que celle ouverte
 * par mot de passe, rangée au même endroit, fermée de la même façon.
 *
 * C'est le serveur qui vérifie le jeton. Rien de ce que le navigateur affirme
 * n'est cru sur parole: un jeton se fabrique.
 */
import { apiRequest } from './api'
import { firebaseApp, firebaseConfigured } from './firebase'
import type { Account } from './account'

const TOKEN_KEY = 'rosera-compte'

export { firebaseConfigured as googleSignInAvailable }

/**
 * Ouvre la fenêtre Google, puis échange le jeton obtenu contre une session.
 * Rend le compte, ou lève une erreur déjà lisible.
 */
export async function signinWithGoogle(): Promise<Account> {
  const [app, auth] = await Promise.all([firebaseApp(), import('firebase/auth')])
  const instance = auth.getAuth(app)
  // La langue de la fenêtre Google suit celle du navigateur plutôt que
  // l'anglais par défaut.
  instance.useDeviceLanguage()

  const provider = new auth.GoogleAuthProvider()
  // `select_account` force le choix du compte: sans cela, une personne qui
  // partage un ordinateur se reconnecte sous le compte de la précédente sans
  // s'en apercevoir.
  provider.setCustomParameters({ prompt: 'select_account' })

  const credential = await auth.signInWithPopup(instance, provider)
  const idToken = await credential.user.getIdToken()

  try {
    const body = await apiRequest<{ token: string; customer: Account }>(
      '/v1/customers/sessions/google',
      { method: 'POST', body: JSON.stringify({ idToken }) },
    )
    try {
      localStorage.setItem(TOKEN_KEY, body.token)
    } catch {
      /* stockage refusé : la session ne durera que le temps de la page */
    }
    return body.customer
  } finally {
    // La session Firebase a fait son office. La garder ouverte entretiendrait
    // une seconde identité, que la déconnexion de la boutique ne fermerait
    // pas — on serait « déconnectée » et toujours reconnue par Google.
    await auth.signOut(instance).catch(() => {
      /* sans conséquence : seule la session ROSERA fait foi */
    })
  }
}

/** Traduit les refus propres à la fenêtre Google. */
export function messageGoogle(cause: unknown): string {
  const code =
    cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : ''
  const table: Record<string, string> = {
    'auth/popup-closed-by-user': 'La fenêtre Google a été fermée avant la fin.',
    'auth/cancelled-popup-request': 'La fenêtre Google a été fermée avant la fin.',
    'auth/popup-blocked':
      'Votre navigateur a bloqué la fenêtre Google. Autorisez-la puis réessayez.',
    'auth/account-exists-with-different-credential':
      'Cette adresse est déjà utilisée avec un mot de passe. Connectez-vous ainsi.',
    'auth/network-request-failed': 'Connexion à Google impossible. Vérifiez votre réseau.',
    'auth/unauthorized-domain':
      'Ce domaine n’est pas autorisé dans la console Firebase pour la connexion Google.',
    'auth/operation-not-allowed':
      'La connexion Google n’est pas activée dans la console Firebase.',
  }
  if (table[code]) return table[code]

  const brut = cause instanceof Error ? cause.message : String(cause)
  if (brut === 'this Google sign-in could not be verified') {
    return 'Cette connexion Google n’a pas pu être vérifiée. Réessayez.'
  }
  if (brut === 'this Google account has no verified email address') {
    return 'Ce compte Google n’a pas d’adresse e-mail vérifiée. Utilisez un mot de passe.'
  }
  if (brut === 'Firebase n’est pas configuré.') {
    return 'La connexion Google n’est pas configurée sur ce site.'
  }
  return brut
}
