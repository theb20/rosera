import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { addReturnInternalNote, fetchOperationRecords, fetchReturnHistory, saveOperationRecord, type OperationRecord, type ReturnHistoryEvent } from '../lib/api'
import Card from '../ui/Card'
import EmptyState from '../ui/EmptyState'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, FOCUS, INPUT, MUTED } from '../ui/tokens'

const PAGE_SIZE = 25
const RETURN_STATUSES = ['nouveau', 'analyse', 'retour-autorise', 'colis-recu', 'litige', 'refuse'] as const
type ReturnStatus = (typeof RETURN_STATUSES)[number]

const STATUS_LABEL: Record<ReturnStatus, string> = {
  nouveau: 'Nouvelle demande',
  analyse: 'En analyse',
  'retour-autorise': 'Retour autorisé',
  'colis-recu': 'Colis reçu',
  litige: 'Litige',
  refuse: 'Refusée',
}

const NEXT_STATUSES: Record<ReturnStatus, ReturnStatus[]> = {
  nouveau: ['analyse', 'refuse'],
  analyse: ['retour-autorise', 'litige', 'refuse'],
  'retour-autorise': ['colis-recu', 'litige', 'refuse'],
  'colis-recu': ['litige', 'refuse'],
  litige: ['retour-autorise', 'colis-recu', 'refuse'],
  refuse: [],
}

const REASONS: Record<string, string> = {
  'produit-endommage': 'Produit endommagé',
  'article-manquant': 'Article manquant',
  'erreur-de-commande': 'Erreur de commande',
  'ne-convient-pas': 'Le produit ne convient pas',
  autre: 'Autre motif',
}

const HISTORY_LABEL: Record<string, string> = {
  'return-requested': 'Demande envoyée par la cliente',
  'operation-created': 'Demande enregistrée',
  'operation-updated': 'Dossier mis à jour',
  'return-note-added': 'Note interne ajoutée',
}

function isReturnStatus(value: string): value is ReturnStatus {
  return RETURN_STATUSES.includes(value as ReturnStatus)
}

function dateHeure(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date inconnue' : date.toLocaleString('fr-FR')
}

