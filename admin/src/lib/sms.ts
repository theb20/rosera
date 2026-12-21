import { adminApi } from './api'

/**
 * Les SMS, côté back-office.
 *
 * Tout ce qui décide d’un affichage vit ici, et non dans le composant :
 * libellés, comptage des segments, traduction des codes d’erreur,
 * normalisation d’aperçu. Un composant React ne se teste pas sans navigateur ;
 * ces fonctions, si — et ce sont elles qui portent les règles qu’une
 * régression casserait sans bruit.
 *
 * Ce que le serveur ne transmet jamais, et que cet écran ne peut donc pas
 * afficher : l’adresse de la passerelle, ses identifiants, la réponse brute de
 * Jasmin. L’écran reçoit un code stable et écrit la phrase à lire.
 */

export type StatutSms = 'en-attente' | 'envoye' | 'livre' | 'echoue' | 'simule'
export type NatureSms = 'manuel' | 'test' | 'automatique'

export interface MessageSms {
  id: string
  destinataire: string
  destinataireMasque: string
  contenu: string
  segments: number
  statut: StatutSms
  nature: NatureSms
  service: string
  identifiantDistant?: string
  codeErreur?: string
  detailErreur?: string
  envoyePar: string
  creeLe: string
  modifieLe: string
}

export interface PageSms {
  messages: MessageSms[]
  total: number
  limite: number
  decalage: number
}

export interface SondeSms {
  joignable: boolean
  authentifiee: boolean
  solde?: number
  soldeConnu: boolean
  code: string
  message: string
  dureeMs: number
  modeTest: boolean
  configure: boolean
}

export interface DeclencheurSms {
  cle: string
  libelle: string
  gabarit: string
  actif: boolean
  consentement: string
}

export interface StatutPasserelle {
  sonde: SondeSms
  modeTest: boolean
  configure: boolean
  paysParDefaut: string
  expediteur: string
  maxSegments: number
  declencheurs: DeclencheurSms[]
  cadence: {
    parNumero: number
    parNumeroMinutes: number
    global: number
    globalMinutes: number
  }
  statutsConnus: StatutSms[]
}

export interface StatistiquesSms {
  parStatut: Record<string, number>
  total: number
  segmentsEnvoyes: number
  sur7Jours: number
  suppressions: number
}

export interface ReponseEnvoi {
  message: MessageSms
  code: string
  lisible: string
}

/* ------------------------------------------------------------------ */
/* Appels au serveur                                                    */
/* ------------------------------------------------------------------ */

export const chargerStatutSms = () => adminApi<StatutPasserelle>('/v1/admin/sms/status')

export const chargerStatistiquesSms = () => adminApi<StatistiquesSms>('/v1/admin/sms/stats')

export interface FiltresSms {
  statut?: StatutSms | ''
  nature?: NatureSms | ''
  recherche?: string
  limite?: number
  decalage?: number
}

/**
 * Les filtres vides sont omis plutôt qu’envoyés à blanc : le serveur refuse
 * un `statut` qu’il ne connaît pas, et une chaîne vide n’est pas un statut.
 * C’est la même règle que pour la liste des clientes.
 */
export function requeteSms(filtres: FiltresSms = {}): string {
  const { statut = '', nature = '', recherche = '', limite = 25, decalage = 0 } = filtres
  const params = new URLSearchParams({ limit: String(limite), offset: String(decalage) })
  if (statut) params.set('statut', statut)
  if (nature) params.set('nature', nature)
  if (recherche.trim()) params.set('q', recherche.trim())
  return `/v1/admin/sms/messages?${params.toString()}`
}

export const chargerMessagesSms = (filtres: FiltresSms = {}) =>
  adminApi<PageSms>(requeteSms(filtres))

export const chargerMessageSms = (id: string) =>
  adminApi<MessageSms>(`/v1/admin/sms/messages/${encodeURIComponent(id)}`)

