import { adminApi } from './api'

/**
 * Le paiement en ligne, côté back-office.
 *
 * Tout ce qui décide d’un affichage vit ici et non dans le composant :
 * libellés, traduction des codes, et surtout le jugement porté sur une
 * tentative. Un composant React ne se teste pas sans navigateur ; ces
 * fonctions, si — et ce sont elles qui portent les règles qu’une régression
 * casserait sans bruit.
 *
 * Ce que le serveur ne transmet jamais, et que cet écran ne peut donc pas
 * afficher : les clés d’API, le secret de signature, l’adresse de la
 * passerelle. L’écran reçoit des codes stables et écrit la phrase à lire.
 */

export type StatutTentative =
  | 'creation'
  | 'incertain'
  | 'en-cours'
  | 'abouti'
  | 'echoue'
  | 'expire'
  | 'annule'

export interface EtatPaiementEnLigne {
  active: boolean
  sandbox: boolean
  webhookConfigured: boolean
  currency: string
  minimumAmount: number
  reconcileMinutes: number
  warning?: string
}

export interface Tentative {
  id: string
  orderNumber: string
  reference?: string
  amount: number
  currency: string
  method?: string
  status: StatutTentative
  attempts: number
  errorCode?: string
  errorDetail?: string
  checkoutUrl?: string
  createdAt: string
  updatedAt: string
  /** Un mouvement existe au registre pour cette référence. */
  settled: boolean
}

export interface PageTentatives {
  items: Tentative[]
  total: number
  limit: number
  offset: number
  byStatus: Record<string, number>
}

export interface RappelRecu {
  id: string
  event: string
  reference?: string
  receivedAt: string
  processedAt?: string
  outcome?: string
}

export interface LigneReconciliation {
  intentId: string
  reference?: string
  status: string
  outcome: string
  error?: string
}

export interface RapportReconciliation {
  examined: number
  collected: number
  items: LigneReconciliation[]
}

/* ------------------------------------------------------------------ */
/* Appels au serveur                                                    */
/* ------------------------------------------------------------------ */

export const chargerEtatPaiement = () =>
  adminApi<EtatPaiementEnLigne>('/v1/orders/paiements/status')

export function chargerTentatives(statut: StatutTentative | '' = '', limite = 50, decalage = 0) {
  const params = new URLSearchParams({ limit: String(limite), offset: String(decalage) })
  // Un filtre vide est omis plutôt qu’envoyé à blanc : le serveur refuse un
  // statut qu’il ne connaît pas, et la chaîne vide n’est pas un statut.
  if (statut) params.set('status', statut)
  return adminApi<PageTentatives>(`/v1/orders/paiements/intentions?${params}`)
}

export function chargerRappels(reference = '', limite = 50) {
  const params = new URLSearchParams({ limit: String(limite) })
  if (reference) params.set('reference', reference)
  return adminApi<{ items: RappelRecu[]; total: number }>(
    `/v1/orders/paiements/rappels?${params}`,
  )
}

export const lancerReconciliation = () =>
  adminApi<RapportReconciliation>('/v1/orders/paiements/reconciliation', { method: 'POST' })

/* ------------------------------------------------------------------ */
/* Libellés et jugements                                                */
/* ------------------------------------------------------------------ */

export const LIBELLES_TENTATIVE: Record<StatutTentative, string> = {
  creation: 'Ouverture',
  incertain: 'Incertaine',
  'en-cours': 'En cours',
  abouti: 'Aboutie',
  echoue: 'Échouée',
  expire: 'Expirée',
  annule: 'Annulée',
}

export const FILTRES_TENTATIVE: Array<{ valeur: StatutTentative | ''; libelle: string }> = [
  { valeur: '', libelle: 'Toutes' },
  { valeur: 'en-cours', libelle: 'En cours' },
  { valeur: 'incertain', libelle: 'Incertaines' },
  { valeur: 'abouti', libelle: 'Abouties' },
  { valeur: 'echoue', libelle: 'Échouées' },
  { valeur: 'expire', libelle: 'Expirées' },
  { valeur: 'annule', libelle: 'Annulées' },
  { valeur: 'creation', libelle: 'Ouvertures' },
]

/**
 * Ce qu’il faut lire d’une tentative, en une phrase.
 *
 * « Incertaine » est le cas qui mérite le plus d’explication : il ne veut pas
 * dire que le paiement a échoué, mais qu’on ne sait pas. GeniusPay ne
 * connaissant aucune idempotence, on ne réémet jamais une création ; on va
 * relire chez lui. Dire « échec » ici pousserait à refaire payer la cliente.
 */
