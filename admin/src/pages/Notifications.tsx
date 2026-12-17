import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchAdminNotifications, markAdminNotificationRead, type AdminNotification } from '../lib/api'
import { dateLongue } from '../lib/stats'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { FOCUS, MUTED, TD } from '../ui/tokens'

const PAGE_SIZE = 25

function orderNumber(data: unknown): string | null {
  if (
    typeof data === 'object' &&
    data !== null &&
    'resource' in data &&
    data.resource === 'order' &&
    'resourceId' in data &&
    typeof data.resourceId === 'string'
  ) {
    return data.resourceId
  }
  return null
}

export default function Notifications() {
  const [items, setItems] = useState<AdminNotification[]>([])
  const [total, setTotal] = useState(0)
  const [unread, setUnread] = useState(0)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const page = await fetchAdminNotifications(PAGE_SIZE, offset)
      setItems(page.items)
      setTotal(page.total)
      setUnread(page.unread)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger les notifications.')
    } finally {
      setLoading(false)
    }
  }, [offset])

  useEffect(() => {
    void load()
  }, [load])

  const markRead = async (item: AdminNotification) => {
    setUpdating(item.id)
    setError('')
    try {
      const result = await markAdminNotificationRead(item.id)
      setItems((current) => current.map((notification) =>
        notification.id === item.id ? { ...notification, readAt: result.readAt } : notification,
      ))
      if (!item.readAt) setUnread((current) => Math.max(0, current - 1))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de marquer la notification comme lue.')
    } finally {
      setUpdating('')
    }
  }

  const start = total === 0 ? 0 : offset + 1
  const end = Math.min(offset + PAGE_SIZE, total)

  return (
    <>
      <PageHeader title="Notifications" subtitle="Alertes internes créées à partir des commandes enregistrées." />
      <SourceNotice source="serveur" fichier="API /v1/notifications · SQLite" />
      <p role="note" className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les nouvelles commandes et leurs changements de statut créent des alertes internes. Aucun e-mail ni SMS n’est envoyé : aucun fournisseur de notification n’est configuré.
      </p>
      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Notifications" value={total} hint="Historique conservé sur le serveur" />
        <StatTile label="Non lues" value={unread} hint="Toutes les notifications internes" />
        <StatTile label="État" value="Connecté" hint="Lecture et accusé de lecture serveur" />
      </div>

      <div className="mt-6">
        <Card flush title="Historique" subtitle={`Affichage ${start}–${end} sur ${total}.`}>
          <Table caption="Historique des notifications" columns={['Canal', 'Notification', 'Date', 'État', '']}>
            {items.length === 0 ? (
              <EmptyRow colSpan={5}>{loading ? 'Chargement…' : 'Aucune notification enregistrée.'}</EmptyRow>
            ) : items.map((item) => {
              const number = orderNumber(item.data)
              return (
                <Row key={item.id}>
                  <td className={TD}><Chip>{item.channel === 'interne' ? 'Interne' : item.channel || 'Historique'}</Chip></td>
                  <td className={TD}>
                    <span className="block font-medium">{item.subject}</span>
                    <span className={`${MUTED} block whitespace-pre-wrap`}>{item.body || item.recipient || '—'}</span>
                    {number && (
                      <Link to={`/commandes/${number}`} className={`${FOCUS} mt-1 inline-block underline underline-offset-4`}>
                        Voir la commande {number}
                      </Link>
                    )}
                  </td>
                  <td className={TD}>{dateLongue(item.createdAt)}</td>
                  <td className={TD}>{item.readAt ? <Chip>Lu</Chip> : <Chip tone="alerte">Non lue</Chip>}</td>
                  <td className={TD}>
                    {!item.readAt && (
                      <button
                        type="button"
                        disabled={updating === item.id}
                        onClick={() => void markRead(item)}
                        className={`${FOCUS} underline underline-offset-4 disabled:opacity-50`}
                      >
                        {updating === item.id ? 'Mise à jour…' : 'Marquer comme lue'}
                      </button>
                    )}
                  </td>
                </Row>
              )
            })}
          </Table>
          <div className="flex items-center justify-between border-t border-filet px-6 py-3">
            <span className={MUTED}>Page de {PAGE_SIZE} notifications</span>
            <div className="flex gap-2">
              <button type="button" disabled={offset === 0 || loading} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
                Précédent
              </button>
              <button type="button" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset((value) => value + PAGE_SIZE)} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
                Suivant
              </button>
            </div>
          </div>
        </Card>
      </div>
    </>
  )
}