export const envoyerSms = (destinataire: string, contenu: string, confirme = false) =>
  adminApi<ReponseEnvoi>('/v1/admin/sms/send', {
    method: 'POST',
    body: JSON.stringify({ destinataire, contenu, confirme }),
  })

/** Le contenu du message de test est imposé par le serveur, pas par l’écran. */
export const testerPasserelleSms = (destinataire: string) =>
  adminApi<ReponseEnvoi>('/v1/admin/sms/test', {
    method: 'POST',
    body: JSON.stringify({ destinataire }),
  })

/* ------------------------------------------------------------------ */
/* Libellés et états                                                    */
/* ------------------------------------------------------------------ */

/**
 * Chaque statut porte son mot, jamais sa seule couleur.
 *
 * « Livré » et « Échoué » ne doivent pas se distinguer par un vert et un
 * rouge : c’est exactement la paire que ne sépare pas une personne
 * daltonienne, et la plus lourde de conséquences ici.
 */
export const ETATS_SMS: Record<StatutSms, { libelle: string; ton: 'gris' | 'noir' | 'alerte'; aide: string }> = {
  'en-attente': {
    libelle: 'En attente',
    ton: 'gris',
    aide: 'Enregistré, pas encore remis à la passerelle.',
  },
  envoye: {
    libelle: 'Envoyé',
    ton: 'noir',
    aide: 'La passerelle a accepté le message. Sa réception n’est pas confirmée.',
  },
  livre: {
    libelle: 'Livré',
    ton: 'noir',
    aide: 'Le téléphone a accusé réception du message.',
  },
  echoue: {
    libelle: 'Échoué',
    ton: 'alerte',
    aide: 'Le message n’est pas parti. Le motif est indiqué sur la ligne.',
  },
  simule: {
    libelle: 'Simulé',
    ton: 'gris',
    aide: 'Mode test : le message a été enregistré, rien n’a été envoyé.',
  },
}

export const NATURES_SMS: Record<NatureSms, string> = {
  manuel: 'Envoi manuel',
  test: 'Test de passerelle',
  automatique: 'Déclencheur',
}

export const FILTRES_SMS: Array<{ cle: StatutSms | ''; label: string }> = [
  { cle: '', label: 'Tous' },
  { cle: 'envoye', label: 'Envoyés' },
  { cle: 'livre', label: 'Livrés' },
  { cle: 'en-attente', label: 'En attente' },
  { cle: 'echoue', label: 'Échoués' },
  { cle: 'simule', label: 'Simulés' },
]

/**
 * Les codes d’erreur du serveur, traduits en phrase utile.
 *
 * Chaque phrase dit OÙ corriger, et c’est tout l’intérêt d’avoir des codes
 * distincts plutôt qu’un « échec » unique : `identifiants-invalides` se
 * corrige dans les variables du serveur, `aucune-route` chez le fournisseur
 * SMPP. Les confondre envoie chercher au mauvais endroit — et c’est la panne
 * la plus fréquente d’une passerelle neuve.
 */
const MESSAGES_ERREUR: Record<string, string> = {
  succes: 'Le message a été remis à la passerelle.',
  simule: 'Mode test : le message a été enregistré, rien n’a été envoyé.',
  'parametre-invalide': 'La passerelle a refusé un paramètre de l’envoi. Vérifiez le numéro et le texte.',
  'identifiants-invalides':
    'La passerelle refuse les identifiants du serveur. À corriger dans les variables du service (JASMIN_HTTP_USER / JASMIN_HTTP_PASSWORD).',
  'aucune-route':
    'Aucune route SMS ne dessert ce numéro. Un fournisseur SMPP doit être branché à la passerelle — cela se règle chez Jasmin, pas ici.',
  'credit-insuffisant':
    'Le compte SMS n’a plus assez de crédit chez le fournisseur. Rechargez avant de réessayer.',
  'fournisseur-indisponible':
    'La passerelle SMS est en panne. Le message n’est pas parti ; réessayez dans quelques minutes.',
  'delai-depasse':
    'La passerelle n’a pas répondu à temps. Le message est peut-être parti : vérifiez avant de le renvoyer.',
  'passerelle-injoignable':
    'La passerelle SMS est injoignable. Vérifiez que le service tourne et qu’il est joignable en réseau privé.',
  'non-configure':
    'Aucune passerelle SMS n’est configurée sur le serveur. Renseignez les variables du service.',
  'envoi-refuse': 'L’opérateur n’a pas remis le message au téléphone.',
  'confirmation-requise': 'Ce message occupe plusieurs segments. Confirmez l’envoi pour l’engager.',
  'cadence-depassee':
    'Trop d’envois en peu de temps. Patientez quelques minutes avant de réessayer.',
  'numero-supprime': 'Ce numéro a demandé à ne plus recevoir de SMS.',
}

