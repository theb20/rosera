import { apiRequest } from './api'
import { getOrderAccessToken, readOrders, type Order } from './orders'

/**
 * Avis produit, côté boutique.
 *
 * Le droit d’écrire ne se décide pas ici : le serveur vérifie la commande,
 * sa livraison, et que le produit en faisait partie. Ce module ne fait que
 * deux choses — préparer ce que le formulaire a besoin de savoir, et
 * transmettre.
 *
 * Ce qui est calculé ici sert à l’affichage, jamais d’autorisation : une
 * acheteuse dont le navigateur a oublié ses commandes peut toujours déposer
 * un avis depuis le suivi de commande, et un visiteur qui forcerait le
 * formulaire se ferait refuser par le serveur.
 */

export interface ProductReview {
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
  /** Nombre de personnes ayant trouvé cet avis utile. */
  helpful: number
  /** Toujours un tableau : le serveur ne renvoie jamais `null`. */
  photos: string[]
}

/** Ordres de tri acceptés par le serveur. Tout autre mot vaut un 400. */
export type ReviewSort = 'recent' | 'utile' | 'meilleur' | 'severe' | 'photos'

export interface ReviewQuery {
  tri?: ReviewSort
  /** Une étoile précise, ou `0` pour ne pas filtrer. */
  note?: number
  avecPhotos?: boolean
  page?: number
  limit?: number
}

export interface ReviewList {
  items: ProductReview[]
  /** Nombre total d’avis publiés sur le produit, filtres ignorés. */
  count: number
  average: number
  /** Combien d’avis par note, sur l’ensemble — pas sur la page affichée. */
  distribution: Record<string, number>
  /** Combien d’avis correspondent au filtre courant. */
  matching: number
  page: number
  hasMore: boolean
}

const DISTRIBUTION_VIDE: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 }

/**
 * Un avis venu du serveur, remis en forme.
 *
 * Les champs optionnels sont normalisés ici plutôt qu’à l’affichage : une
 * page qui doit écrire `avis.photos ?? []` à chaque usage finit toujours
 * par l’oublier quelque part.
 */
function normaliser(brut: Partial<ProductReview> & { id: string }): ProductReview {
  return {
    id: brut.id,
    author: brut.author ?? '',
    rating: typeof brut.rating === 'number' ? brut.rating : 0,
    title: brut.title,
    body: brut.body ?? '',
    createdAt: brut.createdAt ?? '',
    publishedAt: brut.publishedAt,
    reply: brut.reply,
    replyAt: brut.replyAt,
    helpful: typeof brut.helpful === 'number' ? brut.helpful : 0,
    photos: Array.isArray(brut.photos) ? brut.photos : [],
  }
}

export async function fetchReviews(productId: string, query: ReviewQuery = {}): Promise<ReviewList> {
  const parametres = new URLSearchParams()
  if (query.tri && query.tri !== 'recent') parametres.set('tri', query.tri)
  if (query.note) parametres.set('note', String(query.note))
  if (query.avecPhotos) parametres.set('photos', '1')
  if (query.page && query.page > 1) parametres.set('page', String(query.page))
  if (query.limit) parametres.set('limit', String(query.limit))

  const suffixe = parametres.toString() ? `?${parametres}` : ''
  const body = await apiRequest<Partial<ReviewList>>(
    `/v1/catalog/products/${encodeURIComponent(productId)}/reviews${suffixe}`,
  )
  return {
    items: Array.isArray(body.items) ? body.items.map(normaliser) : [],
    count: typeof body.count === 'number' ? body.count : 0,
    average: typeof body.average === 'number' ? body.average : 0,
    distribution: { ...DISTRIBUTION_VIDE, ...(body.distribution ?? {}) },
    matching: typeof body.matching === 'number' ? body.matching : 0,
    page: typeof body.page === 'number' ? body.page : 1,
    hasMore: body.hasMore === true,
  }
}

/**
 * « Cet avis m’a été utile. »
 *
 * Le serveur n’exige aucune preuve : voter n’engage rien. Il empêche
 * seulement de voter deux fois, et répond toujours le compte à jour — y
 * compris quand le vote n’a pas été retenu, pour que la page affiche le
 * nombre réel plutôt qu’un incrément optimiste et faux.
 */
export async function voteReviewHelpful(productId: string, reviewId: string): Promise<number> {
  const reponse = await apiRequest<{ helpful?: number }>(
    `/v1/catalog/products/${encodeURIComponent(productId)}/reviews/${encodeURIComponent(reviewId)}/utile`,
    { method: 'POST' },
  )
  return typeof reponse.helpful === 'number' ? reponse.helpful : 0
}

/**
 * Dépôt des photos qui accompagneront l’avis.
 *
 * Elles partent avant le texte : le formulaire doit pouvoir en montrer
 * l’aperçu, et laisser en retirer une avant l’envoi. Le serveur rend les
 * adresses définitives, seules acceptées ensuite sur l’avis.
 */
