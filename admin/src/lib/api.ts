import { getAdminToken } from './auth'
import type { DashboardData, DashboardRange } from './dashboard'
import type { AdminSession } from './adminAccess'

/**
 * Adresse du backend et du service marchand.
 *
 * Les deux viennent d'Infisical (`infisical run`, dossier /back-office). Il n'y
 * a plus de repli écrit en dur : l'adresse était dupliquée avec la boutique et
 * il fallait penser aux deux fichiers à chaque déménagement.
 *
 * Un build de production sans ces variables échoue ici plutôt que de produire
 * un back-office qui appelle Firebase Hosting et reçoit du HTML.
 */
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')

const MERCHANT_API_BASE_URL = (import.meta.env.VITE_MERCHANT_API_URL ?? '').replace(/\/$/, '')

if (import.meta.env.PROD && (!API_BASE_URL || !MERCHANT_API_BASE_URL)) {
  throw new Error(
    'VITE_API_URL et VITE_MERCHANT_API_URL doivent être définies pour un build de production.',
  )
}

export async function adminApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  // FormData excepté : le navigateur doit poser lui-même son Content-Type,
  // avec la frontière multipart qu'il est seul à connaître. L'écraser ici
  // rendrait le corps illisible au serveur.
  const estFormulaire = typeof FormData !== 'undefined' && init.body instanceof FormData
  if (init.body && !estFormulaire && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const token = getAdminToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers })
  if (response.status === 204) return undefined as T

  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `API error (${response.status})`
    throw Object.assign(new Error(message), { status: response.status })
  }
  return body as T
}

export async function merchantAdminApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!MERCHANT_API_BASE_URL) {
    throw new Error('VITE_MERCHANT_API_URL doit pointer vers le service marchand.')
  }
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const token = getAdminToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${MERCHANT_API_BASE_URL}${path}`, { ...init, headers })
  if (response.status === 204) return undefined as T
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `API error (${response.status})`
    throw Object.assign(new Error(message), { status: response.status })
  }
  return body as T
}

/**
 * Télécharge ce que sert une route d'administration, quel qu'en soit le
 * format : un CSV de rapport comme un JSON d'export de données.
 */
export async function downloadAdminFile(path: string, filename: string): Promise<void> {
  const headers = new Headers()
  const token = getAdminToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const response = await fetch(`${API_BASE_URL}${path}`, { headers })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `API error (${response.status})`
    throw Object.assign(new Error(message), { status: response.status })
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export const verifyAdminSession = () => adminApi<AdminSession>('/v1/auth/me')

export interface AdminIntegrationStatus {
  key: string
  name: string
  state: 'ready' | 'connected' | 'not-connected' | 'needs-configuration' | 'not-available'
  detail: string
  path?: string
}

export const fetchAdminIntegrations = () =>
  adminApi<{ services: AdminIntegrationStatus[] }>('/v1/admin/integrations')

export const fetchAdminDashboard = (range: DashboardRange) => {
  const query = new URLSearchParams({
    from: range.from,
    to: range.to,
    previousFrom: range.previousFrom,
    previousTo: range.previousTo,
  })
  return adminApi<DashboardData>(`/v1/admin/dashboard?${query.toString()}`)
}

export const fetchAdminProducts = () =>
  adminApi<{ items: import('../domain/data/products').Product[] }>('/v1/catalog/products?all=true')

export interface AdminEmailTemplate {
  id: string
  name: string
  description?: string
  category: string
  trigger?: string
  recipient?: string
  subject: string
  availableVariables?: AdminEmailTemplateVariable[]
  htmlFile?: string
  textFile?: string
  layoutFile?: string
  source: 'embedded' | 'custom'
  status: string
  version?: number
  publishedVersion?: number
  design?: AdminEmailDesign
  hasCanvaDesign?: boolean
  hasCanvaHTML?: boolean
  sourceTemplateId?: string
  isActive?: boolean
  canvaTemplateId?: string
  canvaTemplateVersion?: number
  canvaPublishedVersion?: number
  canvaTemplateStatus?: string
  canvaTemplateHasDesign?: boolean
  canvaTemplateHasHTML?: boolean
  canvaTemplateActive?: boolean
}

export interface AdminEmailTemplateVariable {
  tag: string
  description: string
}

export interface AdminEmailDesign {
  subject: string
  preheader: string
  title: string
  body: string
  actionLabel: string
  actionUrl: string
  primaryColor: string
  backgroundColor: string
}

export interface AdminEmailTemplateInput {
  name: string
  description: string
  category: string
  version?: number
  design: AdminEmailDesign
}

export interface AdminEmailTemplateVersion {
  id: string
  version: number
  design: AdminEmailDesign
  createdBy: string
  createdAt: string
}

export const fetchAdminEmailTemplates = () =>
  adminApi<{ items: AdminEmailTemplate[]; total: number }>('/v1/admin/email-templates')

export const createAdminEmailTemplate = (input: AdminEmailTemplateInput) =>
  adminApi<AdminEmailTemplate>('/v1/admin/email-templates', { method: 'POST', body: JSON.stringify(input) })

export const updateAdminEmailTemplate = (id: string, input: AdminEmailTemplateInput) =>
  adminApi<AdminEmailTemplate>(`/v1/admin/email-templates/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })

export const deleteAdminEmailTemplate = (id: string) =>
  adminApi<void>(`/v1/admin/email-templates/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const duplicateAdminEmailTemplate = (id: string) =>
  adminApi<AdminEmailTemplate>(`/v1/admin/email-templates/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
  })

export const fetchAdminEmailTemplateVersions = (id: string) =>
  adminApi<{ items: AdminEmailTemplateVersion[] }>(
    `/v1/admin/email-templates/${encodeURIComponent(id)}/versions`,
  )

export const restoreAdminEmailTemplateVersion = (id: string, versionId: string) =>
  adminApi<AdminEmailTemplate>(
    `/v1/admin/email-templates/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`,
    { method: 'POST' },
  )

export const previewAdminEmailTemplate = (design: AdminEmailDesign) =>
  adminApi<{ subject: string; html: string; text: string }>('/v1/admin/email-templates/preview', {
    method: 'POST',
    body: JSON.stringify(design),
  })

export interface AdminCanvaStatus {
  configured: boolean
  connected: boolean
}

export const fetchAdminCanvaStatus = () => adminApi<AdminCanvaStatus>('/v1/admin/canva/status')

export const startAdminCanvaOAuth = () =>
  adminApi<{ authorizationUrl: string }>('/v1/admin/canva/oauth/start', { method: 'POST' })

export const completeAdminCanvaOAuth = (code: string, state: string) =>
  adminApi<AdminCanvaStatus>('/v1/admin/canva/oauth/callback', {
    method: 'POST',
    body: JSON.stringify({ code, state }),
  })

export const createOrOpenAdminCanvaDesign = (templateId: string) =>
  adminApi<{ designId: string; editUrl: string }>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/design`,
    { method: 'POST' },
  )

/** Une étape de la chaîne d'import Canva, telle que le serveur l'a rejouée. */
export interface AdminCanvaEtapeDiagnostic {
  etape: number
  libelle: string
  etat: 'ok' | 'echec' | 'ignore'
  detail: string
  dureeMs: number
}

/** Un élément de la maquette que le nettoyage n'a pas transmis. */
export interface AdminCanvaPerte {
  categorie: string
  libelle: string
  detail: string
}

export interface AdminCanvaFidelite {
  calquesSource: number
  lignesProduites: number
  attendues: AdminCanvaPerte[]
  aVerifier: AdminCanvaPerte[]
  resume: string
}

export interface AdminCanvaDiagnostic {
  templateId: string
  designId: string
  etapes: AdminCanvaEtapeDiagnostic[]
  conclusion: string
  reussi: boolean
  aSuivre: string
  fidelite?: AdminCanvaFidelite
  exportHtml?: string
  emailHtml?: string
}

export const runAdminCanvaDiagnostic = (templateId: string) =>
  adminApi<AdminCanvaDiagnostic>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/diagnostic`,
  )

export const importAdminCanvaDesign = (templateId: string) =>
  adminApi<AdminEmailTemplate>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/import`,
    { method: 'POST' },
  )

export const createAdminCanvaCopyForEmbedded = (templateId: string) =>
  adminApi<AdminEmailTemplate>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/customize`,
    { method: 'POST' },
  )

export const publishAdminCanvaTemplate = (templateId: string) =>
  adminApi<AdminEmailTemplate>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/publish`,
    { method: 'POST' },
  )

export const unpublishAdminCanvaTemplate = (templateId: string) =>
  adminApi<AdminEmailTemplate>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/unpublish`,
    { method: 'POST' },
  )