/**
 * Traduit une issue en phrase lisible.
 *
 * Le repli n’est jamais vide : un écran qui annonce une erreur sans la dire
 * laisse la personne devant un bouton qui « ne marche pas », ce qui est la
 * pire forme d’erreur.
 */
export function messageErreurSms(code?: string, repli = ''): string {
  if (code && MESSAGES_ERREUR[code]) return MESSAGES_ERREUR[code]
  if (repli.trim()) return repli
  return 'L’opération n’a pas abouti. Réessayez ; si cela se reproduit, vérifiez l’état de la passerelle.'
}

/**
 * Traduit une erreur réseau ou HTTP en phrase lisible.
 *
 * Une panne de réseau et une erreur du serveur ne se corrigent pas au même
 * endroit : les confondre sous « une erreur est survenue » fait perdre le
 * seul indice utile.
 */
export function messageErreurReseau(cause: unknown, contexte: string): string {
  if (cause instanceof Error) {
    const statut = 'status' in cause ? Number((cause as { status?: number }).status) : undefined
    if (statut === 401) return 'Votre session a expiré. Reconnectez-vous.'
    if (statut === 403) return 'Votre compte n’a pas accès à la section SMS.'
    if (statut === 429) return MESSAGES_ERREUR['cadence-depassee']
    if (statut === 503) return 'Le service d’administration est momentanément indisponible.'
    if (cause.message.trim()) return cause.message
  }
  return `${contexte} Vérifiez votre connexion, puis réessayez.`
}

/* ------------------------------------------------------------------ */
/* Comptage des segments — le même calcul que le serveur                */
/* ------------------------------------------------------------------ */

const ALPHABET_GSM =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'

const ECHAPPEMENT_GSM = '€{}[]~\\|^'

/**
 * Compte les segments, et dit si le message bascule en UCS-2.
 *
 * Volontairement identique au calcul du serveur (`internal/jasmin/numero.go`).
 * Ce n’est pas une duplication gratuite : sans ce calcul ici, le coût ne
 * s’afficherait qu’après l’envoi, donc après la dépense. Le serveur reste
 * l’autorité — il refuse au-delà de la limite — mais l’écran doit prévenir
 * AVANT, et il ne peut pas prévenir sans compter.
 *
 * La bascule est brutale : un seul caractère hors alphabet GSM — « ê », « œ »,
 * un emoji — fait passer la capacité de 160 caractères à 70. Un message de
 * 150 caractères accentué coûte donc trois segments au lieu d’un.
 */
export function compterSegments(texte: string): { segments: number; unicode: boolean; restant: number } {
  const caracteres = Array.from(texte)
  let positions = 0
  let unicode = false

  for (const caractere of caracteres) {
    if (ALPHABET_GSM.includes(caractere)) {
      positions += 1
    } else if (ECHAPPEMENT_GSM.includes(caractere)) {
      positions += 2
    } else {
      unicode = true
      break
    }
  }

  if (unicode) {
    // UCS-2 compte en unités de 16 bits : un emoji hors du plan de base en
    // occupe deux, et en consomme donc deux.
    let unites = 0
    for (const caractere of caracteres) unites += (caractere.codePointAt(0) ?? 0) > 0xffff ? 2 : 1
    if (unites === 0) return { segments: 0, unicode: true, restant: 70 }
    const segments = unites <= 70 ? 1 : Math.ceil(unites / 67)
    const capacite = segments === 1 ? 70 : segments * 67
    return { segments, unicode: true, restant: capacite - unites }
  }

  if (positions === 0) return { segments: 0, unicode: false, restant: 160 }
  const segments = positions <= 160 ? 1 : Math.ceil(positions / 153)
  const capacite = segments === 1 ? 160 : segments * 153
  return { segments, unicode: false, restant: capacite - positions }
}

