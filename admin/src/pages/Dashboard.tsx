import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowUpRight,
  Clock3,
  Package,
  ShoppingBag,
  Star,
  Users,
} from 'lucide-react'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, type OrderStatus } from '../domain/lib/orders'
import { fetchAdminDashboard } from '../lib/api'
import {
  DASHBOARD_PERIODS,
  dashboardRange,
  resolveDashboardRange,
  type DashboardData,
  type DashboardMoney,
  type DashboardPeriod,
} from '../lib/dashboard'
import Card from '../ui/Card'
import EmptyState from '../ui/EmptyState'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { StatusBadge } from '../ui/Badge'
import { Courbe } from '../ui/charts'
import { BTN_GHOST, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'

const PERIOD_LABELS: Record<DashboardPeriod, string> = {
  today: 'Aujourd’hui',
  '7d': '7 jours',
  '30d': '30 jours',
  month: 'Ce mois',
  custom: 'Personnalisée',
}

const ORDER_STATUSES: Array<{ value: OrderStatus; label: string }> = [
  { value: 'en-attente', label: STATUS_LABEL['en-attente'] },
  { value: 'confirmee', label: STATUS_LABEL.confirmee },
  { value: 'expediee', label: STATUS_LABEL.expediee },
  { value: 'livree', label: STATUS_LABEL.livree },
  { value: 'annulee', label: STATUS_LABEL.annulee },
]

function dateBefore(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

function formatDay(day: string, options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short' }) {
  const [year, month, date] = day.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, date, 12)),
  )
}

function formatMoney(money: DashboardMoney): string {
  if (money.currency === 'XOF' || money.currency === 'EUR') {
    return formatPrice(money.amount, money.currency)
  }
  return `${new Intl.NumberFormat('fr-FR').format(money.amount)} ${money.currency}`
}

function formatMoneyList(amounts: DashboardMoney[]): string {
  return amounts.length ? amounts.map(formatMoney).join(' · ') : formatPrice(0)
}

function formatPercent(current: number, previous: number): string | null {
  if (previous === 0) return null
  const change = ((current - previous) / Math.abs(previous)) * 100
  const value = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(Math.abs(change))
  return `${change >= 0 ? '+' : '−'}${value} %`
}

function moneyComparison(current: DashboardMoney[], previous: DashboardMoney[]): string {
  const currencies = [...new Set([...current, ...previous].map((item) => item.currency))]
  if (!currencies.length) return 'Pas de base de comparaison'
  return currencies
    .map((currency) => {
      const currentAmount = current.find((item) => item.currency === currency)?.amount ?? 0
      const previousAmount = previous.find((item) => item.currency === currency)?.amount ?? 0
      const change = formatPercent(currentAmount, previousAmount)
      return change ? `${change} ${currency}` : `— ${currency} (référence nulle)`
    })
    .join(' · ')
}

function comparisonHint(current: number, previous: number): string {
  const change = formatPercent(current, previous)
  return change ? `${change} vs période précédente` : 'Pas de base de comparaison positive'
}

function moneyHint(current: DashboardMoney[], previous: DashboardMoney[]): string {
  return `${moneyComparison(current, previous)} vs période précédente`
}

function dateRangeLabel(from: string, toExclusive: string): string {
  const to = dateBefore(toExclusive)
  return from === to ? formatDay(from, { day: 'numeric', month: 'long', year: 'numeric' }) :
    `Du ${formatDay(from, { day: 'numeric', month: 'long', year: 'numeric' })} au ${formatDay(to, { day: 'numeric', month: 'long', year: 'numeric' })}`
}