export const fetchAdminCanvaTemplatePreview = (templateId: string) =>
  adminApi<{ subject: string; html: string; text: string }>(
    `/v1/admin/email-templates/${encodeURIComponent(templateId)}/canva/preview`,
  )

export interface AdminEmailTest {
  id: string
  status: 'en-attente' | 'envoye' | 'abandonne'
  recipient: string
  template: string
  createdAt: string
  lastError?: string
}

export const enqueueAdminEmailTest = (templateId: string, recipient: string) =>
  adminApi<AdminEmailTest>(`/v1/admin/email-templates/${encodeURIComponent(templateId)}/test`, {
    method: 'POST',
    body: JSON.stringify({ recipient }),
  })

export const fetchAdminEmailTestStatus = (id: string) =>
  adminApi<AdminEmailTest>(`/v1/admin/email-tests/${encodeURIComponent(id)}`)

export interface AdminBrand {
  id: string
  name: string
  productCount: number
}

export const fetchAdminBrands = () =>
  adminApi<{ items: AdminBrand[]; total: number }>('/v1/catalog/brands')

export const createAdminBrand = (brand: Pick<AdminBrand, 'id' | 'name'>) =>
  adminApi<AdminBrand>('/v1/catalog/brands', {
    method: 'POST',
    body: JSON.stringify(brand),
  })