/**
 * La phrase affichée sous le champ de saisie.
 *
 * Elle nomme le coût, parce que « 2 segments » ne veut rien dire pour qui
 * n’administre pas de passerelle : ce qui se comprend, c’est « facturé comme
 * 2 SMS ».
 */
export function resumeSegments(texte: string, maxSegments: number): {
  texte: string
  avertissement: boolean
  bloquant: boolean
} {
  const { segments, unicode, restant } = compterSegments(texte)
  if (segments === 0) {
    return { texte: `0 caractère · 160 restants`, avertissement: false, bloquant: false }
  }
  const caracteres = Array.from(texte).length
  const parts: string[] = [`${caracteres} caractère${caracteres > 1 ? 's' : ''}`]
  parts.push(`${segments} SMS facturé${segments > 1 ? 's' : ''}`)
  parts.push(`${restant} restant${restant > 1 ? 's' : ''} dans ce segment`)
  if (unicode) {
    parts.push('accents ou emoji : 70 caractères par SMS au lieu de 160')
  }
  return {
    texte: parts.join(' · '),
    avertissement: segments > 1,
    bloquant: segments > maxSegments,
  }
}

/* ------------------------------------------------------------------ */
/* Saisie du numéro                                                     */
/* ------------------------------------------------------------------ */

/**
 * Vérifie une saisie de numéro, à titre indicatif.
 *
 * Le serveur reste seul juge : c’est lui qui normalise, et lui seul connaît
 * l’indicatif configuré. Ce contrôle-ci évite un aller-retour pour une
 * saisie manifestement incomplète, et rend un message qui dit quoi corriger.
 */
export function verifierSaisieNumero(saisie: string): string {
  const brut = saisie.trim()
  if (!brut) return 'Indiquez un numéro de destinataire.'
  if (/[^\d+\s().\-\u00a0/]/.test(brut)) {
    return 'Le numéro ne doit contenir que des chiffres, et éventuellement un « + ».'
  }
  const chiffres = brut.replace(/\D/g, '')
  if (chiffres.length < 8) return 'Ce numéro semble incomplet.'
  if (chiffres.length > 15) return 'Un numéro international compte 15 chiffres au plus.'
  return ''
}

/**
 * Masque un numéro pour l’affichage.
 *
 * Le serveur rend déjà `destinataireMasque`; cette fonction sert à l’aperçu
 * du formulaire, avant tout envoi. La règle est la même des deux côtés :
 * l’indicatif, puis les deux derniers chiffres.
 */
export function masquerNumero(saisie: string): string {
  const chiffres = saisie.replace(/\D/g, '')
  if (chiffres.length <= 4) return chiffres ? `+${'•'.repeat(chiffres.length)}` : ''
  return `+${chiffres.slice(0, 3)}${'•'.repeat(chiffres.length - 5)}${chiffres.slice(-2)}`
}

/* ------------------------------------------------------------------ */
/* Pagination                                                           */
/* ------------------------------------------------------------------ */

/**
 * Décrit la page courante, pour que les boutons sachent s’ils sont actifs.
 *
 * Calculé ici plutôt que dans le composant : une erreur de borne produit un
 * bouton « suivant » qui ne mène nulle part, ce qui ne se voit qu’à l’usage.
 */
