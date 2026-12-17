/**
 * Accès au SDK Firebase.
 *
 * L'initialisation est paresseuse et le SDK chargé à la demande: ni la mesure
 * d'audience ni la connexion Google ne concernent la visiteuse qui arrive sur
 * une fiche produit, et le paquet Firebase pèse lourd. Rien ne part donc dans
 * le chargement initial.
 *
 * Aucune valeur n'est écrite en dur: un projet de préproduction se branche en
 * changeant `.env`, sans toucher aux sources. Ces valeurs ne sont pas des
 * secrets — elles sont lisibles dans le paquet livré — ce qui protège les
 * données, c'est la vérification du jeton côté serveur.
 */
import type { FirebaseApp } from 'firebase/app'

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID as string | undefined,
}

/**
 * Vrai quand les valeurs indispensables sont présentes.
 *
 * Sans elles, le SDK lève à l'initialisation. Mieux vaut le savoir avant et
 * laisser la boutique fonctionner sans Firebase que casser une page entière
 * parce qu'un `.env` manque.
 */
export function firebaseConfigured(): boolean {
  return Boolean(config.apiKey && config.projectId && config.appId)
}

export function firebaseProjectId(): string {
  return config.projectId ?? ''
}

let app: Promise<FirebaseApp> | null = null

/** L'application Firebase, initialisée une seule fois. */
export function firebaseApp(): Promise<FirebaseApp> {
  if (!firebaseConfigured()) {
    return Promise.reject(new Error('Firebase n’est pas configuré.'))
  }
  if (!app) {
    app = import('firebase/app').then(({ getApps, getApp, initializeApp }) =>
      // getApps() évite la double initialisation que provoquerait le
      // rechargement à chaud de Vite en développement.
      getApps().length > 0 ? getApp() : initializeApp(config as Record<string, string>),
    )
  }
  return app
}