export const updateAdminBrand = (id: string, name: string) =>
  adminApi<AdminBrand>(`/v1/catalog/brands/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })

export const deleteAdminBrand = (id: string) =>
  adminApi<void>(`/v1/catalog/brands/${encodeURIComponent(id)}`, { method: 'DELETE' })

export type AdminConfigKey =
  | 'promotions'
  | 'loyalty-tiers'
  | 'shipping-methods'
  | 'payment-methods'
  | 'catalog-categories'
  | 'collections'
  | 'store-settings'
  | 'content-links'
  | 'samples'
  | 'header-banners'
  | 'stock-low-threshold'

export interface AdminConfig<T> {
  value: T | null
  updatedAt: string | null
}

export const fetchAdminConfig = <T>(key: AdminConfigKey) =>
  adminApi<AdminConfig<T>>(`/v1/catalog/admin-config/${key}`)

export const saveAdminConfig = <T>(key: AdminConfigKey, value: T) =>
  adminApi<AdminConfig<T>>(`/v1/catalog/admin-config/${key}`, {
    method: 'PUT',
    body: JSON.stringify({ value }),
  })

export const resetAdminConfig = (key: AdminConfigKey) =>
  adminApi<void>(`/v1/catalog/admin-config/${key}`, { method: 'DELETE' })

/* ------------------------------------------------------------------ */
/* Clientes                                                            */
/* ------------------------------------------------------------------ */

export type CustomerStatus = 'actif' | 'bloque' | 'anonymise'

/** Clés de tri de la liste. Le serveur refuse toute autre valeur. */
export type CustomerSort = 'recent' | 'ancien' | 'depense' | 'commandes' | 'nom'

export interface AdminCustomer {
  id: string
  email: string
  firstName: string
  lastName: string
  phone: string
  createdAt: string
  updatedAt?: string
  status: CustomerStatus
  statusReason?: string
  statusChangedAt?: string
  newsletter: boolean
  sms: boolean
  hasAccount: boolean
  tags: string[]
  orders: number
  /** Sommes des commandes payées, séparées par devise pour éviter les additions trompeuses. */
  spent: number
  nonCancelledOrders: number
  lastNonCancelledOrderAt?: string
  spendingByCurrency: CustomerSpending[]
  lastOrderAt?: string
  /** Motif pour lequel on n’écrit plus à cette adresse. Vide si l’envoi est ouvert. */
  suppressed?: string
}

export interface CustomerSpending {
  currency: string
  spent: number
  paidOrders: number
}

export type CustomerSegment = 'nouveau' | 'recurrent' | 'vip' | 'inactif'

export interface CustomerNote {
  id: string
  author: string
  body: string
  createdAt: string
}

export interface CustomerOrderLine {
  id: string
  number: string
  status: string
  pricingStatus: string
  paid: boolean
  total: number
  currency: string
  placedAt: string
}

export interface CustomerReviewLine {
  id: string
  productId: string
  rating: number
  title: string
  status: string
  createdAt: string
}

export interface CustomerEmailLine {
  id: string
  template: string
  subject: string
  status: string
  attempts: number
  lastError?: string
  createdAt: string
}

export interface CustomerSessionLine {
  createdAt: string
  expiresAt: string
}

export interface CustomerAuditLine {
  id: string
  actor: string
  action: string
  payload: unknown
  createdAt: string
}

export interface CustomerDetail extends AdminCustomer {
  notes: CustomerNote[]
  orderLog: CustomerOrderLine[]
  reviews: CustomerReviewLine[]
  emails: CustomerEmailLine[]
  sessions: CustomerSessionLine[]
  audit: CustomerAuditLine[]
}

export interface CustomerFilters {
  limit?: number
  offset?: number
  search?: string
  statut?: CustomerStatus | ''
  etiquette?: string
  segment?: CustomerSegment | ''
  tri?: CustomerSort
}

/**
 * Paramètres de la liste.
 *
 * Les filtres vides sont omis plutôt qu’envoyés à blanc : le serveur refuse
 * un `statut` qu’il ne connaît pas, et une chaîne vide n’est pas un statut.
 */
function customerQuery(filters: CustomerFilters, format?: 'csv'): string {
  const { limit = 25, offset = 0, search = '', statut = '', etiquette = '', segment = '', tri = 'recent' } = filters
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset), q: search, tri })
  if (statut) params.set('statut', statut)
  if (etiquette) params.set('etiquette', etiquette)
  if (segment) params.set('segment', segment)
  if (format) params.set('format', format)
  return `/v1/customers?${params.toString()}`
}

export interface AdminCustomerPage {
  items: AdminCustomer[]
  total: number
  limit: number
  offset: number
  /** Les étiquettes en usage dans la base, pour alimenter le filtre. */
  tags: string[]
}

export const fetchAdminCustomers = (filters: CustomerFilters = {}) =>
  adminApi<AdminCustomerPage>(customerQuery(filters))

/**
 * Export CSV de la sélection entière, pas de la page affichée : le serveur
 * ignore la pagination quand `format=csv`.
 */
export const exportAdminCustomersCsv = (filters: CustomerFilters = {}) =>
  downloadAdminFile(customerQuery(filters, 'csv'), 'clients.csv')

const customerPath = (id: string, suffix = '') =>
  `/v1/customers/${encodeURIComponent(id)}${suffix}`

export const fetchAdminCustomer = (id: string) =>
  adminApi<CustomerDetail>(customerPath(id))

/**
 * Modification sémantique : un champ absent n’est pas touché. Passer une
 * chaîne vide efface la valeur, ne rien passer la laisse telle quelle.
 */
export const updateAdminCustomer = (
  id: string,
  champs: Partial<Pick<AdminCustomer, 'email' | 'firstName' | 'lastName' | 'phone' | 'newsletter' | 'sms'>>,
) =>
  adminApi<CustomerDetail>(customerPath(id), {
    method: 'PUT',
    body: JSON.stringify(champs),
  })

/** Bloquer exige un motif : c’est lui qu’on relira dans six mois. */
export const setAdminCustomerStatus = (id: string, statut: 'actif' | 'bloque', raison = '') =>
  adminApi<CustomerDetail>(customerPath(id, '/statut'), {
    method: 'POST',
    body: JSON.stringify({ statut, raison }),
  })

export const closeAdminCustomerSessions = (id: string) =>
  adminApi<{ closed: number }>(customerPath(id, '/sessions'), { method: 'DELETE' })

export const addAdminCustomerNote = (id: string, body: string) =>
  adminApi<CustomerNote>(customerPath(id, '/notes'), {
    method: 'POST',
    body: JSON.stringify({ body }),
  })

export const removeAdminCustomerNote = (id: string, noteId: string) =>
  adminApi<void>(customerPath(id, `/notes/${encodeURIComponent(noteId)}`), { method: 'DELETE' })

/** Les étiquettes sont remplacées en bloc, jamais ajoutées une à une. */
export const setAdminCustomerTags = (id: string, etiquettes: string[]) =>
  adminApi<CustomerDetail>(customerPath(id, '/etiquettes'), {
    method: 'PUT',
    body: JSON.stringify({ etiquettes }),
  })

export const reopenAdminCustomerMail = (id: string) =>
  adminApi<CustomerDetail>(customerPath(id, '/suppression'), { method: 'DELETE' })

/**
 * Deux effacements qui ne se valent pas.
 *
 * `anonymiser` vide la personne et garde ses commandes rattachées à une
 * fiche sans nom. `supprimer` fait disparaître la ligne, et le serveur le
 * refuse dès qu’une commande existe : la clé étrangère les détacherait sans
 * les effacer, promettant un effacement qu’il ne réalise pas.
 */
export const deleteAdminCustomer = (id: string, mode: 'anonymiser' | 'supprimer') =>
  adminApi<{ mode: string; id: string; ordersKept?: number }>(
    `${customerPath(id)}?mode=${mode}`,
    { method: 'DELETE' },
  )

/** Export des données détenues sur une personne, notes internes comprises. */
export const exportAdminCustomerData = (id: string, email: string) =>
  downloadAdminFile(customerPath(id, '/donnees'), `donnees-${email.replace('@', '-at-') || id}.json`)

export type OperationResource = 'tickets' | 'returns' | 'campaigns' | 'suppliers' | 'purchase-orders'

export interface OperationRecord {
  id: string
  status: string
  subject: string
  data: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface OperationRecordPage {
  items: OperationRecord[]
  total: number
  limit: number
  offset: number
  statusCounts?: Record<string, number>
}

export const fetchOperationRecords = (
  resource: OperationResource,
  limit = 100,
  offset = 0,
  search = '',
  status = '',
) => {
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    q: search,
  })
  if (status) query.set('status', status)
  return adminApi<OperationRecordPage>(`/v1/operations/${resource}?${query.toString()}`)
}

export interface ReturnHistoryEvent {
  id: string
  actor: string
  action: string
  payload: Record<string, unknown>
  createdAt: string
}

export interface ReturnInternalNote {
  id: string
  author: string
  body: string
  createdAt: string
}

export const fetchReturnHistory = (id: string) =>
  adminApi<{ items: ReturnHistoryEvent[] }>(
    `/v1/operations/returns/${encodeURIComponent(id)}/history`,
  )

export const addReturnInternalNote = (id: string, body: string) =>
  adminApi<ReturnInternalNote>(
    `/v1/operations/returns/${encodeURIComponent(id)}/notes`,
    { method: 'POST', body: JSON.stringify({ body }) },
  )

export function saveOperationRecord(
  resource: OperationResource,
  record: Pick<OperationRecord, 'status' | 'subject' | 'data'>,
  id?: string,
) {
  const path = `/v1/operations/${resource}${id ? `/${encodeURIComponent(id)}` : ''}`
  return adminApi<OperationRecord>(path, {
    method: id ? 'PATCH' : 'POST',
    body: JSON.stringify(record),
  })
}

export interface AdminNotification {
  id: string
  channel: string
  recipient: string
  subject: string
  body: string
  data: unknown
  createdAt: string
  readAt: string | null
}

export interface AdminNotificationPage {
  items: AdminNotification[]
  total: number
  unread: number
  limit: number
  offset: number
}

export const fetchAdminNotifications = (limit = 25, offset = 0) =>
  adminApi<AdminNotificationPage>(`/v1/notifications?limit=${limit}&offset=${offset}`)

export const markAdminNotificationRead = (id: string) =>
  adminApi<{ id: string; readAt: string }>(`/v1/notifications/${encodeURIComponent(id)}`, {
    method: 'PATCH',
  })

/* ------------------------------------------------------------------ */
/* Avis produit                                                        */
/* ------------------------------------------------------------------ */

export type ReviewStatus = 'pending' | 'published' | 'rejected'

export interface AdminReview {
  id: string
  productId: string
  productName: string
  orderNumber: string
  customerEmail: string
  author: string
  rating: number
  title?: string
  body: string
  status: ReviewStatus
  moderationNote?: string
  createdAt: string
  publishedAt?: string
  /** Réponse publique de la maison, affichée sous l’avis sur la boutique. */
  reply?: string
  replyAt?: string
  helpful: number
  /** Photos jointes par l’acheteuse. Toujours un tableau. */
  photos: string[]
}

export interface AdminReviewList {
  items: AdminReview[]
  counts: Record<ReviewStatus, number>
}

export const fetchAdminReviews = (status?: ReviewStatus) =>
  adminApi<AdminReviewList>(`/v1/catalog/reviews${status ? `?status=${status}` : ''}`)

/**
 * Décision de modération.
 *
 * Un refus exige un motif : le serveur le réclame, et pour une bonne
 * raison — c’est ce motif qui permettra de répondre à la cliente qui
 * demandera pourquoi son avis n’est pas en ligne.
 */
export const decideAdminReview = (
  id: string,
  status: ReviewStatus,
  moderationNote = '',
  /**
   * Réponse de la maison. Omise, celle déjà en ligne est conservée ; une
   * chaîne vide l’efface. C’est pour cette distinction que le paramètre
   * peut valoir `undefined` plutôt que de retomber sur `''`.
   */
  reply?: string,
) =>
  adminApi<{ id: string; status: ReviewStatus; from: ReviewStatus }>(`/v1/catalog/reviews/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(reply === undefined ? { status, moderationNote } : { status, moderationNote, reply }),
  })

