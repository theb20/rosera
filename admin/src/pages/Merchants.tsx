import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Check, Eye, LoaderCircle, RefreshCw, Store, UserPlus, X } from 'lucide-react'
import { merchantAdminApi } from '../lib/api'
import { useAdminAccess } from '../lib/adminAccess'

interface MerchantAccount {
  id: string
  email: string
  name: string
  status: 'active' | 'suspended'
  createdAt: string
  lastLoginAt?: string
}

interface Revision {
  id: string
  version: number
  status: string
  createdAt: string
  updatedAt: string
  merchantId: string
  merchantEmail: string
  merchantName: string
}

interface RevisionDetail {
  revision: { id: string; version: number; status: string; reviewNote: string }
  merchant: { id: string; email: string; name: string }
  items: Array<{ id: string; name: string; sku: string; price: number; stock: number }>
}

const labelStatus: Record<string, string> = {
  draft: 'Brouillon',
  submitted: 'Soumis',
  in_review: 'En analyse',
  pending_approval: 'À valider',
  approved: 'Approuvé',
  rejected: 'Rejeté',
  published: 'Publié',
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Une erreur inattendue est survenue.'

export default function Merchants() {
  const session = useAdminAccess()
  const canCreate = session.role === 'proprietaire'
  const canPublish =
    session.role === 'proprietaire' ||
    session.permissions == null ||
    (session.permissions.includes('produits') && session.permissions.includes('contenu'))
  const [accounts, setAccounts] = useState<MerchantAccount[]>([])
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [detail, setDetail] = useState<RevisionDetail | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const [accountResult, revisionResult] = await Promise.all([
        merchantAdminApi<{ items: MerchantAccount[] }>('/v1/admin/merchant-accounts'),
        merchantAdminApi<{ items: Revision[] }>(
          `/v1/admin/merchant-catalogs?limit=100${filter ? `&status=${encodeURIComponent(filter)}` : ''}`,
        ),
      ])
      setAccounts(accountResult.items)
      setRevisions(revisionResult.items)
    } catch (cause) {
      setError(errorText(cause))
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  const createAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await merchantAdminApi('/v1/admin/merchant-accounts', {
        method: 'POST',
        body: JSON.stringify({ email, name, password }),
      })
      setEmail('')
      setName('')
      setPassword('')
      setMessage('Le compte marchand a été créé.')
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const changeAccountStatus = async (account: MerchantAccount) => {
    setBusy(true)
    setError('')
    try {
      await merchantAdminApi(`/v1/admin/merchant-accounts/${encodeURIComponent(account.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: account.status === 'active' ? 'suspended' : 'active' }),
      })
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const openRevision = async (id: string) => {
    setBusy(true)
    setError('')
    try {
      setDetail(await merchantAdminApi<RevisionDetail>(`/v1/admin/merchant-catalogs/${encodeURIComponent(id)}`))
      setReviewNote('')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const transition = async (status: string) => {
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      await merchantAdminApi(
        `/v1/admin/merchant-catalogs/${encodeURIComponent(detail.revision.id)}/transition`,
        { method: 'POST', body: JSON.stringify({ status, note: reviewNote }) },
      )
      setDetail(null)
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const publish = async () => {
    if (!detail) return
    setBusy(true)
    setError('')
    try {
      await merchantAdminApi(
        `/v1/admin/merchant-catalogs/${encodeURIComponent(detail.revision.id)}/publish`,
        { method: 'POST' },
      )
      setMessage('La révision approuvée est publiée dans le catalogue ROSERA.')
      setDetail(null)
      await load()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const nextStatus =
    detail?.revision.status === 'submitted'
      ? 'in_review'
      : detail?.revision.status === 'in_review'
        ? 'pending_approval'
        : detail?.revision.status === 'pending_approval'
          ? 'approved'
          : ''

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[12px] font-medium uppercase tracking-wide text-ardoise">
            <Store size={15} /> Portail marchand
          </div>
          <h1 className="text-[26px] font-semibold text-encre">Marchands</h1>
          <p className="mt-1 text-[13px] text-ardoise">Comptes, brouillons et contrôle des publications.</p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 rounded-md border border-filet bg-white px-3 py-2 text-[13px]">
          <RefreshCw size={15} /> Actualiser
        </button>
      </header>

      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {message && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-800">{message}</p>}

      {canCreate && (
        <form onSubmit={(event) => void createAccount(event)} className="grid gap-3 rounded-lg border border-filet bg-white p-4 md:grid-cols-[1fr_1fr_1fr_auto]">
          <label className="space-y-1 text-[12px] font-medium text-encre">Nom marchand
            <input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded border border-filet px-3 py-2 text-[13px]" />
          </label>
          <label className="space-y-1 text-[12px] font-medium text-encre">Adresse e-mail
            <input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded border border-filet px-3 py-2 text-[13px]" />
          </label>
          <label className="space-y-1 text-[12px] font-medium text-encre">Mot de passe initial
            <input required type="password" minLength={10} maxLength={200} value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded border border-filet px-3 py-2 text-[13px]" />
          </label>
          <button disabled={busy} className="mt-auto inline-flex items-center justify-center gap-2 rounded-md bg-encre px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <UserPlus size={15} />} Créer
          </button>
        </form>
      )}

      <div className="grid gap-6 xl:grid-cols-[0.85fr_1.15fr]">
        <section className="overflow-hidden rounded-lg border border-filet bg-white">
          <div className="border-b border-filet px-4 py-3">
            <h2 className="text-[15px] font-semibold text-encre">Comptes ({accounts.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-surface text-ardoise"><tr><th className="px-4 py-2">Marchand</th><th className="px-4 py-2">État</th>{canCreate && <th className="px-4 py-2"></th>}</tr></thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.id} className="border-t border-filet-clair">
                    <td className="px-4 py-3"><strong className="block text-encre">{account.name}</strong><span className="text-ardoise">{account.email}</span></td>
                    <td className="px-4 py-3">{account.status === 'active' ? 'Actif' : 'Suspendu'}</td>
                    {canCreate && <td className="px-4 py-3 text-right"><button type="button" disabled={busy} onClick={() => void changeAccountStatus(account)} className="rounded border border-filet px-2 py-1">{account.status === 'active' ? 'Suspendre' : 'Réactiver'}</button></td>}
                  </tr>
                ))}
                {accounts.length === 0 && <tr><td colSpan={canCreate ? 3 : 2} className="px-4 py-8 text-center text-ardoise">Aucun compte marchand.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-lg border border-filet bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-filet px-4 py-3">
            <h2 className="text-[15px] font-semibold text-encre">Révisions à contrôler</h2>
            <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded border border-filet px-2 py-1 text-[12px]">
              <option value="">Tous les statuts</option>
              <option value="submitted">Soumis</option><option value="in_review">En analyse</option>
              <option value="pending_approval">À valider</option><option value="approved">Approuvés</option>
              <option value="rejected">Rejetés</option><option value="published">Publiés</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-surface text-ardoise"><tr><th className="px-4 py-2">Marchand</th><th className="px-4 py-2">Version</th><th className="px-4 py-2">Statut</th><th></th></tr></thead>
              <tbody>
                {revisions.map((revision) => (
                  <tr key={revision.id} className="border-t border-filet-clair">
                    <td className="px-4 py-3"><strong className="block text-encre">{revision.merchantName}</strong><span className="text-ardoise">{revision.merchantEmail}</span></td>
                    <td className="px-4 py-3">v{revision.version}</td>
                    <td className="px-4 py-3">{labelStatus[revision.status] ?? revision.status}</td>
                    <td className="px-4 py-3 text-right"><button type="button" onClick={() => void openRevision(revision.id)} className="inline-flex items-center gap-1 rounded border border-filet px-2 py-1"><Eye size={14} /> Voir</button></td>
                  </tr>
                ))}
                {revisions.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-ardoise">Aucune révision pour ce filtre.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {detail && (
        <div role="dialog" aria-modal="true" aria-label="Révision marchande" className="fixed inset-0 z-[100] grid place-items-center bg-black/40 p-4">
          <section className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white shadow-xl">
            <header className="flex items-start justify-between border-b border-filet p-5">
              <div><h2 className="text-lg font-semibold text-encre">{detail.merchant.name} — version {detail.revision.version}</h2><p className="text-[13px] text-ardoise">{detail.merchant.email} · {labelStatus[detail.revision.status]}</p></div>
              <button type="button" aria-label="Fermer" onClick={() => setDetail(null)} className="rounded p-1 text-ardoise hover:bg-surface"><X size={18} /></button>
            </header>
            <div className="max-h-[50vh] overflow-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="sticky top-0 bg-surface text-ardoise"><tr><th className="px-4 py-2">Produit</th><th className="px-4 py-2">SKU</th><th className="px-4 py-2">Prix</th><th className="px-4 py-2">Stock</th></tr></thead>
                <tbody>{detail.items.map((item) => <tr key={item.id} className="border-t border-filet-clair"><td className="px-4 py-2">{item.name}</td><td className="px-4 py-2">{item.sku}</td><td className="px-4 py-2">{item.price.toLocaleString('fr-FR')} FCFA</td><td className="px-4 py-2">{item.stock}</td></tr>)}</tbody>
              </table>
            </div>
            {detail.revision.status === 'in_review' || detail.revision.status === 'pending_approval' ? (
              <label className="block space-y-1 p-5 text-[12px] font-medium text-encre">Note de contrôle
                <textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={4000} rows={3} placeholder="Ex. : visuels manquants sur 3 fiches, prix promo supérieur au prix de vente…" className="w-full rounded border border-filet p-2 text-[13px]" />
                <span className="block text-[11px] font-normal text-ardoise">Cette note est affichée telle quelle au marchand dans son portail. Elle est obligatoire pour un rejet.</span>
              </label>
            ) : null}
            <footer className="flex flex-wrap justify-end gap-2 border-t border-filet p-4">
              <button type="button" onClick={() => setDetail(null)} className="rounded border border-filet px-3 py-2 text-[13px]">Fermer</button>
              {nextStatus && <button type="button" disabled={busy} onClick={() => void transition(nextStatus)} className="inline-flex items-center gap-2 rounded bg-encre px-3 py-2 text-[13px] text-white"><Check size={15} /> {nextStatus === 'in_review' ? 'Démarrer l’analyse' : nextStatus === 'pending_approval' ? 'À valider' : 'Approuver'}</button>}
              {(detail.revision.status === 'in_review' || detail.revision.status === 'pending_approval') && <button type="button" disabled={busy || !reviewNote.trim()} onClick={() => void transition('rejected')} className="rounded bg-red-700 px-3 py-2 text-[13px] text-white">Rejeter</button>}
              {detail.revision.status === 'approved' && canPublish && <button type="button" disabled={busy} onClick={() => void publish()} className="rounded bg-emerald-700 px-3 py-2 text-[13px] text-white">Publier sur ROSERA</button>}
            </footer>
          </section>
        </div>
      )}
      <p className="text-[12px] text-ardoise">Les marchands ne peuvent pas accéder aux paramètres d’administration ni publier directement sur la boutique.</p>
    </section>
  )
}
