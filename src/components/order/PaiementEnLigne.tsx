import { useState } from 'react'
import { CreditCard } from 'lucide-react'
import { FOCUS, SOLID } from '../cart/tokens'
import { formatPrice } from '../../config'
import { paymentIdempotencyKey, startOnlinePayment, type Order } from '../../lib/orders'

/**
 * Payer une commande en ligne.
 *
 * Ce bloc n’apparaît qu’une fois le prix arrêté par la boutique, et c’est la
 * seule place qui ait un sens : les prix des produits viennent du catalogue,
 * mais les frais de livraison dépendent de l’adresse et c’est la gérante qui
 * les fixe. Avant cela, le montant affiché serait incomplet, et faire payer
 * un montant incomplet reviendrait à demander deux fois.
 *
 * Trois choses que ce composant ne fait pas, délibérément :
 *
 *   - il ne demande aucune donnée de carte, ici ni ailleurs. La cliente part
 *     sur la page de GeniusPay, qui couvre Wave, Orange Money et MTN ;
 *   - il ne reposte jamais après un échec réseau. GeniusPay ne connaît
 *     aucune idempotence : un second envoi, c’est un second débit possible.
 *     On renvoie vers la page, et le serveur retrouve la tentative ;
 *   - il n’annonce jamais qu’un paiement est reçu. Seule la boutique le sait,
 *     après vérification auprès du prestataire. Le retour de la cliente sur
 *     une page de succès ne prouve rien.
 */
export default function PaiementEnLigne({
  order,
  accessToken,
}: {
  order: Order
  accessToken: string | null
}) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState('')

  const regle = order.paymentStatus === 'paid' || order.paymentStatus === 'refunded'
  const prixArrete = order.pricingStatus === 'confirmed'
  const especes = order.paymentMethod?.id === 'especes'
  // Sans passerelle configurée côté serveur, il n'y a pas de bouton du tout.
  // Un bouton qui échoue à tous les coups se lit comme une boutique cassée :
  // la cliente ne peut pas deviner qu'il ne manque qu'une clé, et elle
  // abandonne au lieu d'attendre l'appel de la gérante.
  const passerelleBranchee = order.onlinePaymentAvailable === true
  if (!prixArrete || regle || especes || !accessToken || !passerelleBranchee) return null

  const solde = order.paymentStatus === 'partial'

  async function payer() {
    setErreur('')
    setEnvoi(true)
    try {
      const paiement = await startOnlinePayment(
        order.number,
        accessToken as string,
        paymentIdempotencyKey(order.number, order.totals.total),
        order.paymentMethod?.id,
      )
      if (!paiement.checkoutUrl) {
        setErreur('Le prestataire n’a pas renvoyé de page de paiement. Réessayez dans un instant.')
        setEnvoi(false)
        return
      }
      // On quitte le site : pas de setEnvoi(false), la page disparaît.
      window.location.assign(paiement.checkoutUrl)
    } catch (cause: unknown) {
      setErreur(messageDErreur(cause))
      setEnvoi(false)
    }
  }

  return (
    <section
      aria-labelledby="payer-en-ligne"
      className="mt-5 rounded-lg border border-[#ebebee] bg-white px-5 py-5"
    >
      <h2 id="payer-en-ligne" className="flex items-center gap-2.5 text-[17px] font-bold text-black">
        <span aria-hidden="true" className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-carte-gris">
          <CreditCard size={16} strokeWidth={1.8} />
        </span>
        {solde ? 'Régler le solde' : 'Payer ma commande'}
      </h2>
      <p className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-texte-gris">
        Le prix est arrêté
        {solde ? '' : ` : ${formatPrice(order.totals.total)}`}. Vous serez redirigée vers la page de paiement sécurisée
        de notre prestataire, où vous choisirez Wave, Orange Money ou MTN Mobile Money. Aucune donnée de carte ne
        transite par ce site.
      </p>
      {erreur && (
        <p role="alert" className="mt-4 rounded-lg border border-[#ebebee] bg-[#f7f5f3] px-4 py-3 text-[13px] leading-relaxed text-texte-gris">
          {erreur}
        </p>
      )}
      <button type="button" onClick={payer} disabled={envoi} className={`${SOLID} mt-5 sm:w-auto ${FOCUS}`}>
        {envoi ? 'Ouverture du paiement…' : solde ? 'Régler le solde' : `Payer ${formatPrice(order.totals.total)}`}
      </button>
      <p className="mt-3 text-[12px] leading-relaxed text-texte-gris">
        Le lien de paiement expire au bout de 24 heures. Si vous le laissez passer, revenez ici : un nouveau sera
        proposé.
      </p>
    </section>
  )
}

/**
 * Traduit un échec en une phrase utile.
 *
 * Les messages du serveur sont en anglais et destinés aux journaux ; les
 * répéter tels quels à la cliente ne l’aiderait pas. On distingue surtout le
 * cas douteux — l’appel est parti sans réponse — où la seule bonne consigne
 * est d’attendre et de revenir, surtout pas de réessayer tout de suite.
 */
function messageDErreur(cause: unknown): string {
  const brut = cause instanceof Error ? cause.message : ''
  if (brut.includes('could not be confirmed')) {
    return (
      'Le paiement n’a pas pu être confirmé. Ne recommencez pas tout de suite : patientez une minute puis ' +
      'rechargez cette page. Si un paiement est passé, il sera retrouvé.'
    )
  }
  if (brut.includes('already settled')) {
    return 'Cette commande est déjà réglée. Rechargez la page pour voir son état à jour.'
  }
  if (brut.includes('minimum')) {
    return 'Le montant est inférieur au minimum accepté en ligne. Contactez la boutique pour régler autrement.'
  }
  if (brut.includes('not available') || brut.includes('misconfigured')) {
    return 'Le paiement en ligne est momentanément indisponible. Contactez la boutique pour régler autrement.'
  }
  if (brut.includes('not confirmed yet')) {
    return 'Le prix de cette commande n’est pas encore arrêté. Vous recevrez un message dès qu’il le sera.'
  }
  if (brut.includes('access token')) {
    return 'Cette commande ne peut pas être payée depuis cet appareil. Ouvrez le lien reçu après votre commande.'
  }
  return 'Le paiement n’a pas pu être ouvert. Réessayez dans un instant, ou contactez la boutique.'
}
