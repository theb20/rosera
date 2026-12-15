/**
 * Point de passage unique des événements de mesure.
 *
 * Rien n’est envoyé nulle part : aucune solution d’analyse n’est branchée, et
 * poser un script tiers sans l’avoir choisi serait une décision prise à la
 * place de la maison. Les appels sont donc rassemblés ici, nommés comme le
 * veut la convention e-commerce, et prêts à être réexpédiés le jour venu —
 * en une seule ligne, dans cette fonction.
 */
import { allows } from './consent'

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
  // TODO backend : réexpédier ici vers la solution de mesure retenue.
}
