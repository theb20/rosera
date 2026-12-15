import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, ChevronRight } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, findOrder, type Order, type OrderStatus } from '../domain/lib/orders'
import { SAMPLES } from '../domain/data/samples'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { Row } from '../ui/Table'
import { Chip, StatusBadge } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, MUTED, TD } from '../ui/tokens'
import { dateLongue } from '../lib/stats'
import { SUITE, setOrderStatus } from '../lib/ordersAdmin'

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
  const [order, setOrder] = useState<Order | null>(() => findOrder(number))

  const changer = (status: OrderStatus) => {
    setOrderStatus(number, status)
    setOrder(findOrder(number))
  }

  if (!order) {
    return (
      <>
        <PageHeader title="Commande introuvable" subtitle={`Aucune commande ne porte le numéro ${number}.`} />
        <Card>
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
              <button type="button" onClick={() => changer(suivant)} className={BTN}>
                Marquer « {STATUS_LABEL[suivant]} »
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
            {annulable && (
              <button type="button" onClick={() => changer('annulee')} className={BTN_GHOST}>
                <Ban size={15} aria-hidden="true" />
                Annuler
              </button>
            )}
          </div>
        }
      />

      <SourceNotice source="locale" fichier="rosera-commandes" />

      {/*
        Dire ce que le changement de statut fait réellement. Sans cette
        phrase, un gérant cliquerait « Expédiée » en croyant que la cliente
        reçoit un message — et personne ne serait prévenu.
      */}
      <div className="mb-6 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        <strong className="font-medium text-encre">Le changement de statut reste sur ce poste.</strong> Aucun e-mail
        ni SMS n’est envoyé à la cliente, et la boutique consultée depuis un autre appareil n’en saura rien, faute de
        serveur. Prévenez-la par ailleurs.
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
                {order.totals.shipping === 0 ? 'Offerte' : formatPrice(order.totals.shipping)}
              </Ligne>
              {order.totals.fee > 0 && <Ligne label="Frais de paiement">{formatPrice(order.totals.fee)}</Ligne>}
              <Ligne label="Total">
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
                <span className={MUTED}>Non connu — aucun service de paiement n’est branché.</span>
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
