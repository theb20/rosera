import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { formatPrice } from '../domain/config'
import { adminApi } from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'

const PAGE_SIZE = 25

interface Expense {
  id: string
  category: string
  description: string
  amount: number
  currency: string
  occurredAt: string
  supplier: string
  invoiceReference: string
  status: 'enregistre' | 'annule'
  createdAt: string
  updatedAt: string
}

interface ExpensePage {
  items: Expense[]
  total: number
  totalAmount: number
  limit: number
  offset: number
}

const emptyPage: ExpensePage = { items: [], total: 0, totalAmount: 0, limit: PAGE_SIZE, offset: 0 }

export default function Accounting() {
  const [page, setPage] = useState(emptyPage)
  const [offset, setOffset] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [occurredAt, setOccurredAt] = useState(new Date().toISOString().slice(0, 10))
  const [supplier, setSupplier] = useState('')
  const [invoiceReference, setInvoiceReference] = useState('')
  const [editingId, setEditingId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await adminApi<ExpensePage>(
        `/v1/operations/expenses?limit=${PAGE_SIZE}&offset=${offset}&q=${encodeURIComponent(search)}`,
      )
      setPage(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les dépenses n’ont pas pu être chargées.')
    } finally {
      setLoading(false)
    }
  }, [offset, search])

  useEffect(() => { void load() }, [load])

  function resetForm() {
    setEditingId('')
    setCategory('')
    setDescription('')
    setAmount('')
    setOccurredAt(new Date().toISOString().slice(0, 10))
    setSupplier('')
    setInvoiceReference('')
  }

  function edit(expense: Expense) {
    setEditingId(expense.id)
    setCategory(expense.category)
    setDescription(expense.description)
    setAmount(String(expense.amount))
    setOccurredAt(expense.occurredAt.slice(0, 10))
    setSupplier(expense.supplier)
    setInvoiceReference(expense.invoiceReference)
    setNotice('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsedAmount = Number(amount)
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1_000_000_000_000) {
      setError('Saisissez un montant entier positif valide.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const current = page.items.find((expense) => expense.id === editingId)
      const body = {
        category: category.trim(),
        description: description.trim(),
        amount: parsedAmount,
        currency: current?.currency ?? 'XOF',
        occurredAt,
        supplier: supplier.trim(),
        invoiceReference: invoiceReference.trim(),
        ...(current?.status === 'annule' ? { status: 'annule' } : {}),
      }
      await adminApi<Expense>(editingId ? `/v1/operations/expenses/${encodeURIComponent(editingId)}` : '/v1/operations/expenses', {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      })
      setNotice(editingId ? 'Dépense mise à jour.' : 'Dépense enregistrée.')
      resetForm()
      if (!editingId && offset > 0) setOffset(0)
      else await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La dépense n’a pas pu être enregistrée.')
    } finally {
      setSaving(false)
    }
  }

  async function cancelExpense(expense: Expense) {
    if (!window.confirm(`Annuler la dépense « ${expense.description} » ?`)) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await adminApi<Expense>(`/v1/operations/expenses/${encodeURIComponent(expense.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: expense.category,
          description: expense.description,
          amount: expense.amount,
          currency: expense.currency,
          occurredAt: expense.occurredAt.slice(0, 10),
          supplier: expense.supplier,
          invoiceReference: expense.invoiceReference,
          status: 'annule',
        }),
      })
      setNotice('Dépense annulée; son historique est conservé.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La dépense n’a pas pu être annulée.')
    } finally {
      setSaving(false)
    }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setOffset(0)
    setSearch(searchInput.trim())
  }

  return (
    <>
      <PageHeader title="Comptabilité" subtitle="Registre des dépenses réelles et références de facture." />
      <SourceNotice source="serveur" fichier="API /v1/operations/expenses · SQLite" />
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <p role="note" className="mb-5 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les dépenses sont saisies et historisées ici. Les revenus ne sont pas déclarés comme encaissés sans confirmation
        d’un prestataire de paiement; les pièces jointes de facture et les écritures comptables certifiées ne sont pas activées.
      </p>

      <div className="mb-6 grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <StatTile label="Dépenses enregistrées" value={formatPrice(page.totalAmount, 'XOF')} hint="Filtre courant; les dépenses annulées sont exclues" />
        <StatTile label="Enregistrements" value={page.total} hint="Dépenses, y compris les annulations conservées" />
      </div>

      <Card title={editingId ? 'Modifier une dépense' : 'Enregistrer une dépense'} subtitle="Les montants sont en francs CFA (XOF).">
        <form onSubmit={save} className="grid grid-cols-2 gap-4 p-5 max-sm:grid-cols-1">
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Catégorie
            <input required maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Montant (XOF)
            <input required type="number" min="1" max="1000000000000" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Description
            <input required maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Date de la dépense
            <input required type="date" value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Fournisseur (facultatif)
            <input maxLength={200} value={supplier} onChange={(event) => setSupplier(event.target.value)} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Référence de facture (facultatif)
            <input maxLength={160} value={invoiceReference} onChange={(event) => setInvoiceReference(event.target.value)} className={INPUT} />
          </label>
          <div className="col-span-2 flex gap-2 max-sm:col-span-1">
            <button type="submit" disabled={saving} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {saving ? 'Enregistrement…' : editingId ? 'Enregistrer les modifications' : 'Créer la dépense'}
            </button>
            {editingId && <button type="button" disabled={saving} onClick={resetForm} className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px]`}>Annuler</button>}
          </div>
        </form>
      </Card>

      <form onSubmit={applySearch} className="my-5 flex gap-2 rounded-lg border border-filet bg-white p-4">
        <label htmlFor="expense-search" className="sr-only">Rechercher une dépense</label>
        <input id="expense-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Rechercher catégorie, fournisseur ou facture" className={`${FOCUS} h-9 min-w-0 flex-1 rounded border border-filet px-3 text-[13px]`} />
        <button type="submit" className={`${FOCUS} rounded bg-noir px-4 text-[13px] font-medium text-white`}>Rechercher</button>
      </form>

      <Card flush title="Historique des dépenses" subtitle={`Affichage ${page.total ? offset + 1 : 0}–${Math.min(offset + page.items.length, page.total)} sur ${page.total}.`}>
        <Table caption="Historique comptable des dépenses" columns={['Date', 'Catégorie', 'Description', 'Montant', 'Statut', '']}>
          {page.items.length === 0 ? (
            <EmptyRow colSpan={6}>{loading ? 'Chargement…' : 'Aucune dépense enregistrée.'}</EmptyRow>
          ) : page.items.map((expense) => (
            <Row key={expense.id}>
              <td className={TD}>{new Date(expense.occurredAt).toLocaleDateString('fr-FR', { timeZone: 'UTC' })}</td>
              <td className={TD}>{expense.category}</td>
              <td className={TD}>
                {expense.description}
                {(expense.supplier || expense.invoiceReference) && <span className={`${MUTED} block`}>{[expense.supplier, expense.invoiceReference].filter(Boolean).join(' · ')}</span>}
              </td>
              <td className={TD}>{expense.currency === 'XOF' ? formatPrice(expense.amount, 'XOF') : `${expense.amount} ${expense.currency}`}</td>
              <td className={TD}><Chip tone={expense.status === 'annule' ? 'alerte' : undefined}>{expense.status}</Chip></td>
              <td className={TD}>
                <div className="flex gap-3">
                  <button type="button" disabled={saving || expense.status === 'annule'} className={`${FOCUS} underline underline-offset-4 disabled:opacity-40`} onClick={() => edit(expense)}>Modifier</button>
                  {expense.status === 'enregistre' && <button type="button" disabled={saving} className={`${FOCUS} underline underline-offset-4 disabled:opacity-40`} onClick={() => void cancelExpense(expense)}>Annuler</button>}
                </div>
              </td>
            </Row>
          ))}
        </Table>
        <div className="flex items-center justify-between border-t border-filet px-6 py-3">
          <span className={MUTED}>Page de {page.limit} dépenses</span>
          <div className="flex gap-2">
            <button type="button" disabled={offset === 0 || loading} onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>Précédent</button>
            <button type="button" disabled={offset + PAGE_SIZE >= page.total || loading} onClick={() => setOffset((value) => value + PAGE_SIZE)} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>Suivant</button>
          </div>
        </div>
      </Card>
    </>
  )
}