function DashboardContents({
  data,
  from,
  to,
}: {
  data: DashboardData
  from: string
  to: string
}) {
  const totalCustomers = data.current.newCustomers + data.current.returningCustomers
  const newCustomerPercent = totalCustomers
    ? (data.current.newCustomers / totalCustomers) * 100
    : 0
  const chartHasData = data.current.orderCount > 0
  const chartPoints = data.series.map((point) => ({
    label: formatDay(point.date),
    valeur: point.orderCount,
    detail: `${point.orderCount} commande${point.orderCount === 1 ? '' : 's'}${
      point.amounts.length ? ` · ${formatMoneyList(point.amounts)}` : ''
    }`,
  }))

  return (
    <>
      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile
          label="Montant commandé"
          value={formatMoneyList(data.current.amountOrdered)}
          hint={
            <span>
              Hors commandes annulées · {moneyHint(data.current.amountOrdered, data.previous.amountOrdered)}
            </span>
          }
          icon={<ShoppingBag size={18} />}
        />
        <StatTile
          label="CA encaissé"
          value={formatMoneyList(data.current.paidNet)}
          hint={
            <span>
              Encaissements moins remboursements constatés · {moneyHint(data.current.paidNet, data.previous.paidNet)}
            </span>
          }
          icon={<ArrowUpRight size={18} />}
        />
        <StatTile
          label="Commandes passées"
          value={data.current.orderCount}
          hint={`Hors annulations · ${comparisonHint(data.current.orderCount, data.previous.orderCount)}`}
          icon={<Package size={18} />}
        />
        <StatTile
          label="Panier moyen commandé"
          value={data.current.orderCount ? formatMoneyList(data.current.averageOrder) : '—'}
          hint={
            data.current.orderCount
              ? `Montant commandé / commandes non annulées · ${moneyHint(data.current.averageOrder, data.previous.averageOrder)}`
              : 'Aucune commande non annulée dans cette période'
          }
          icon={<Users size={18} />}
        />
      </div>

      <div className="mt-6 grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <Card
          className="col-span-2 max-xl:col-span-1"
          title="Commandes par jour"
          subtitle="Commandes non annulées; le survol indique également leur montant par devise."
          action={<span className={MUTED}>{dateRangeLabel(from, to)}</span>}
        >
          {chartHasData ? (
            <Courbe
              points={chartPoints}
              format={(value) => `${new Intl.NumberFormat('fr-FR').format(value)} commande${value === 1 ? '' : 's'}`}
              formatAxe={(value) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)}
              titreSerie="Commandes"
              labelFin={formatDay(dateBefore(to))}
            />
          ) : (
            <EmptyState
              title="Aucune commande sur cette période"
              description="La courbe apparaîtra dès qu’une commande non annulée sera enregistrée."
              icon={<ShoppingBag size={22} />}
            />
          )}
        </Card>

        <Card title="Commandes par statut" subtitle="Toutes périodes confondues.">
          <ul className="flex flex-col gap-3">
            {ORDER_STATUSES.map(({ value, label }) => (
              <li key={value} className="flex items-center justify-between gap-3">
                <StatusBadge status={value} label={label} />
                <span className="text-[15px] tabular-nums text-encre">{data.statusCounts[value] ?? 0}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <Card
          title="Stock à surveiller"
          subtitle={`${data.outOfStockCount} en rupture · ${data.lowStockCount} avec 1 à 5 unités`}
          action={<Link to="/stock" className={BTN_GHOST}>Gérer le stock</Link>}
        >
          {data.lowStock.length === 0 ? (
            <EmptyState
              title="Aucune alerte de stock"
              description={
                data.trackedProducts
                  ? `Aucune alerte parmi les ${data.trackedProducts} références suivies. Un stock non renseigné reste inconnu, pas égal à zéro.`
                  : 'Aucune référence avec une quantité de stock renseignée.'
              }
              icon={<Package size={22} />}
            />
          ) : (
            <ul className="divide-y divide-filet-clair">
              {data.lowStock.map((product) => (
                <li key={product.productId} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <Link to={`/produits/${encodeURIComponent(product.productId)}`} className="min-w-0 truncate text-[13px] font-medium text-encre underline-offset-4 hover:underline">
                    {product.name}
                  </Link>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    product.stock === 0
                      ? 'bg-status-danger text-status-danger-text'
                      : 'bg-status-warning text-status-warning-text'
                  }`}>
                    {product.stock === 0 ? 'Rupture' : `${product.stock} unité${product.stock === 1 ? '' : 's'}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Paniers abandonnés"
          subtitle="Paniers actifs sans activité depuis au moins 24 h."
          action={<Link to="/paniers-abandonnes" className={BTN_GHOST}>Voir la liste</Link>}
        >
          <div className="flex items-center gap-4">
            <span className="font-display text-4xl tabular-nums text-encre">{data.abandonedCartCount}</span>
            <p className={MUTED}>
              {data.abandonedCartCount
                ? 'panier(s) inactif(s), sans coordonnées client ni relance configurée.'
                : 'Aucun panier ne remplit actuellement le critère d’inactivité.'}
            </p>
          </div>
        </Card>

        <Card title="Nouveaux & récurrents" subtitle="Clients ayant passé au moins une commande non annulée sur la période.">
          {totalCustomers === 0 ? (
            <EmptyState
              title="Aucun client actif sur cette période"
              description="Les clients seront classés après leur première commande non annulée."
              icon={<Users size={22} />}
            />
          ) : (
            <>
              <div
                className="flex h-3 overflow-hidden rounded-full bg-surface-muted"
                role="img"
                aria-label={`${data.current.newCustomers} nouveaux clients et ${data.current.returningCustomers} clients récurrents`}
              >
                <span className="bg-accent" style={{ width: `${newCustomerPercent}%` }} />
                <span className="bg-status-info-text" style={{ width: `${100 - newCustomerPercent}%` }} />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[11px] text-ardoise">Nouveaux</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-encre">{data.current.newCustomers}</p>
                </div>
                <div>
                  <p className="text-[11px] text-ardoise">Récurrents</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-encre">{data.current.returningCustomers}</p>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card
          title="Avis récents"
          subtitle="Derniers avis reçus, quel que soit leur statut."
          action={<Link to="/avis" className={BTN_GHOST}>Modérer</Link>}
        >
          {data.recentReviews.length === 0 ? (
            <EmptyState title="Aucun avis récent" description="Les avis publiés ou à modérer apparaîtront ici." />
          ) : (
            <ul className="divide-y divide-filet-clair">
              {data.recentReviews.map((review) => (
                <li key={review.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <Star size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-accent" fill="currentColor" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-encre">
                      {review.productName || review.productId}
                    </p>
                    <p className="mt-0.5 truncate text-[12px] text-ardoise">
                      {review.author} · {review.rating}/5{review.title ? ` · ${review.title}` : ''}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-medium ${
                    review.status === 'pending'
                      ? 'bg-status-warning text-status-warning-text'
                      : review.status === 'published'
                        ? 'bg-status-success text-status-success-text'
                        : 'bg-status-danger text-status-danger-text'
                  }`}>
                    {review.status === 'pending' ? 'À modérer' : review.status === 'published' ? 'Publié' : 'Refusé'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="À confirmer depuis plus de 24 h"
          subtitle={`${data.oldPendingCount} commande${data.oldPendingCount === 1 ? '' : 's'} encore en attente.`}
          action={<Link to="/commandes?statut=en-attente" className={BTN_GHOST}>Voir les commandes</Link>}
        >
          {data.oldPendingOrders.length === 0 ? (
            <EmptyState
              title="Aucune alerte"
              description="Aucune commande en attente n’a dépassé le délai de 24 heures."
              icon={<Clock3 size={22} />}
            />
          ) : (
            <ul className="divide-y divide-filet-clair">
              {data.oldPendingOrders.map((order) => (
                <li key={order.number} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <Link to={`/commandes/${encodeURIComponent(order.number)}`} className="text-[13px] font-medium text-encre underline-offset-4 hover:underline">
                      {order.number}
                    </Link>
                    <p className="mt-0.5 text-[11px] text-ardoise">Passée le {formatDay(order.placedAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  </div>
                  <span className="shrink-0 text-[12px] font-medium tabular-nums text-encre">
                    {formatMoney({ currency: order.currency, amount: order.total })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card flush title="Dernières commandes" action={<Link to="/commandes" className={BTN_GHOST}>Tout voir</Link>}>
          <Table caption="Les six dernières commandes" columns={['Numéro', 'Client', 'Date', 'Montant', 'Statut']}>
            {data.recentOrders.length === 0 ? (
              <EmptyRow colSpan={5}>Aucune commande n’a encore été passée.</EmptyRow>
            ) : (
              data.recentOrders.map((order) => {
                const status = ORDER_STATUSES.find((entry) => entry.value === order.status)
                return (
                  <Row key={order.number}>
                    <td className={`${TD} whitespace-nowrap`}>
                      <Link to={`/commandes/${encodeURIComponent(order.number)}`} className="font-medium underline-offset-4 hover:underline">
                        {order.number}
                      </Link>
                    </td>
                    <td className={TD}>{`${order.firstName} ${order.lastName}`.trim() || '—'}</td>
                    <td className={TD}>{formatDay(order.placedAt.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                    <td className={TD}>{formatMoney({ currency: order.currency, amount: order.total })}</td>
                    <td className={TD}>
                      {status ? <StatusBadge status={status.value} label={status.label} /> : order.status}
                    </td>
                  </Row>
                )
              })
            )}
          </Table>
        </Card>

        <Card flush title="Meilleures ventes" subtitle="Produits des commandes confirmées et encaissées.">
          <Table caption="Les cinq meilleures ventes" columns={['Produit', 'Unités', 'Montant']}>
            {data.bestSellers.length === 0 ? (
              <EmptyRow colSpan={3}>Aucune vente encaissée à classer pour le moment.</EmptyRow>
            ) : (
              data.bestSellers.map((product) => (
                <Row key={`${product.productId}-${product.currency}`}>
                  <td className={TD}>
                    <Link to={`/produits/${encodeURIComponent(product.productId)}`} className="underline-offset-4 hover:underline">
                      {product.name}
                    </Link>
                  </td>
                  <td className={TD}>{product.quantity}</td>
                  <td className={TD}>{formatMoney({ currency: product.currency, amount: product.revenue })}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>
      </div>
    </>
  )
}

export default function Dashboard() {
  const [searchParams, setSearchParams] = useSearchParams()
  const resolved = useMemo(() => resolveDashboardRange(searchParams), [searchParams])
  const { period, range, warning } = resolved
  const [customFrom, setCustomFrom] = useState(range.from)
  const [customTo, setCustomTo] = useState(dateBefore(range.to))
  const [customWarning, setCustomWarning] = useState('')
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadId, setReloadId] = useState(0)

  useEffect(() => {
    setCustomFrom(range.from)
    setCustomTo(dateBefore(range.to))
  }, [range.from, range.to])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setData(null)
    try {
      const response = await fetchAdminDashboard(range)
      setData(response)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'Le tableau de bord n’a pas pu être chargé.')
    } finally {
      setLoading(false)
    }
  }, [range.from, range.to, range.previousFrom, range.previousTo])

  useEffect(() => {
    void load()
  }, [load, reloadId])

  const changePeriod = (nextPeriod: DashboardPeriod) => {
    const next = new URLSearchParams(searchParams)
    next.set('periode', nextPeriod)
    setCustomWarning('')
    if (nextPeriod === 'custom') {
      const defaultRange = dashboardRange('7d')
      next.set('from', defaultRange.from)
      next.set('to', dateBefore(defaultRange.to))
    } else {
      next.delete('from')
      next.delete('to')
    }
    setSearchParams(next, { replace: true })
  }

  const changeCustomDate = (from: string, to: string) => {
    setCustomFrom(from)
    setCustomTo(to)
    if (!from || !to) {
      setCustomWarning('Choisissez une date de début et une date de fin.')
      return
    }
    try {
      dashboardRange('custom', from, to)
      const next = new URLSearchParams(searchParams)
      next.set('periode', 'custom')
      next.set('from', from)
      next.set('to', to)
      setSearchParams(next, { replace: true })
      setCustomWarning('')
    } catch (cause: unknown) {
      setCustomWarning(cause instanceof Error ? cause.message : 'La période personnalisée est invalide.')
    }
  }

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        subtitle="Commandes, encaissements constatés et alertes opérationnelles, sans données estimées."
      />
      <SourceNotice source="serveur" fichier="API GET /v1/admin/dashboard · SQLite" />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-filet bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Période du tableau de bord">
          <span className="mr-1 text-[12px] font-medium text-ardoise">Période</span>
          {DASHBOARD_PERIODS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={period === option}
              onClick={() => changePeriod(option)}
              className={`${FOCUS} rounded-lg px-3 py-2 text-[12px] font-medium transition-colors ${
                period === option ? 'bg-accent text-accent-foreground' : 'text-encre hover:bg-surface-muted'
              }`}
            >
              {PERIOD_LABELS[option]}
            </button>
          ))}
        </div>
        <p className={MUTED}>{dateRangeLabel(range.from, range.to)}</p>
        {period === 'custom' && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Dates personnalisées">
            <label className="sr-only" htmlFor="dashboard-from">Date de début</label>
            <input
              id="dashboard-from"
              type="date"
              value={customFrom}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(event) => changeCustomDate(event.target.value, customTo)}
              className={`${FOCUS} ${INPUT} w-auto`}
            />
            <span className="text-[12px] text-ardoise">au</span>
            <label className="sr-only" htmlFor="dashboard-to">Date de fin</label>
            <input
              id="dashboard-to"
              type="date"
              value={customTo}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(event) => changeCustomDate(customFrom, event.target.value)}
              className={`${FOCUS} ${INPUT} w-auto`}
            />
          </div>
        )}
      </div>

      {(warning || customWarning) && (
        <p role="alert" className="mb-4 rounded-lg border border-status-warning-text/30 bg-status-warning px-4 py-3 text-[13px] text-status-warning-text">
          {customWarning || warning}
        </p>
      )}
      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-danger-text/30 bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
          <span>Le tableau de bord n’a pas pu être chargé : {error}</span>
          <button type="button" className={`${FOCUS} underline`} onClick={() => setReloadId((value) => value + 1)}>
            Réessayer
          </button>
        </div>
      )}
      {loading && (
        <p role="status" className="rounded-xl border border-filet bg-surface px-5 py-8 text-center text-[13px] text-ardoise">
          Chargement des données du tableau de bord…
        </p>
      )}
      {!loading && !data && !error && (
        <EmptyState title="Aucune donnée disponible" description="L’API n’a pas retourné de données pour cette période." />
      )}
      {!loading && data && <DashboardContents data={data} from={range.from} to={range.to} />}
    </>
  )
}