export function etatPagination(total: number, limite: number, decalage: number) {
  const taille = limite > 0 ? limite : 25
  const pages = Math.max(1, Math.ceil(total / taille))
  const page = Math.min(pages, Math.floor(decalage / taille) + 1)
  const premier = total === 0 ? 0 : decalage + 1
  const dernier = Math.min(total, decalage + taille)
  return {
    page,
    pages,
    premier,
    dernier,
    precedentPossible: decalage > 0,
    suivantPossible: decalage + taille < total,
    resume:
      total === 0
        ? 'Aucun message'
        : `${premier}–${dernier} sur ${total} message${total > 1 ? 's' : ''}`,
  }
}

/* ------------------------------------------------------------------ */
/* Affichage                                                            */
/* ------------------------------------------------------------------ */

/**
 * Date lisible. Le serveur range en UTC sans fuseau (« 2026-12-21 09:30:00 »),
 * forme que `new Date` interprète comme locale sur certains navigateurs et
 * comme UTC sur d’autres. Le « Z » est posé explicitement : sans lui, l’heure
 * affichée se décale d’un navigateur à l’autre.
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

/** Abrège un message long pour la liste, sans couper au milieu d’un mot. */
export function apercu(contenu: string, maximum = 70): string {
  const texte = contenu.replace(/\s+/g, ' ').trim()
  if (texte.length <= maximum) return texte
  const coupe = texte.slice(0, maximum)
  const espace = coupe.lastIndexOf(' ')
  return `${espace > maximum * 0.6 ? coupe.slice(0, espace) : coupe}…`
}

/**
 * La phrase d’état de la passerelle, en haut de l’écran.
 *
 * Trois pannes très différentes se présentent autrement de la même façon —
 * « ça ne marche pas » — et se cherchent à trois endroits distincts : le
 * service éteint, les identifiants refusés, le mode test encore actif.
 */
export function resumeSonde(statut: StatutPasserelle | null): {
  ton: 'ok' | 'attention' | 'panne'
  titre: string
  detail: string
} {
  if (!statut) {
    return { ton: 'attention', titre: 'État inconnu', detail: 'L’état de la passerelle n’a pas pu être lu.' }
  }
  if (!statut.configure) {
    return {
      ton: 'panne',
      titre: 'Passerelle non configurée',
      detail:
        'Aucun identifiant n’est renseigné sur le serveur. Tant qu’il manque, les messages sont enregistrés mais aucun n’est envoyé.',
    }
  }
  if (!statut.sonde.joignable) {
    return {
      ton: 'panne',
      titre: 'Passerelle injoignable',
      detail: 'Le service Jasmin ne répond pas. Vérifiez qu’il tourne et qu’il est joignable en réseau privé.',
    }
  }
  // Un refus d'identifiants n'est avéré que si la passerelle l'a dit. Jasmin
  // n'expose aucun point de contrôle acceptant POST en dehors de /send, et on
  // refuse de l'interroger en GET parce qu'il écrirait alors le mot de passe
  // en clair dans son propre journal d'accès. L'authentification reste donc
  // souvent invérifiable — ce qui n'est pas une panne, et l'annoncer en rouge
  // ferait crier au loup en permanence sur une passerelle qui marche.
  if (statut.sonde.code === 'identifiants-invalides') {
    return {
      ton: 'panne',
      titre: 'Identifiants refusés',
      detail:
        'La passerelle répond mais refuse les identifiants du serveur. À corriger dans les variables du service.',
    }
  }
  if (statut.modeTest) {
    return {
      ton: 'attention',
      titre: 'Mode test actif',
      detail: 'Les messages sont validés et enregistrés, mais aucun n’est réellement envoyé.',
    }
  }
  return {
    ton: 'ok',
    titre: 'Passerelle connectée',
    detail:
      statut.sonde.soldeConnu && statut.sonde.solde !== undefined
        ? `La passerelle répond et accepte les identifiants. Solde annoncé : ${statut.sonde.solde}.`
        : statut.sonde.authentifiee
          ? 'La passerelle répond et accepte les identifiants.'
          : 'La passerelle répond. Les identifiants ne sont vérifiables qu’à l’envoi : le premier message les confirmera.',
  }
}
