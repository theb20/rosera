import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, ChevronRight } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, type Order, type OrderStatus } from '../domain/lib/orders'
import { SAMPLES } from '../domain/data/samples'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { Row } from '../ui/Table'
import { Chip, StatusBadge } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, MUTED, TD } from '../ui/tokens'
import { dateLongue } from '../lib/stats'
import { fetchOrder, SUITE, setOrderStatus } from '../lib/ordersAdmin'
import OrderPricing from './OrderPricing'
import OrderPayments from './OrderPayments'

/** Une ligne « intitulé : valeur », pour les blocs de renseignements. */
function Ligne({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2">
      <dt className="w-[140px] shrink-0 text-[13px] text-ardoise">{label}</dt>
      <dd className="min-w-0 text-[13px] text-encre">{children}</dd>
    </div>
  )
}

export default function OrderDetail() {
  const { number = '' } = useParams()
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState('')

  const loadOrder = useCallback(() => {
    setLoading(true)
    setError('')
    fetchOrder(number)
      .then(setOrder)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Impossible de charger la commande.'))
      .finally(() => setLoading(false))
  }, [number])

  useEffect(() => {
    loadOrder()
  }, [loadOrder])

  const changer = async (status: OrderStatus) => {
    setUpdating(true)
    setError('')
    try {
      setOrder(await setOrderStatus(number, status))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de modifier la commande.')
    } finally {
      setUpdating(false)
    }
  }

  if (loading) {
    return <PageHeader title="Commande" subtitle="Chargement depuis le serveur…" />
  }

  if (!order) {
    return (
      <>
        <PageHeader title={error ? 'Commande indisponible' : 'Commande introuvable'} subtitle={error || `Aucune commande ne porte le numéro ${number}.`} />
        <Card>
          {error && <button type="button" onClick={loadOrder} className={`${BTN} mb-4`}>Réessayer</button>}
          <Link to="/commandes" className={BTN}>
            Revenir aux commandes
          </Link>
        </Card>
      </>
    )
  }

  const suivant = SUITE[order.status]
  const annulable = order.status !== 'annulee' && order.status !== 'livree'
  const adresse = order.shippingAddress

  return (
    <>
      <Link to="/commandes" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Commandes
      </Link>

      <PageHeader
        title={order.number}
        subtitle={dateLongue(order.placedAt)}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={order.status} label={STATUS_LABEL[order.status]} />
            {suivant && (
              <button type="button" disabled={updating} onClick={() => void changer(suivant)} className={BTN}>
                Marquer « {STATUS_LABEL[suivant]} »
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
            {annulable && (
              <button type="button" disabled={updating} onClick={() => void changer('annulee')} className={BTN_GHOST}>
                <Ban size={15} aria-hidden="true" />
                Annuler
              </button>
            )}
          </div>
        }
      />

      <SourceNotice source="serveur" />

      <div className="mb-6 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        <strong className="font-medium text-encre">Les changements sont enregistrés sur le serveur.</strong> La
        confirmation réserve le stock suivi et l’annulation le restitue. Chaque étape prévient la cliente par
        e-mail ; aucun SMS n’est configuré.
      </div>
      {error && (
        <div role="alert" className="mb-6 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          La modification a échoué : {error}
        </div>
      )}
      {order.pricingStatus === 'awaiting_confirmation' && (
        <div className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
          Le serveur a vérifié le prix des produits au catalogue. La livraison et les frais restent à arrêter : le
          total ci-dessous est provisoire, et la cliente n’a reçu aucun montant définitif.
        </div>
      )}
      <OrderPricing order={order} onConfirmed={setOrder} />
      <Card className="mb-6" title="Historique des statuts">
        {order.statusHistory.length === 0 ? (
          <p className={MUTED}>Aucun changement de statut enregistré.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-filet-clair">
            {order.statusHistory.map((event, index) => (
              <li key={`${event.at}-${index}`} className="flex flex-wrap justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <span className="text-[13px] text-encre">
                  {event.from ? `${STATUS_LABEL[event.from]} → ` : ''}
                  {STATUS_LABEL[event.to]}
                  <span className="ml-2 text-ardoise">
                    · {event.actor === 'client' ? 'Demande cliente' : event.actor === 'admin' ? 'Administrateur' : 'Migration'}
                  </span>
                </span>
                <time dateTime={event.at} className="text-[12px] text-ardoise">{dateLongue(event.at)}</time>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <div className="mb-6">
        <OrderPayments order={order} />
      </div>

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <div className="col-span-2 flex flex-col gap-4 max-xl:col-span-1">
          <Card flush title={`Articles (${order.items.reduce((n, l) => n + l.qty, 0)})`}>
            <Table caption="Articles de la commande" columns={['Produit', 'Options', 'Qté', 'Prix unitaire', 'Total']}>
              {order.items.map((l, i) => (
                <Row key={`${l.productId}-${i}`}>
                  <td className={TD}>
                    <Link to={`/produits/${l.productId}`} className="font-medium underline-offset-4 hover:underline">
                      {l.name}
                    </Link>
                    <span className="block text-[12px] text-ardoise">{l.brand}</span>
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {l.variantLabel && <Chip>{l.variantLabel}</Chip>}
                      {l.shade && <Chip>Teinte {l.shade}</Chip>}
                      {l.engraving && <Chip>Gravure « {l.engraving} »</Chip>}
                      {!l.variantLabel && !l.shade && !l.engraving && <span className={MUTED}>—</span>}
                    </div>
                  </td>
                  <td className={TD}>{l.qty}</td>
                  <td className={TD}>{formatPrice(l.unitPrice)}</td>
                  <td className={TD}>{formatPrice(l.unitPrice * l.qty)}</td>
                </Row>
              ))}
            </Table>
          </Card>

          <Card title="Totaux">
            <dl className="flex flex-col divide-y divide-filet-clair">
              <Ligne label="Sous-total">{formatPrice(order.totals.subtotal)}</Ligne>
              {order.totals.discount > 0 && (
                <Ligne label="Réduction">
                  −{formatPrice(order.totals.discount)}
                  {order.promo && <Chip tone="noir">{order.promo}</Chip>}
                </Ligne>
              )}
              {order.totals.giftWrap > 0 && <Ligne label="Emballage cadeau">{formatPrice(order.totals.giftWrap)}</Ligne>}
              <Ligne label="Livraison">
                {order.pricingStatus === 'awaiting_confirmation'
                  ? 'À confirmer'
                  : order.totals.shipping === 0 ? 'Offerte' : formatPrice(order.totals.shipping)}
              </Ligne>
              {order.totals.fee > 0 && <Ligne label="Frais de paiement">{formatPrice(order.totals.fee)}</Ligne>}
              <Ligne label={order.pricingStatus === 'awaiting_confirmation' ? 'Sous-total provisoire' : 'Total'}>
                <strong className="text-[15px]">{formatPrice(order.totals.total)}</strong>
              </Ligne>
              <Ligne label="Points gagnés">{order.totals.points}</Ligne>
            </dl>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Client">
            <dl className="flex flex-col divide-y divide-filet-clair">
              <Ligne label="Nom">{`${order.contact.firstName} ${order.contact.lastName}`.trim() || '—'}</Ligne>
              <Ligne label="E-mail">
                <a href={`mailto:${order.contact.email}`} className="underline underline-offset-4">
                  {order.contact.email}
                </a>
              </Ligne>
              <Ligne label="Téléphone">
                <a href={`tel:${order.contact.phone}`} className="underline underline-offset-4">
                  {order.contact.phone}
                </a>
              </Ligne>
            </dl>
          </Card>

          <Card title="Livraison">
            <dl className="flex flex-col divide-y divide-filet-clair">
              <Ligne label="Mode">{order.shippingMethod?.label ?? '—'}</Ligne>
              {adresse ? (
                <>
                  <Ligne label="Adresse">{adresse.address || '—'}</Ligne>
                  <Ligne label="Ville">{adresse.city || '—'}</Ligne>
                  {adresse.landmark && <Ligne label="Repère">{adresse.landmark}</Ligne>}
                  {adresse.notes && <Ligne label="Précisions">{adresse.notes}</Ligne>}
                </>
              ) : (
                <Ligne label="Adresse">Retrait en boutique — aucune adresse.</Ligne>
              )}
              {order.deliveryWindow && (
                <Ligne label="Fenêtre annoncée">
                  {new Date(order.deliveryWindow[0]).toLocaleDateString('fr-FR')} –{' '}
                  {new Date(order.deliveryWindow[1]).toLocaleDateString('fr-FR')}
                </Ligne>
              )}
            </dl>
          </Card>

          <Card title="Paiement">
            <dl className="flex flex-col divide-y divide-filet-clair">
              <Ligne label="Moyen">{order.paymentMethod?.label ?? '—'}</Ligne>
              <Ligne label="Devise">{order.currency}</Ligne>
              {/*
                Pas de « payée / impayée » : la boutique n’encaisse rien et
                ne reçoit aucune confirmation. Afficher un état de paiement
                qu’on ne connaît pas serait le pire des mensonges sur cet
                écran.
              */}
              <Ligne label="Encaissement">
                <span className={MUTED}>
                  {order.paymentStatus === 'not_configured'
                    ? 'Non configuré — aucun service de paiement n’est branché.'
                    : order.paymentStatus}
                </span>
              </Ligne>
            </dl>
          </Card>

          {(order.samples.length > 0 || order.gift.wrap || order.gift.message) && (
            <Card title="Attentions">
              <dl className="flex flex-col divide-y divide-filet-clair">
                {order.samples.length > 0 && (
                  <Ligne label="Échantillons">
                    {order.samples
                      .map((id) => SAMPLES.find((s) => s.id === id)?.name ?? id)
                      .join(', ')}
                  </Ligne>
                )}
                {order.gift.wrap && <Ligne label="Emballage">Cadeau</Ligne>}
                {order.gift.hidePrices && <Ligne label="Prix">Masqués sur le bon de livraison</Ligne>}
                {order.gift.message && <Ligne label="Message">« {order.gift.message} »</Ligne>}
              </dl>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
