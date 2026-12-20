import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, ChevronRight, MessageCircle, Printer } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, type Order, type OrderStatus } from '../domain/lib/orders'
import { SAMPLES } from '../domain/data/samples'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { Row } from '../ui/Table'
import { Chip, StatusBadge } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED, TD } from '../ui/tokens'
import { dateLongue } from '../lib/stats'
import { addOrderNote, fetchOrder, fetchOrderNotes, SUITE, setOrderStatus, type OrderInternalNote } from '../lib/ordersAdmin'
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

function whatsAppLink(order: Order): string | null {
  const rawPhone = order.contact.phone.trim()
  let phone = rawPhone.replace(/\D/g, '')
  if (rawPhone.startsWith('00')) phone = phone.slice(2)
  else if (!rawPhone.startsWith('+') && phone.length === 10 && phone.startsWith('0')) phone = `225${phone.slice(1)}`
  if (phone.length < 8 || phone.length > 15) return null
  const name = order.contact.firstName.trim()
  const greeting = name ? `Bonjour ${name}, ` : 'Bonjour, '
  const message = `${greeting}je vous contacte au sujet de votre commande ${order.number}.`
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
}

export default function OrderDetail() {
  const { number = '' } = useParams()
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [notes, setNotes] = useState<OrderInternalNote[]>([])
  const [noteDraft, setNoteDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [noteError, setNoteError] = useState('')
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

  const loadNotes = useCallback(async () => {
    try {
      setNotes(await fetchOrderNotes(number))
      setNoteError('')
    } catch (cause: unknown) {
      setNoteError(cause instanceof Error ? cause.message : 'Les notes internes n’ont pas pu être chargées.')
    }
  }, [number])

  useEffect(() => {
    void loadNotes()
  }, [loadNotes])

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

  const enregistrerNote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!noteDraft.trim()) return
    setSavingNote(true)
    setNoteError('')
    try {
      const created = await addOrderNote(number, noteDraft)
      setNotes((current) => [...current, created])
      setNoteDraft('')
    } catch (cause: unknown) {
      setNoteError(cause instanceof Error ? cause.message : 'La note interne n’a pas pu être enregistrée.')
    } finally {
      setSavingNote(false)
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
            {whatsAppLink(order) && (
              <a href={whatsAppLink(order) ?? undefined} target="_blank" rel="noreferrer" className={BTN_GHOST}>
                <MessageCircle size={15} aria-hidden="true" /> Contacter sur WhatsApp
              </a>
            )}
            <button type="button" onClick={() => window.print()} className={BTN_GHOST}>
              <Printer size={15} aria-hidden="true" /> Imprimer le bon
            </button>
          </div>
        }
      />

      <SourceNotice source="serveur" />

      <section className="order-print hidden" aria-label="Bon de commande imprimable">
        <header className="mb-6 border-b border-black pb-4">
          <p className="text-sm font-semibold tracking-[0.2em]">ROSERA</p>
          <h1 className="mt-2 text-2xl font-semibold">Bon de commande {order.number}</h1>
          <p className="mt-1 text-sm">{dateLongue(order.placedAt)}</p>
        </header>
        <div className="grid grid-cols-2 gap-6 text-sm">
          <section>
            <h2 className="mb-2 font-semibold">Cliente</h2>
            <p>{`${order.contact.firstName} ${order.contact.lastName}`.trim() || '—'}</p>
            <p>{order.contact.email}</p>
            <p>{order.contact.phone}</p>
          </section>
          <section>
            <h2 className="mb-2 font-semibold">Livraison</h2>
            <p>{order.shippingMethod?.label ?? '—'}</p>
            {adresse && <><p>{adresse.address}</p><p>{adresse.city}</p>{adresse.landmark && <p>Repère : {adresse.landmark}</p>}</>}
          </section>
        </div>
        <table className="mt-8 w-full border-collapse text-sm">
          <thead><tr className="border-b border-black text-left"><th className="py-2">Article</th><th>Options</th><th>Qté</th><th>Prix unitaire</th><th>Total</th></tr></thead>
          <tbody>
            {order.items.map((item, index) => (
              <tr key={`${item.productId}-${index}`} className="border-b border-gray-300">
                <td className="py-2">{item.name}</td>
                <td>{[item.variantLabel, item.shade && `Teinte ${item.shade}`, item.engraving && `Gravure ${item.engraving}`].filter(Boolean).join(' · ') || '—'}</td>
                <td>{item.qty}</td>
                <td>{formatPrice(item.unitPrice, order.currency)}</td>
                <td>{formatPrice(item.unitPrice * item.qty, order.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="ml-auto mt-6 w-72 space-y-2 text-sm">
          <div className="flex justify-between"><dt>Sous-total</dt><dd>{formatPrice(order.totals.subtotal, order.currency)}</dd></div>
          {order.totals.discount > 0 && <div className="flex justify-between"><dt>Réduction</dt><dd>−{formatPrice(order.totals.discount, order.currency)}</dd></div>}
          {order.totals.giftWrap > 0 && <div className="flex justify-between"><dt>Emballage cadeau</dt><dd>{formatPrice(order.totals.giftWrap, order.currency)}</dd></div>}
          <div className="flex justify-between"><dt>Livraison</dt><dd>{order.pricingStatus === 'awaiting_confirmation' ? 'À confirmer' : formatPrice(order.totals.shipping, order.currency)}</dd></div>
          <div className="flex justify-between border-t border-black pt-2 font-semibold"><dt>Total {order.pricingStatus === 'awaiting_confirmation' ? 'provisoire' : ''}</dt><dd>{formatPrice(order.totals.total, order.currency)}</dd></div>
        </dl>
      </section>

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

      <Card className="mb-6" title="Notes internes" subtitle="Visibles uniquement dans le back-office; elles ne sont jamais envoyées au client.">
        {noteError && <p role="alert" className="mb-3 text-[13px] text-status-danger-text">{noteError}</p>}
        <form onSubmit={(event) => void enregistrerNote(event)} className="mb-4 flex flex-col gap-2">
          <label htmlFor="order-note" className={MUTED}>Ajouter une note (2 000 caractères maximum)</label>
          <textarea
            id="order-note"
            className={`${INPUT} min-h-24`}
            maxLength={2000}
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
          />
          <button type="submit" disabled={savingNote || !noteDraft.trim()} className={`${BTN} self-start disabled:opacity-50`}>
            {savingNote ? 'Enregistrement…' : 'Ajouter la note'}
          </button>
        </form>
        {notes.length === 0 ? (
          <p className={MUTED}>Aucune note interne.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-filet-clair">
            {notes.map((note) => (
              <li key={note.id} className="py-3 first:pt-0 last:pb-0">
                <p className="whitespace-pre-wrap text-[13px] text-encre">{note.note}</p>
                <p className="mt-1 text-[11px] text-ardoise">{note.author} · {dateLongue(note.createdAt)}</p>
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
