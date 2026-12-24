import { apiRequest } from './api'

/**
 * Avis sur l’achat, côté boutique.
 *
 * À ne pas confondre avec `reviews.ts`, qui porte les avis produit. Celui-ci
 * parle du déroulement de la commande — délai, emballage, remise du colis —
 * et c’est ce qu’une visiteuse cherche avant un premier achat sur une
 * boutique qu’elle ne connaît pas.
 *
 * Le droit d’écrire ne se décide pas ici. Il tient à un jeton unique, remis
 * par le courrier de livraison et vérifié par le serveur : ce module ne fait
 * que le transmettre.
 */

export interface ShopReview {
  id: string
  author: string
  rating: number
  title?: string
  body: string
  createdAt: string
  publishedAt?: string
  /** Réponse publique de la maison, quand elle en a laissé une. */
  reply?: string
  replyAt?: string
}

export interface ShopReviewSummary {
  /** Moyenne des avis publiés, arrondie au dixième par le serveur. */
  average: number
  count: number
  /** Nombre d’avis par note, de « 1 » à « 5 ». */
  distribution: Record<string, number>
  items: ShopReview[]
}

/** Le vide, quand l’API ne répond pas : une page d’accueil ne tombe pas pour ça. */
export const AUCUN_AVIS: ShopReviewSummary = {
  average: 0,
  count: 0,
  distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
  items: [],
}

/**
 * Les avis publiés et leur note globale.
 *
 * Un seul appel rend les deux : demandés séparément, la moyenne et la liste
 * peuvent naître de deux instants différents, et l’accueil annonce alors
 * « 12 avis » au-dessus de treize témoignages.
 */
export async function fetchShopReviews(limit = 12): Promise<ShopReviewSummary> {
  return apiRequest<ShopReviewSummary>(`/v1/catalog/shop-reviews?limit=${limit}`)
}

/** Motifs pour lesquels un lien d’invitation n’ouvre pas de formulaire. */
export type InvitationRefus = 'lien-invalide' | 'non-livree' | 'deja-donne'

export type InvitationState =
  | { eligible: true; orderNumber: string }
  | { eligible: false; reason: InvitationRefus }

/**
 * L’état du lien unique, avant d’afficher quoi que ce soit.
 *
 * Sans cet appel, la page ne pourrait qu’afficher le formulaire et laisser
 * la cliente écrire trois paragraphes avant d’apprendre que son avis existe
 * déjà. Le serveur répond 200 même pour un refus : le motif est dans le
 * corps, parce qu’un code d’erreur ne distingue pas « lien faux » de « déjà
 * répondu », et que c’est précisément ce que la page doit dire.
 */
export async function fetchInvitation(orderNumber: string, token: string): Promise<InvitationState> {
  return apiRequest<InvitationState>(
    `/v1/catalog/shop-reviews/invitation?commande=${encodeURIComponent(orderNumber)}`,
    { headers: { 'X-Order-Review-Token': token } },
  )
}

export interface ShopReviewDraft {
  orderNumber: string
  author: string
  rating: number
  title?: string
  body: string
  turnstileToken: string
}

export async function submitShopReview(
  draft: ShopReviewDraft,
  token: string,
): Promise<{ id: string; status: string; message: string }> {
  return apiRequest(`/v1/catalog/shop-reviews`, {
    method: 'POST',
    headers: { 'X-Order-Review-Token': token },
    body: JSON.stringify(draft),
  })
}

/** Longueurs imposées par le serveur. Les redire ici évite un aller-retour. */
export const AVIS_CORPS_MIN = 20
export const AVIS_CORPS_MAX = 2000
export const AVIS_TITRE_MAX = 120
export const AVIS_AUTEUR_MAX = 60