export async function uploadReviewPhotos(
  productId: string,
  orderNumber: string,
  fichiers: File[],
): Promise<string[]> {
  const accessToken = getOrderAccessToken(orderNumber)
  if (!accessToken) throw new Error(MESSAGE_COMMANDE_INCONNUE)

  const formulaire = new FormData()
  formulaire.append('orderNumber', orderNumber)
  for (const fichier of fichiers) formulaire.append('photos', fichier)

  try {
    const reponse = await apiRequest<{ photos?: string[] }>(
      `/v1/catalog/products/${encodeURIComponent(productId)}/review-photos`,
      { method: 'POST', headers: { 'X-Order-Access-Token': accessToken }, body: formulaire },
    )
    return Array.isArray(reponse.photos) ? reponse.photos : []
  } catch (error: unknown) {
    throw new Error(messageLisible(error))
  }
}

export interface ReviewDraft {
  orderNumber: string
  author: string
  rating: number
  title: string
  body: string
  /** Adresses rendues par `uploadReviewPhotos`, jamais fabriquées à la main. */
  photos?: string[]
}

/* Message rédigé pour qui vient d’ouvrir la page sur un autre appareil :
   « non autorisé » laisserait sans geste possible. */
const MESSAGE_COMMANDE_INCONNUE =
  'Cette commande n’est pas reconnue sur cet appareil. Retrouvez-la depuis « Suivre ma commande », puis revenez déposer votre avis.'

export interface ReviewReceipt {
  id: string
  status: string
  message: string
}

export async function submitReview(
  productId: string,
  draft: ReviewDraft,
  turnstileToken: string,
): Promise<ReviewReceipt> {
  const accessToken = getOrderAccessToken(draft.orderNumber)
  if (!accessToken) {
    // Message rédigé pour qui vient d’ouvrir la page sur un autre appareil :
    // « non autorisé » laisserait sans geste possible.
    throw new Error(MESSAGE_COMMANDE_INCONNUE)
  }
  try {
    return await apiRequest<ReviewReceipt>(`/v1/catalog/products/${encodeURIComponent(productId)}/reviews`, {
      method: 'POST',
      headers: { 'X-Order-Access-Token': accessToken },
      body: JSON.stringify({
        turnstileToken,
        orderNumber: draft.orderNumber,
        author: draft.author.trim(),
        rating: draft.rating,
        title: draft.title.trim(),
        body: draft.body.trim(),
        photos: draft.photos ?? [],
      }),
    })
  } catch (error: unknown) {
    throw new Error(messageLisible(error))
  }
}

/**
 * Le refus du serveur, dit en français.
 *
 * L’API répond en anglais technique — « reviews are available once the
 * order has been delivered ». Montré tel quel, ce texte ne dit à personne
 * quoi faire, et une erreur inconnue afficherait « API error (500) ».
 */
function messageLisible(error: unknown): string {
  const brut = error instanceof Error ? error.message : ''
  const connus: Array<[RegExp, string]> = [
    [/delivered/i, 'Les avis s’ouvrent une fois la commande livrée.'],
    [/not part of the order/i, 'Ce produit ne figure pas dans la commande choisie.'],
    [/already exists/i, 'Vous avez déjà déposé un avis pour cet achat. Merci !'],
    [/access token/i, 'Cette commande n’a pas pu être vérifiée. Retrouvez-la depuis « Suivre ma commande », puis réessayez.'],
    [/rating must be/i, 'Choisissez une note de une à cinq étoiles.'],
    [/body must be/i, 'Votre texte doit faire entre 20 et 2000 caractères.'],
    [/author name/i, 'Indiquez le nom qui signera votre avis.'],
    [/product not found/i, 'Ce produit n’accepte pas encore les avis.'],
    [/not a JPEG/i, 'Choisissez une image JPEG, PNG, WebP, AVIF ou GIF.'],
    [/larger than 5 MB/i, 'Chaque photo doit peser moins de 5 Mo.'],
    [/photos at most/i, 'Trois photos au maximum par avis.'],
    [/photo address|photo is missing/i, 'Une photo n’a pas pu être jointe. Reprenez-la, puis renvoyez votre avis.'],
  ]
  for (const [motif, message] of connus) if (motif.test(brut)) return message
  return 'Votre avis n’a pas pu être envoyé. Réessayez dans un instant.'
}

/**
 * Les commandes de ce navigateur qui ouvrent le droit d’écrire sur ce
 * produit : livrées, contenant l’article, et dont le jeton d’accès est
 * encore là.
 *
 * Plusieurs commandes peuvent qualifier — on a pu racheter le même parfum.
 * La plus récente est en tête, c’est celle dont on se souvient.
 */
export function eligibleOrders(productId: string): Order[] {
  return readOrders()
    .filter(
      (order) =>
        order.status === 'livree' &&
        order.items.some((line) => line.productId === productId) &&
        getOrderAccessToken(order.number) !== null,
    )
    .sort((a, b) => b.placedAt.localeCompare(a.placedAt))
}

/** Bornes du formulaire, alignées sur celles que le serveur applique. */
export const REVIEW_LIMITS = {
  bodyMin: 20,
  bodyMax: 2000,
  titleMax: 120,
  authorMax: 60,
  photosMax: 3,
  photoOctetsMax: 5 * 1024 * 1024,
} as const

/** Date d’un avis, en toutes lettres : « 14 décembre 2026 ». */
export const reviewDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