export default function Returns() {
  const [items, setItems] = useState<OperationRecord[]>([])
  const [total, setTotal] = useState(0)
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({})
  const [offset, setOffset] = useState(0)
  const [statusFilter, setStatusFilter] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [history, setHistory] = useState<ReturnHistoryEvent[]>([])
  const [nextStatus, setNextStatus] = useState<ReturnStatus | ''>('')
  const [noteDraft, setNoteDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingStatus, setSavingStatus] = useState(false)
  const [savingNote, setSavingNote] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const page = await fetchOperationRecords('returns', PAGE_SIZE, offset, search, statusFilter)
      setItems(page.items)
      setTotal(page.total)
      setStatusCounts(page.statusCounts ?? {})
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les demandes de retour n’ont pas pu être chargées.')
    } finally {
      setLoading(false)
    }
  }, [offset, search, statusFilter])

  useEffect(() => {
    void load()
  }, [load])

  const selected = items.find((item) => item.id === selectedId)
  const currentStatus = selected && isReturnStatus(selected.status) ? selected.status : undefined
  const nextOptions = currentStatus ? NEXT_STATUSES[currentStatus] : []
  const pendingCount = (statusCounts.nouveau ?? 0) + (statusCounts.analyse ?? 0)
  const inTransitCount = statusCounts['retour-autorise'] ?? 0
  const receivedCount = statusCounts['colis-recu'] ?? 0
  const disputeCount = (statusCounts.litige ?? 0) + (statusCounts.refuse ?? 0)
  const pageStart = total === 0 ? 0 : offset + 1
  const pageEnd = Math.min(offset + PAGE_SIZE, total)

  useEffect(() => {
    if (!items.some((item) => item.id === selectedId)) {
      setSelectedId(items[0]?.id ?? '')
    }
  }, [items, selectedId])

  useEffect(() => {
    if (!selected) {
      setHistory([])
      setNextStatus('')
      return
    }
    let active = true
    setNextStatus(currentStatus ? (NEXT_STATUSES[currentStatus][0] ?? '') : '')
    fetchReturnHistory(selected.id)
      .then((result) => { if (active) setHistory(result.items) })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'L’historique du retour est indisponible.')
      })
    return () => { active = false }
  }, [selected, currentStatus])

  const historyNotes = useMemo(
    () => history.filter((event) => event.action === 'return-note-added'),
    [history],
  )

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setOffset(0)
    setSearch(searchDraft.trim())
  }

  const updateStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selected || !isReturnStatus(nextStatus)) return
    setSavingStatus(true)
    setError('')
    setNotice('')
    try {
      await saveOperationRecord('returns', {
        subject: selected.subject,
        status: nextStatus,
        data: selected.data,
      }, selected.id)
      setNotice(`Statut mis à jour : ${STATUS_LABEL[nextStatus]}.`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Le statut n’a pas pu être modifié.')
    } finally {
      setSavingStatus(false)
    }
  }

  const addNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selected || !noteDraft.trim()) return
    setSavingNote(true)
    setError('')
    setNotice('')
    let saved = false
    try {
      await addReturnInternalNote(selected.id, noteDraft)
      saved = true
      setNoteDraft('')
      const result = await fetchReturnHistory(selected.id)
      setHistory(result.items)
      setNotice('Note interne ajoutée à l’historique.')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Erreur inconnue.'
      setError(saved
        ? `La note est enregistrée, mais l’historique n’a pas pu être actualisé : ${message}`
        : `La note interne n’a pas pu être enregistrée : ${message}`)
    } finally {
      setSavingNote(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Retours & remboursements"
        subtitle="Examinez les demandes après livraison, suivez le colis et consignez les décisions."
      />
      <SourceNotice source="serveur" fichier="API /v1/operations/returns · SQLite" />

      <p role="note" className="mb-5 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les clientes déposent leur demande depuis le suivi de commande après livraison. Aucune passerelle de paiement n’est configurée : ce module ne déclenche ni ne confirme de remboursement.
      </p>

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-surface px-5 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="À examiner" value={loading ? '…' : pendingCount} hint="Nouvelles demandes et analyses" />
        <StatTile label="Retours autorisés" value={loading ? '…' : inTransitCount} hint="En attente de réception" />
        <StatTile label="Colis reçus" value={loading ? '…' : receivedCount} hint="Remboursement non exécuté" />
        <StatTile label="Litiges / refus" value={loading ? '…' : disputeCount} hint={loading ? 'Chargement des dossiers' : `${statusCounts.litige ?? 0} litige(s) · ${statusCounts.refuse ?? 0} refus`} />
      </div>

      <Card className="mt-5">
        <form onSubmit={applyFilters} className="grid grid-cols-[minmax(0,1fr)_220px_auto] items-end gap-3 max-md:grid-cols-1">
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Rechercher commande, identifiant ou motif
            <input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} className={INPUT} placeholder="RO-… ou produit endommagé" />
          </label>
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Statut
            <select
              value={statusFilter}
              onChange={(event) => { setStatusFilter(event.target.value); setOffset(0) }}
              className={INPUT}
            >
              <option value="">Tous les statuts</option>
              {RETURN_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
            </select>
          </label>
          <button type="submit" className={`${FOCUS} ${BTN}`}>Rechercher</button>
        </form>
      </Card>

      <div className="mt-5 grid grid-cols-[minmax(300px,0.8fr)_minmax(0,1.2fr)] gap-5 max-xl:grid-cols-1">
        <Card flush title="Demandes" subtitle={`${pageStart}–${pageEnd} sur ${total}`}>
          {items.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title={loading ? 'Chargement des demandes' : 'Aucune demande trouvée'}
                description={loading ? 'Les demandes sont chargées depuis le serveur.' : 'Les demandes envoyées par les clientes apparaîtront ici. Elles sont possibles après livraison depuis le suivi de commande.'}
              />
            </div>
          ) : (
            <ul className="divide-y divide-filet-clair">
              {items.map((item) => {
                const status = isReturnStatus(item.status) ? item.status : undefined
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={selectedId === item.id ? 'true' : undefined}
                      onClick={() => setSelectedId(item.id)}
                      className={`w-full px-5 py-4 text-left transition-colors hover:bg-surface-muted ${selectedId === item.id ? 'bg-surface-muted' : ''}`}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-semibold text-encre">{item.subject}</span>
                          <span className={`${MUTED} mt-1 block`}>{dateHeure(item.createdAt)}</span>
                        </span>
                        <Chip>{status ? STATUS_LABEL[status] : item.status}</Chip>
                      </span>
                      <span className={`${MUTED} mt-2 block`}>
                        Commande : {typeof item.data.orderNumber === 'string' ? item.data.orderNumber : '—'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="flex items-center justify-between border-t border-filet px-5 py-3">
            <span className={MUTED}>Page de {PAGE_SIZE}</span>
            <div className="flex gap-2">
              <button type="button" disabled={offset === 0 || loading} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} className={`${FOCUS} ${BTN_GHOST} min-h-8 px-3 text-[12px]`}>
                Précédent
              </button>
              <button type="button" disabled={offset + PAGE_SIZE >= total || loading} onClick={() => setOffset((value) => value + PAGE_SIZE)} className={`${FOCUS} ${BTN_GHOST} min-h-8 px-3 text-[12px]`}>
                Suivant
              </button>
            </div>
          </div>
        </Card>

        <div className="grid content-start gap-5">
          {selected ? (
            <>
              <Card
                title={selected.subject}
                subtitle={`Demande reçue le ${dateHeure(selected.createdAt)}`}
                action={<Chip>{currentStatus ? STATUS_LABEL[currentStatus] : selected.status}</Chip>}
              >
                <dl className="grid gap-2 text-[13px]">
                  <div className="flex flex-wrap gap-2">
                    <dt className={MUTED}>Commande</dt>
                    <dd>
                      {typeof selected.data.orderNumber === 'string' ? (
                        <Link className="underline underline-offset-2" to={`/commandes/${encodeURIComponent(selected.data.orderNumber)}`}>
                          {selected.data.orderNumber}
                        </Link>
                      ) : '—'}
                    </dd>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <dt className={MUTED}>Motif</dt>
                    <dd>{typeof selected.data.reason === 'string' ? REASONS[selected.data.reason] ?? selected.data.reason : 'Non précisé'}</dd>
                  </div>
                  <div className="grid gap-1">
                    <dt className={MUTED}>Message de la cliente</dt>
                    <dd className="whitespace-pre-wrap">{typeof selected.data.message === 'string' && selected.data.message ? selected.data.message : 'Aucune précision fournie.'}</dd>
                  </div>
                </dl>
                {currentStatus && nextOptions.length > 0 && (
                  <form onSubmit={updateStatus} className="mt-5 flex flex-wrap items-end gap-3 border-t border-filet-clair pt-4">
                    <label className="grid min-w-48 flex-1 gap-1.5 text-[12px] font-medium text-encre">
                      Mettre à jour le statut
                      <select value={nextStatus} onChange={(event) => setNextStatus(event.target.value as ReturnStatus)} className={INPUT}>
                        {nextOptions.map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
                      </select>
                    </label>
                    <button type="submit" disabled={savingStatus} className={`${FOCUS} ${BTN}`}>
                      {savingStatus ? 'Enregistrement…' : 'Enregistrer'}
                    </button>
                  </form>
                )}
              </Card>

              <Card title="Notes internes" subtitle="Visible uniquement dans le back-office; aucune note n’est envoyée à la cliente.">
                <form onSubmit={addNote} className="grid gap-3">
                  <label className="grid gap-1.5 text-[12px] font-medium text-encre">
                    Ajouter une note au dossier
                    <textarea
                      required
                      maxLength={2000}
                      rows={3}
                      value={noteDraft}
                      onChange={(event) => setNoteDraft(event.target.value)}
                      className={`${INPUT} resize-y`}
                    />
                  </label>
                  <button type="submit" disabled={savingNote || !noteDraft.trim()} className={`${FOCUS} ${BTN} w-fit`}>
                    {savingNote ? 'Enregistrement…' : 'Ajouter la note'}
                  </button>
                </form>
                {historyNotes.length > 0 && (
                  <ul className="mt-4 grid gap-2 border-t border-filet-clair pt-4">
                    {historyNotes.map((event) => (
                      <li key={event.id} className="rounded-lg bg-surface-muted px-3 py-2 text-[13px]">
                        <span className={`${MUTED} block`}>{dateHeure(event.createdAt)}</span>
                        <span className="mt-1 block whitespace-pre-wrap">{typeof event.payload.body === 'string' ? event.payload.body : 'Note interne'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Historique du dossier">
                {history.length === 0 ? (
                  <p className={MUTED}>Aucun événement enregistré.</p>
                ) : (
                  <ol className="grid gap-3">
                    {history.map((event) => (
                      <li key={event.id} className="border-l-2 border-accent pl-3">
                        <p className="text-[13px] font-medium text-encre">{HISTORY_LABEL[event.action] ?? event.action}</p>
                        <p className={`${MUTED} mt-1`}>{dateHeure(event.createdAt)} · {event.actor}</p>
                        {typeof event.payload.status === 'string' && isReturnStatus(event.payload.status) && (
                          <p className={`${MUTED} mt-1`}>Statut : {STATUS_LABEL[event.payload.status]}</p>
                        )}
                        {typeof event.payload.reason === 'string' && (
                          <p className={`${MUTED} mt-1`}>Motif initial : {REASONS[event.payload.reason] ?? event.payload.reason}</p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </Card>
            </>
          ) : (
            <Card title="Dossier de retour">
              <EmptyState
                title="Sélectionnez une demande"
                description="Choisissez une demande dans la liste pour consulter son motif, modifier son statut et ajouter des notes internes."
              />
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
