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
}

export interface ReviewList {
  items: ProductReview[]
  count: number
  average: number
}

export async function fetchReviews(productId: string): Promise<ReviewList> {
  const body = await apiRequest<Partial<ReviewList>>(`/v1/catalog/products/${encodeURIComponent(productId)}/reviews`)
  return {
    items: Array.isArray(body.items) ? body.items : [],
    count: typeof body.count === 'number' ? body.count : 0,
    average: typeof body.average === 'number' ? body.average : 0,
  }
}

export interface ReviewDraft {
  orderNumber: string
  author: string
  rating: number
  title: string
  body: string
}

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
    throw new Error(
      'Cette commande n’est pas reconnue sur cet appareil. Retrouvez-la depuis « Suivre ma commande », puis revenez déposer votre avis.',
    )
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
} as const

/** Date d’un avis, en toutes lettres : « 14 décembre 2026 ». */
export const reviewDate = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
