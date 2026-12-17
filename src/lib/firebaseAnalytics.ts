/**
 * Google Analytics, sous condition de consentement.
 *
 * Le code d'exemple fourni par Firebase appelle `getAnalytics()` au chargement
 * du module. Fait ici, cela déposerait un identifiant de mesure dans le
 * navigateur **avant** que la visiteuse ait répondu à la bannière — exactement
 * ce que `lib/consent.ts` refuse, et ce que le RGPD interdit pour les ventes
 * en France. L'initialisation est donc repoussée jusqu'à un « oui » explicite.
 *
 * Conséquence assumée: un refus signifie zéro mesure, pas une mesure anonyme.
 */
import { CONSENT_EVENT, allows, type Consent } from './consent'
import { firebaseApp, firebaseConfigured } from './firebase'

type AnalyticsInstance = import('firebase/analytics').Analytics

let instance: Promise<AnalyticsInstance | null> | null = null

async function load(): Promise<AnalyticsInstance | null> {
  const [app, module] = await Promise.all([firebaseApp(), import('firebase/analytics')])
  // isSupported() écarte les environnements sans IndexedDB ni cookies, où le
  // SDK lèverait: navigation privée stricte, webviews, certains navigateurs.
  if (!(await module.isSupported())) return null
  // Le « mode consentement » de Google, posé avant le premier envoi. La maison
  // n'a aucune régie publicitaire : les trois catégories de publicité sont
  // refusées une fois pour toutes, et ne dépendent d'aucun réglage.
  module.setConsent({
    analytics_storage: 'granted',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  })
  return module.getAnalytics(app)
}

/**
 * L'instance de mesure, ou `null` si la mesure ne doit pas avoir lieu.
 * Le contrôle du consentement est refait à chaque appel: un retrait en cours
 * de visite doit arrêter les envois sans attendre un rechargement.
 */
export async function analytics(): Promise<AnalyticsInstance | null> {
  if (!allows('audience') || !firebaseConfigured()) return null
  if (!instance) {
    instance = load().catch(() => null)
  }
  return instance
}

/**
 * Coupe la collecte quand la visiteuse revient sur son choix.
 *
 * Le SDK, une fois démarré, ne se démonte pas: on lui demande donc de se
 * taire. L'instance est oubliée pour qu'un consentement ultérieur reparte
 * proprement.
 *
 * Limite mesurée, qu'il vaut mieux connaître: un événement déjà dans la file
 * de gtag au moment du retrait peut encore partir, environ deux cents
 * millisecondes plus tard. Aucune collecte ne reprend ensuite — vérifié en
 * naviguant après le retrait — mais ce dernier envoi n'est pas rattrapable
 * depuis le SDK. Il porte sur une mesure recueillie alors que le consentement
 * était encore valable.
 */
export async function stopAnalytics(): Promise<void> {
  if (!instance) return
  const current = await instance
  instance = null
  if (!current) return
  const { setAnalyticsCollectionEnabled, setConsent } = await import('firebase/analytics')
  // Les deux leviers, et dans cet ordre : `setConsent` coupe le dépôt et la
  // lecture de l'identifiant de mesure, `setAnalyticsCollectionEnabled` arrête
  // les envois. Le premier seul laisserait partir des requêtes sans
  // identifiant ; le second seul laisserait l'identifiant en place.
  setConsent({
    analytics_storage: 'denied',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  })
  setAnalyticsCollectionEnabled(current, false)
}

/** Envoie un événement, si et seulement si la mesure est autorisée. */
export async function sendEvent(name: string, payload: Record<string, unknown>): Promise<void> {
  const current = await analytics()
  if (!current) return
  const { logEvent } = await import('firebase/analytics')
  logEvent(current, name, payload)
}

// Le retrait du consentement doit couper la mesure dans l'instant, sans
// attendre un rechargement. L'écoute vit ici et non dans `consent.ts`, qui ne
// doit rien savoir de Firebase — l'inverse créerait un cycle d'imports.
if (typeof window !== 'undefined') {
  window.addEventListener(CONSENT_EVENT, (event) => {
    const choix = (event as CustomEvent<Consent>).detail
    if (!choix?.audience) void stopAnalytics()
  })
}