/* ------------------------------------------------------------------ */
/* Avis boutique                                                       */
/* ------------------------------------------------------------------ */

/**
 * Un avis sur l’achat lui-même, déposé depuis le lien unique envoyé avec
 * le courriel de livraison. Même cycle de relecture que l’avis produit,
 * mais sans produit ni photo : il parle de la commande, pas d’un article.
 */
export interface AdminShopReview {
  id: string
  orderNumber: string
  customerEmail: string
  author: string
  rating: number
  title?: string
  body: string
  status: ReviewStatus
  moderationNote?: string
  createdAt: string
  publishedAt?: string
  reply?: string
  replyAt?: string
}

export interface AdminShopReviewList {
  items: AdminShopReview[]
  counts: Record<ReviewStatus, number>
}

export const fetchAdminShopReviews = (status?: ReviewStatus) =>
  adminApi<AdminShopReviewList>(`/v1/catalog/shop-reviews/moderation${status ? `?status=${status}` : ''}`)

/** Même contrat que {@link decideAdminReview} : `reply` omise conserve l’existante. */
export const decideAdminShopReview = (id: string, status: ReviewStatus, moderationNote = '', reply?: string) =>
  adminApi<{ id: string; status: ReviewStatus; from: ReviewStatus }>(
    `/v1/catalog/shop-reviews/moderation/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(reply === undefined ? { status, moderationNote } : { status, moderationNote, reply }),
    },
  )


export interface MediaDepose {
  nom: string
  url: string
}

/**
 * Dépose des images sur le serveur et rend leurs adresses.
 *
 * Pas d'en-tête Content-Type ici : le navigateur doit poser lui-même la
 * frontière multipart, qu'il est seul à connaître.
 */
/**
 * Adresse affichable d’un média déposé.
 *
 * Le serveur rend des chemins relatifs — « /v1/catalog/media/… ». Lus tels
 * quels par le navigateur, ils désignent le back-office, qui ne sert aucune
 * image : c’est le service catalogue qui les détient. Une adresse déjà
 * absolue est rendue inchangée.
 */
export function urlMedia(chemin: string): string {
  const propre = (chemin ?? '').trim()
  if (propre === '' || /^(https?:)?\/\//i.test(propre) || propre.startsWith('data:')) return propre
  return `${API_BASE_URL}${propre.startsWith('/') ? '' : '/'}${propre}`
}

export async function deposerImages(fichiers: File[]): Promise<MediaDepose[]> {
  const corps = new FormData()
  for (const fichier of fichiers) corps.append('fichiers', fichier)
  const body = await adminApi<{ items: MediaDepose[]; total: number }>('/v1/catalog/media', {
    method: 'POST',
    body: corps,
  })
  return body.items
}

/* ------------------------------------------------------------------ */
/* Prix d'achat et marge                                               */
/* ------------------------------------------------------------------ */

/**
 * Prix d'achat du catalogue.
 *
 * Route distincte de celle des produits, et réservée à une session admin :
 * le catalogue, lui, est public. Le back-office rapproche les deux listes
 * par identifiant.
 */
export const chargerCouts = () =>
  adminApi<{ items: import('./finance').Cout[]; total: number }>('/v1/catalog/costs')

export const chargerReglagesFinance = () =>
  adminApi<{ value: import('./finance').ReglagesFinance | null; updatedAt: string | null }>(
    '/v1/catalog/finance-settings',
  )

export const enregistrerReglagesFinance = (value: import('./finance').ReglagesFinance) =>
  adminApi<{ value: import('./finance').ReglagesFinance }>('/v1/catalog/finance-settings', {
    method: 'PUT',
    body: JSON.stringify({ value }),
  })
