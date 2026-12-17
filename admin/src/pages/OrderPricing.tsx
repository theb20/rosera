import { useState } from 'react'
import { Check } from 'lucide-react'
import { formatPrice } from '../domain/config'
import type { Order } from '../domain/lib/orders'
import Card from '../ui/Card'
import { BTN, INPUT, MUTED } from '../ui/tokens'
import { confirmerTarification } from '../lib/ordersAdmin'

/**
 * Tarification d’une commande.
 *
 * Une commande arrive avec son seul sous-total : le coût de la livraison
 * dépend de l’adresse, et c’est la boutique qui l’arrête. Tant qu’il n’est
 * pas confirmé, aucun montant n’est annoncé à la cliente comme définitif et
 * rien ne peut être encaissé.
 *
 * Confirmer le prix confirme la commande : c’est un seul geste côté
 * serveur — prix arrêté, stock réservé, confirmation chiffrée envoyée.
 *
 * Les prix unitaires ne sont pas modifiables ici, et c’est volontaire : ils
 * viennent du catalogue. Rouvrir cette porte permettrait de facturer un
 * prix qui n’a jamais été affiché.
 */
export default function OrderPricing({
  order,
  onConfirmed,
}: {
  order: Order
  onConfirmed: (order: Order) => void
}) {
  const [livraison, setLivraison] = useState('0')
  const [remise, setRemise] = useState('0')
  const [frais, setFrais] = useState('0')
  const [note, setNote] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState('')

  if (order.pricingStatus !== 'awaiting_confirmation') return null
  if (order.status !== 'en-attente') return null

  const nombre = (valeur: string) => {
    const lu = Number.parseInt(valeur, 10)
    return Number.isFinite(lu) && lu > 0 ? lu : 0
  }
  const total = order.totals.subtotal - nombre(remise) + nombre(livraison) + nombre(frais)
  const remiseExcessive = nombre(remise) > order.totals.subtotal

  const confirmer = async () => {
    setEnvoi(true)
    setErreur('')
    try {
      onConfirmed(
        await confirmerTarification(order.number, {
          shipping: nombre(livraison),
          discount: nombre(remise),
          fee: nombre(frais),
          note: note.trim(),
        }),
      )
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'La confirmation a échoué.')
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <Card
      className="mb-6"
      title="Arrêter le prix et confirmer"
      subtitle="Ce geste réserve le stock et envoie à la cliente la confirmation chiffrée. Il ne se refait pas."
    >
      {erreur && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          {erreur}
        </div>
      )}
      <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        {([
          ['Livraison', livraison, setLivraison, 'Coût réel pour cette adresse.'],
          ['Remise', remise, setRemise, 'Geste commercial, le cas échéant.'],
          ['Frais', frais, setFrais, 'Frais du moyen de paiement.'],
        ] as const).map(([label, valeur, poser, aide]) => (
          <label key={label} className="block">
            <span className={MUTED}>{label}</span>
            <input
              type="number"
              min={0}
              step={100}
              className={`${INPUT} mt-1`}
              value={valeur}
              onChange={(e) => poser(e.target.value)}
            />
            <span className="mt-1 block text-[12px] text-ardoise">{aide}</span>
          </label>
        ))}
      </div>

      <label className="mt-4 block">
        <span className={MUTED}>Mot joint à la confirmation (facultatif)</span>
        <input
          className={`${INPUT} mt-1`}
          maxLength={300}
          value={note}
          placeholder="Livraison offerte au-delà de trois articles."
          onChange={(e) => setNote(e.target.value)}
        />
      </label>

      <dl className="mt-5 flex flex-col divide-y divide-filet-clair border-t border-filet-clair">
        <div className="flex justify-between py-2 text-[13px]">
          <dt className="text-ardoise">Sous-total (prix du catalogue)</dt>
          <dd>{formatPrice(order.totals.subtotal)}</dd>
        </div>
        <div className="flex justify-between py-2 text-[13px]">
          <dt className="text-ardoise">Total à régler</dt>
          <dd className="text-[15px] font-medium">{formatPrice(Math.max(total, 0))}</dd>
        </div>
      </dl>

      {remiseExcessive && (
        <p className="mt-3 text-[13px] text-[#c5221f]">
          La remise dépasse le sous-total. Un total négatif n’est pas une commande.
        </p>
      )}

      <button type="button" className={`${BTN} mt-4`} disabled={envoi || remiseExcessive} onClick={() => void confirmer()}>
        <Check size={15} aria-hidden="true" />
        {envoi ? 'Confirmation…' : 'Confirmer la commande à ce prix'}
      </button>
    </Card>
  )
}
