import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, type Order, type OrderStatus } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { StatusBadge } from '../ui/Badge'
import { TD } from '../ui/tokens'
import { dateCourte } from '../lib/stats'
import { matches, useSearch } from '../lib/search'
import { fetchOrders } from '../lib/ordersAdmin'

const FILTRES: Array<{ id: 'tout' | OrderStatus; label: string }> = [
  { id: 'tout', label: 'Toutes' },
  { id: 'en-attente', label: STATUS_LABEL['en-attente'] },
  { id: 'confirmee', label: STATUS_LABEL.confirmee },
  { id: 'expediee', label: STATUS_LABEL.expediee },
  { id: 'livree', label: STATUS_LABEL.livree },
  { id: 'annulee', label: STATUS_LABEL.annulee },
]

const isOrderStatus = (value: string | null): value is OrderStatus =>
  value !== null && FILTRES.some((option) => option.id === value && option.id !== 'tout')

/** Un filtre par statut, comme les onglets d’une console. */
function Onglets({
  actif,
  compte,
  onChange,
}: {
  actif: string
  compte: Record<string, number>
  onChange: (id: 'tout' | OrderStatus) => void
}) {
  return (
    <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filtrer par statut">
      {FILTRES.map((f) => (
        <button
          key={f.id}
          type="button"
          role="tab"
          aria-selected={actif === f.id}
          onClick={() => onChange(f.id)}
          className={`h-8 rounded-full px-3.5 text-[13px] transition-colors ${
            actif === f.id ? 'bg-noir text-white' : 'border border-filet bg-white text-encre hover:bg-fond'
          }`}
        >
          {f.label}
          <span className={`ml-2 ${actif === f.id ? 'text-white/70' : 'text-ardoise'}`}>{compte[f.id] ?? 0}</span>
        </button>
      ))}
    </div>
  )
}

export default function Orders() {
  const [toutes, setToutes] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchParams, setSearchParams] = useSearchParams()
  const statutURL = searchParams.get('statut')
  const filtre: 'tout' | OrderStatus = isOrderStatus(statutURL) ? statutURL : 'tout'
  const { query } = useSearch()

  useEffect(() => {
    if (statutURL === null || isOrderStatus(statutURL)) return
    const next = new URLSearchParams(searchParams)
    next.delete('statut')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams, statutURL])

  const changeFilter = useCallback(
    (status: 'tout' | OrderStatus) => {
      const next = new URLSearchParams(searchParams)
      if (status === 'tout') next.delete('statut')
      else next.set('statut', status)
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  const loadOrders = useCallback(() => {
    setLoading(true)
    setError('')
    fetchOrders()
      .then(setToutes)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Impossible de charger les commandes.'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    loadOrders()
  }, [loadOrders])

  const compte = useMemo(() => {
    const c: Record<string, number> = { tout: toutes.length }
    for (const o of toutes) c[o.status] = (c[o.status] ?? 0) + 1
    return c
  }, [toutes])

  const liste = toutes.filter(
    (o) =>
      (filtre === 'tout' || o.status === filtre) &&
      matches(`${o.number} ${o.contact.firstName} ${o.contact.lastName} ${o.contact.email}`, query),
  )

  return (
    <>
      <PageHeader
        title="Commandes"
        subtitle={`${toutes.length} commande${toutes.length === 1 ? '' : 's'} enregistrée${toutes.length === 1 ? '' : 's'}.`}
      />
      <SourceNotice source="serveur" />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          Impossible de charger les commandes : {error}{' '}
          <button type="button" className="underline" onClick={loadOrders}>Réessayer</button>
        </div>
      )}

      <Onglets actif={filtre} compte={compte} onChange={changeFilter} />

      <Card flush>
        <Table
          caption="Liste des commandes"
          columns={['Numéro', 'Client', 'Date', 'Articles', 'Livraison', 'Moyen demandé', 'Total provisoire', 'Statut']}
        >
          {liste.length === 0 ? (
            <EmptyRow colSpan={8}>
              {loading
                ? 'Chargement des commandes…'
                : toutes.length === 0
                ? 'Aucune commande n’a encore été enregistrée.'
                : 'Aucune commande ne correspond à ce filtre.'}
            </EmptyRow>
          ) : (
            liste.map((o) => (
              <Row key={o.number}>
                <td className={`${TD} whitespace-nowrap`}>
                  <Link to={`/commandes/${o.number}`} className="font-medium underline-offset-4 hover:underline">
                    {o.number}
                  </Link>
                </td>
                <td className={TD}>
                  <span className="block">{`${o.contact.firstName} ${o.contact.lastName}`.trim() || '—'}</span>
                  <span className="text-[12px] text-ardoise">{o.contact.email}</span>
                </td>
                <td className={TD}>{dateCourte(o.placedAt)}</td>
                <td className={TD}>{o.items.reduce((n, l) => n + l.qty, 0)}</td>
                <td className={TD}>{o.shippingMethod?.label ?? '—'}</td>
                <td className={TD}>{o.paymentMethod?.label ?? '—'}</td>
                <td className={TD}>
                  <span>{formatPrice(o.totals.total)}</span>
                  {o.pricingStatus === 'awaiting_confirmation' && (
                    <span className="block text-[11px] text-ardoise">Total à confirmer</span>
                  )}
                </td>
                <td className={TD}>
                  <StatusBadge status={o.status} label={STATUS_LABEL[o.status]} />
                </td>
              </Row>
            ))
          )}
        </Table>
      </Card>
    </>
  )
}
