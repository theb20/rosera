/**
 * Point de passage unique des événements de mesure.
 *
 * Les événements portent les noms de la convention e-commerce de Google
 * Analytics 4, et partent vers lui — mais seulement si la visiteuse a accepté
 * la mesure d’audience. Le contrôle est placé ici, au point de passage, et non
 * dans chaque appelant : c’est ce qui garantit qu’aucun événement n’échappe à
 * son choix.
 */
import { allows } from './consent'
import { sendEvent } from './firebaseAnalytics'

export type TrackEvent =
  | 'view_cart'
  | 'add_to_cart'
  | 'remove_from_cart'
  | 'undo_remove_from_cart'
  | 'update_quantity'
  | 'select_sample'
  | 'apply_coupon'
  | 'remove_coupon'
  | 'select_shipping'
  | 'add_gift_options'
  | 'begin_checkout'
  | 'add_shipping_info'
  | 'add_payment_info'
  | 'purchase'

export function track(event: TrackEvent, payload: Record<string, unknown> = {}): void {
  // Le refus de la mesure d’audience arrête tout ici — y compris le jour où
  // une solution sera branchée plus bas. Placer le contrôle au point de
  // passage, et non dans chaque appelant, est ce qui garantit qu’aucun
  // événement n’échappe au choix du visiteur.
  if (!allows('audience')) return

  if (import.meta.env.DEV) {
    // En développement, la console tient lieu de journal : elle montre ce qui
    // partirait, et signale tout de suite un événement qui ne part jamais.
    console.debug('[track]', event, payload)
  }

  // Sans `await` : une mesure n’a pas à retarder l’ajout au panier, et une
  // panne du service de mesure n’a pas à casser l’achat.
  void sendEvent(event, payload).catch(() => {
    /* la mesure est accessoire : son échec reste silencieux */
  })
}
