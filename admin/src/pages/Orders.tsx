import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, type Order, type OrderStatus } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { StatusBadge } from '../ui/Badge'
import { BTN, BTN_GHOST, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'
import { dateCourte } from '../lib/stats'
import { useSearch } from '../lib/search'
import { filterOrders } from '../lib/ordersView'
import { fetchOrders, setOrderStatus, SUITE } from '../lib/ordersAdmin'

const STATUTS: OrderStatus[] = ['en-attente', 'confirmee', 'expediee', 'livree', 'annulee']

const FILTRES: Array<{ id: 'tout' | OrderStatus; label: string }> = [
  { id: 'tout', label: 'Toutes' },
  ...STATUTS.map((status) => ({ id: status, label: STATUS_LABEL[status] })),
]

const isOrderStatus = (value: string | null): value is OrderStatus =>
  value !== null && STATUTS.includes(value as OrderStatus)

function OrderCard({
  order,
  busy,
  onStatus,
}: {
  order: Order
  busy: boolean
  onStatus: (order: Order, status: OrderStatus) => void
}) {
  const nextStatus = SUITE[order.status]
  const canCancel = order.status !== 'annulee' && order.status !== 'livree'
  const needsPricing = nextStatus === 'confirmee' && order.pricingStatus !== 'confirmed'

  return (
    <article className="rounded-lg border border-filet bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <Link to={`/commandes/${encodeURIComponent(order.number)}`} className="text-[13px] font-semibold text-encre underline-offset-4 hover:underline">
          {order.number}
        </Link>
        <StatusBadge status={order.status} label={STATUS_LABEL[order.status]} />
      </div>
      <p className="mt-2 truncate text-[12px] text-encre">
        {`${order.contact.firstName} ${order.contact.lastName}`.trim() || 'Client sans nom'}
      </p>
      <p className="mt-1 text-[11px] text-ardoise">
        {dateCourte(order.placedAt)} · {order.shippingAddress?.city || 'Ville non renseignée'}
      </p>
      <p className="mt-2 text-[13px] font-medium tabular-nums text-encre">
        {formatPrice(order.totals.total, order.currency)}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {nextStatus && !needsPricing && (
          <button type="button" className={`${FOCUS} ${BTN_GHOST}`} disabled={busy} onClick={() => onStatus(order, nextStatus)}>
            Marquer « {STATUS_LABEL[nextStatus]} »
          </button>
        )}
        {needsPricing && (
          <Link to={`/commandes/${encodeURIComponent(order.number)}`} className={`${FOCUS} ${BTN_GHOST}`}>
            Arrêter le prix
          </Link>
        )}
        {canCancel && (
          <button type="button" className={`${FOCUS} ${BTN_GHOST}`} disabled={busy} onClick={() => onStatus(order, 'annulee')}>
            Annuler
          </button>
        )}
      </div>
    </article>
  )
}

export default function Orders() {
  const [toutes, setToutes] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [searchParams, setSearchParams] = useSearchParams()
  const { query } = useSearch()
  const statutURL = searchParams.get('statut')
  const filtre: 'tout' | OrderStatus = isOrderStatus(statutURL) ? statutURL : 'tout'
  const ville = searchParams.get('ville') ?? ''
  const dateDebut = searchParams.get('du') ?? ''
  const dateFin = searchParams.get('au') ?? ''
  const vue = searchParams.get('vue') === 'kanban' ? 'kanban' : 'liste'
  const [selected, setSelected] = useState<string[]>([])
  const [bulkStatus, setBulkStatus] = useState<OrderStatus | ''>('')

  const loadOrders = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setToutes(await fetchOrders())
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger les commandes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  const cities = useMemo(
    () => [...new Set(toutes.map((order) => order.shippingAddress?.city.trim()).filter((city): city is string => Boolean(city)))].sort((a, b) => a.localeCompare(b, 'fr')),
    [toutes],
  )
  const compte = useMemo(() => {
    const counts: Record<string, number> = { tout: toutes.length }
    for (const order of toutes) counts[order.status] = (counts[order.status] ?? 0) + 1
    return counts
  }, [toutes])
  const liste = useMemo(
    () => filterOrders(toutes, { status: filtre, city: ville, from: dateDebut, to: dateFin, query }),
    [toutes, filtre, ville, dateDebut, dateFin, query],
  )
  const selectedVisible = liste.filter((order) => selected.includes(order.number))

  const updateQuery = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(key, value)
    else next.delete(key)
    setSearchParams(next, { replace: true })
  }

  const changeStatus = async (order: Order, status: OrderStatus) => {
    if (status === 'annulee' && !window.confirm(`Annuler la commande ${order.number} ?`)) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await setOrderStatus(order.number, status)
      setToutes((current) => current.map((item) => item.number === updated.number ? updated : item))
      setNotice(`${order.number} : ${STATUS_LABEL[status]}.`)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : `Impossible de modifier ${order.number}.`)
    } finally {
      setSaving(false)
    }
  }

  const applyBulkStatus = async () => {
    if (!bulkStatus || selectedVisible.length === 0) return
    if (
      bulkStatus === 'annulee' &&
      !window.confirm(`Annuler ${selectedVisible.length} commande${selectedVisible.length === 1 ? '' : 's'} ?`)
    ) return
    setSaving(true)
    setError('')
    setNotice('')
    const results = await Promise.allSettled(selectedVisible.map((order) => setOrderStatus(order.number, bulkStatus)))
    const updated = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    const failures = results.flatMap((result, index) =>
      result.status === 'rejected'
        ? [`${selectedVisible[index].number} : ${result.reason instanceof Error ? result.reason.message : 'échec'}`]
        : [],
    )
    setToutes((current) => current.map((order) => updated.find((item) => item.number === order.number) ?? order))
    setSelected([])
    setSaving(false)
    if (updated.length) setNotice(`${updated.length} commande${updated.length === 1 ? '' : 's'} mise${updated.length === 1 ? '' : 's'} à jour.`)
    if (failures.length) setError(`Certaines commandes n’ont pas été modifiées : ${failures.join(' · ')}`)
  }

  const selectVisible = (checked: boolean) => {
    setSelected((current) => checked
      ? [...new Set([...current, ...liste.map((order) => order.number)])]
      : current.filter((number) => !liste.some((order) => order.number === number)),
    )
  }

  const allVisibleSelected = liste.length > 0 && liste.every((order) => selected.includes(order.number))

  return (
    <>
      <PageHeader
        title="Commandes"
        subtitle={`${toutes.length} commande${toutes.length === 1 ? '' : 's'} enregistrée${toutes.length === 1 ? '' : 's'}.`}
        action={
          <div className="flex gap-2">
            <button type="button" aria-pressed={vue === 'liste'} className={`${FOCUS} ${vue === 'liste' ? BTN : BTN_GHOST}`} onClick={() => updateQuery('vue', 'liste')}>
              Liste
            </button>
            <button type="button" aria-pressed={vue === 'kanban'} className={`${FOCUS} ${vue === 'kanban' ? BTN : BTN_GHOST}`} onClick={() => updateQuery('vue', 'kanban')}>
              Kanban
            </button>
          </div>
        }
      />
      <SourceNotice source="serveur" />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void loadOrders()}>Réessayer</button>
        </div>
      )}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-5 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="mb-4 grid grid-cols-3 gap-3 rounded-xl border border-filet bg-surface p-4 max-md:grid-cols-1">
        <label className="grid gap-1 text-[12px] font-medium text-encre">
          Ville
          <select aria-label="Filtrer par ville" value={ville} onChange={(event) => updateQuery('ville', event.target.value)} className={`${FOCUS} ${INPUT}`}>
            <option value="">Toutes les villes</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-encre">
          Depuis
          <input aria-label="Date de début" type="date" value={dateDebut} onChange={(event) => updateQuery('du', event.target.value)} className={`${FOCUS} ${INPUT}`} />
        </label>
        <label className="grid gap-1 text-[12px] font-medium text-encre">
          Jusqu’au
          <input aria-label="Date de fin" type="date" value={dateFin} onChange={(event) => updateQuery('au', event.target.value)} className={`${FOCUS} ${INPUT}`} />
        </label>
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filtrer par statut">
        {FILTRES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filtre === option.id}
            onClick={() => updateQuery('statut', option.id === 'tout' ? '' : option.id)}
            className={`${FOCUS} h-8 rounded-full px-3.5 text-[13px] transition-colors ${
              filtre === option.id ? 'bg-encre text-white' : 'border border-filet bg-surface text-encre hover:bg-surface-muted'
            }`}
          >
            {option.label}<span className="ml-2 opacity-70">{compte[option.id] ?? 0}</span>
          </button>
        ))}
      </div>

      {vue === 'liste' ? (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className={MUTED}>{selectedVisible.length} sélectionnée{selectedVisible.length === 1 ? '' : 's'}</span>
            <label className="sr-only" htmlFor="bulk-order-status">Nouveau statut du lot</label>
            <select id="bulk-order-status" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value as OrderStatus | '')} className={`${FOCUS} ${INPUT} w-auto`}>
              <option value="">Choisir un statut…</option>
              {STATUTS.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
            </select>
            <button type="button" disabled={saving || !bulkStatus || !selectedVisible.length} onClick={() => void applyBulkStatus()} className={`${FOCUS} ${BTN_GHOST} disabled:opacity-50`}>
              Appliquer au lot
            </button>
          </div>

          <Card flush>
            <Table caption="Liste des commandes" columns={['Sélection', 'Numéro', 'Client', 'Date', 'Articles', 'Ville', 'Montant', 'Statut']}>
              {liste.length === 0 ? (
                <EmptyRow colSpan={8}>
                  {loading ? 'Chargement des commandes…' : toutes.length === 0 ? 'Aucune commande n’a encore été enregistrée.' : 'Aucune commande ne correspond aux filtres.'}
                </EmptyRow>
              ) : (
                liste.map((order) => (
                    <Row key={order.number}>
                      <td className={TD}>
                        <input
                          type="checkbox"
                          aria-label={`Sélectionner ${order.number}`}
                          checked={selected.includes(order.number)}
                          onChange={(event) => setSelected((current) => event.target.checked
                            ? [...new Set([...current, order.number])]
                            : current.filter((number) => number !== order.number))}
                        />
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <Link to={`/commandes/${encodeURIComponent(order.number)}`} className="font-medium underline-offset-4 hover:underline">{order.number}</Link>
                      </td>
                      <td className={TD}>
                        <span className="block">{`${order.contact.firstName} ${order.contact.lastName}`.trim() || '—'}</span>
                        <span className="text-[12px] text-ardoise">{order.contact.email}</span>
                      </td>
                      <td className={TD}>{dateCourte(order.placedAt)}</td>
                      <td className={TD}>{order.items.reduce((count, item) => count + item.qty, 0)}</td>
                      <td className={TD}>{order.shippingAddress?.city || '—'}</td>
                      <td className={TD}>
                        {formatPrice(order.totals.total, order.currency)}
                        {order.pricingStatus === 'awaiting_confirmation' && <span className="block text-[11px] text-ardoise">Provisoire</span>}
                      </td>
                      <td className={TD}><StatusBadge status={order.status} label={STATUS_LABEL[order.status]} /></td>
                    </Row>
                ))
              )}
            </Table>
            <div className="border-t border-filet-clair p-3">
              <label className="flex items-center gap-2 text-[12px] text-ardoise">
                <input type="checkbox" checked={allVisibleSelected} onChange={(event) => selectVisible(event.target.checked)} />
                Sélectionner toutes les commandes filtrées
              </label>
            </div>
          </Card>
        </>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="grid min-w-[1100px] grid-cols-5 gap-3">
            {STATUTS.map((status) => {
              const orders = liste.filter((order) => order.status === status)
              return (
                <section key={status} aria-label={`${STATUS_LABEL[status]} : ${orders.length}`} className="rounded-xl border border-filet bg-surface-muted p-3">
                  <h2 className="mb-3 flex items-center justify-between text-[13px] font-semibold text-encre">
                    {STATUS_LABEL[status]}<span className="text-[11px] font-normal text-ardoise">{orders.length}</span>
                  </h2>
                  <div className="flex flex-col gap-2">
                    {orders.map((order) => <OrderCard key={order.number} order={order} busy={saving} onStatus={(item, next) => void changeStatus(item, next)} />)}
                    {orders.length === 0 && <p className="py-4 text-center text-[12px] text-ardoise">Aucune commande</p>}
                  </div>
                </section>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