export function expliquerTentative(tentative: Tentative): string {
  if (tentative.status === 'incertain') {
    return (
      'La demande est partie sans réponse : le paiement existe peut-être chez le prestataire. ' +
      'Rien n’est réessayé ; la réconciliation ira le relire.'
    )
  }
  if (tentative.status === 'abouti' && !tentative.settled) {
    return (
      'Le prestataire dit « payé » mais rien n’est entré au registre. ' +
      'Un contrôle a refusé l’écriture — voyez le code ci-contre et les notifications.'
    )
  }
  if (tentative.status === 'abouti') return 'Payée et inscrite au registre.'
  if (tentative.status === 'en-cours') return 'La page de paiement est ouverte ; la cliente n’a pas encore réglé.'
  if (tentative.status === 'creation') return 'La tentative est inscrite, l’appel au prestataire n’a pas encore abouti.'
  if (tentative.status === 'expire') return 'Le lien a dépassé ses 24 heures sans être réglé.'
  if (tentative.status === 'annule') return 'La cliente a renoncé sur la page du prestataire.'
  return 'Le prestataire a refusé le paiement. Aucun montant n’a été prélevé.'
}

/**
 * Une tentative qui réclame un humain.
 *
 * Deux cas, et deux seulement : on ne sait pas ce qui s’est passé, ou le
 * prestataire a encaissé sans que le registre suive. Tout le reste est un
 * déroulement normal, y compris un échec — une cliente qui renonce n’est pas
 * un incident.
 */
export function demandeAttention(tentative: Tentative): boolean {
  if (tentative.status === 'incertain') return true
  return tentative.status === 'abouti' && !tentative.settled
}

/** Traduction des codes d’issue posés par le serveur. */
const ISSUES: Record<string, string> = {
  encaisse: 'Encaissé',
  'deja-inscrit': 'Déjà inscrit',
  ignore: 'Ignoré',
  'en-attente': 'En attente',
  clos: 'Clos',
  'intention-inconnue': 'Aucune tentative connue',
  'montant-divergent': 'Montant divergent',
  depassement: 'Dépasse le total',
  'prix-non-confirme': 'Prix non confirmé',
  'sans-trace': 'Introuvable chez le prestataire',
  close: 'Close',
  injoignable: 'Prestataire injoignable',
  erreur: 'Erreur',
}

export function libelleIssue(code?: string): string {
  if (!code) return '—'
  return ISSUES[code] ?? code
}

/**
 * Ce que l’écran doit dire de la configuration, et avec quelle gravité.
 *
 * `mode-reel` n’est pas une alerte au sens d’un défaut : c’est un rappel que
 * chaque paiement est désormais un vrai débit. Il est signalé parce que
 * GeniusPay n’a pas d’hôte d’essai distinct — seul le préfixe des clés
 * sépare l’essai du réel, et rien à l’écran ne le dirait autrement.
 */
export function messageConfiguration(etat: EtatPaiementEnLigne): {
  ton: 'info' | 'alerte'
  texte: string
} | null {
  switch (etat.warning) {
    case 'non-configure':
      return {
        ton: 'info',
        texte:
          'Le paiement en ligne est éteint : aucune clé GeniusPay n’est configurée. ' +
          'La boutique n’affiche pas de bouton « Payer » et rien n’est simulé.',
      }
    case 'webhook-absent':
      return {
        ton: 'alerte',
        texte:
          'Aucun secret de signature n’est configuré : tous les rappels du prestataire sont refusés. ' +
          'Les paiements ne seront constatés que par la réconciliation, avec son retard.',
      }
    case 'reconciliation-eteinte':
      return {
        ton: 'alerte',
        texte:
          'La réconciliation automatique est éteinte. Si un rappel se perd, le paiement restera ' +
          'invisible jusqu’à ce que quelqu’un lance la vérification à la main.',
      }
    case 'mode-reel':
      return {
        ton: 'info',
        texte:
          'Clés de production : chaque paiement ouvert ici est un vrai débit. ' +
          'GeniusPay n’a pas d’adresse d’essai distincte — seul le préfixe des clés les sépare.',
      }
    default:
      return null
  }
}

/** Compte les tentatives qui réclament un humain, dans la page affichée. */
export function compterAttention(tentatives: Tentative[]): number {
  return tentatives.filter(demandeAttention).length
}

/**
 * Date lisible. Le serveur écrit tantôt en RFC 3339, tantôt au format
 * SQLite (« 2026-12-21 08:53:00 »), qui est en UTC sans le dire.
 */
export function quand(valeur?: string): string {
  if (!valeur) return '—'
  const normalise = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(valeur)
    ? `${valeur.replace(' ', 'T')}Z`
    : valeur
  const date = new Date(normalise)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Résumé du passage de réconciliation, en une phrase. */
export function resumeReconciliation(rapport: RapportReconciliation): string {
  if (rapport.examined === 0) return 'Aucune tentative en attente : rien à vérifier.'
  const encaissees =
    rapport.collected === 0
      ? 'aucun encaissement retrouvé'
      : rapport.collected === 1
        ? '1 encaissement retrouvé'
        : `${rapport.collected} encaissements retrouvés`
  const examinees = rapport.examined === 1 ? '1 tentative examinée' : `${rapport.examined} tentatives examinées`
  return `${examinees}, ${encaissees}.`
}
