import { useEffect, useState, type FormEvent } from 'react'
import { adminApi } from '../lib/api'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { FOCUS, MUTED, TD } from '../ui/tokens'

interface AuditEvent {
  id: string
  action: string
  actor: string
  resource: string
  resourceId: string
  data: unknown
  createdAt: string
}

interface AuditPage {
  items: AuditEvent[]
  total: number
  limit: number
  offset: number
}

const PAGE_SIZE = 25

export default function ActivityLog() {
  const [page, setPage] = useState<AuditPage>({ items: [], total: 0, limit: PAGE_SIZE, offset: 0 })
  const [offset, setOffset] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    adminApi<AuditPage>(`/v1/admin/audit?limit=${PAGE_SIZE}&offset=${offset}&q=${encodeURIComponent(search)}`)
      .then((result) => {
        if (active) setPage(result)
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Le journal n’a pas pu être chargé.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [offset, search])

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setOffset(0)
    setSearch(searchInput.trim())
  }

  return (
    <>
      <PageHeader title="Journal d’activité" subtitle="Actions administratives enregistrées dans la base partagée." />
      <SourceNotice source="serveur" fichier="API /v1/admin/audit · SQLite" />
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}

      <form onSubmit={applySearch} className="mb-4 flex gap-2 rounded-lg border border-filet bg-white p-4">
        <label htmlFor="audit-search" className="sr-only">Rechercher dans le journal</label>
        <input id="audit-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Rechercher une action, ressource ou référence" className={`${FOCUS} h-9 min-w-0 flex-1 rounded border border-filet px-3 text-[13px]`} />
        <button type="submit" className={`${FOCUS} rounded bg-noir px-4 text-[13px] font-medium text-white`}>Rechercher</button>
      </form>

      <div className="rounded-lg border border-filet bg-white">
        <Table caption="Journal des actions administratives" columns={['Date', 'Acteur', 'Action', 'Ressource', 'Détails']}>
          {loading && page.items.length === 0 ? (
            <EmptyRow colSpan={5}>Chargement du journal…</EmptyRow>
          ) : page.items.length === 0 ? (
            <EmptyRow colSpan={5}>Aucune action enregistrée pour cette recherche.</EmptyRow>
          ) : page.items.map((event) => (
            <Row key={event.id}>
              <td className={TD}>{new Date(event.createdAt).toLocaleString('fr-FR')}</td>
              <td className={TD}>{event.actor}</td>
              <td className={TD}>{event.action}</td>
              <td className={TD}>{event.resource}{event.resourceId ? ` · ${event.resourceId}` : ''}</td>
              <td className={`${TD} max-w-sm truncate`} title={JSON.stringify(event.data)}>{JSON.stringify(event.data)}</td>
            </Row>
          ))}
        </Table>
        <div className="flex items-center justify-between border-t border-filet px-6 py-3">
          <span className={MUTED}>Affichage {page.total ? offset + 1 : 0}–{Math.min(offset + page.items.length, page.total)} sur {page.total} actions</span>
          <div className="flex gap-2">
            <button type="button" disabled={offset === 0 || loading} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>Précédent</button>
            <button type="button" disabled={offset + PAGE_SIZE >= page.total || loading} onClick={() => setOffset((value) => value + PAGE_SIZE)} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>Suivant</button>
          </div>
        </div>
      </div>
      <p className={`${MUTED} mt-3`}>Le journal consigne actuellement les ajustements de stock. Il ne représente pas encore toutes les actions administratives.</p>
    </>
  )
}
