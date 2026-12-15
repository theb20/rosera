import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { STATUS_LABEL, readOrders, type Order, type OrderStatus } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { StatusBadge } from '../ui/Badge'
import { TD } from '../ui/tokens'
import { dateCourte } from '../lib/stats'
import { matches, useSearch } from '../lib/search'

const FILTRES: Array<{ id: 'tout' | OrderStatus; label: string }> = [
  { id: 'tout', label: 'Toutes' },
  { id: 'en-attente', label: STATUS_LABEL['en-attente'] },
  { id: 'confirmee', label: STATUS_LABEL.confirmee },
  { id: 'expediee', label: STATUS_LABEL.expediee },
  { id: 'livree', label: STATUS_LABEL.livree },
  { id: 'annulee', label: STATUS_LABEL.annulee },
]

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
  const toutes = useMemo<Order[]>(() => readOrders(), [])
  const [filtre, setFiltre] = useState<'tout' | OrderStatus>('tout')
  const { query } = useSearch()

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
      <SourceNotice source="locale" fichier="rosera-commandes" />

      <Onglets actif={filtre} compte={compte} onChange={setFiltre} />

      <Card flush>
        <Table
          caption="Liste des commandes"
          columns={['Numéro', 'Client', 'Date', 'Articles', 'Livraison', 'Paiement', 'Total', 'Statut']}
        >
          {liste.length === 0 ? (
            <EmptyRow colSpan={8}>
              {toutes.length === 0
                ? 'Aucune commande n’a encore été passée depuis ce navigateur.'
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
                <td className={TD}>{formatPrice(o.totals.total)}</td>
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
