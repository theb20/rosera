import { useState } from 'react'
import { downloadAdminFile } from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { BTN, FOCUS, MUTED } from '../ui/tokens'

const OPERATION_REPORTS = [
  ['tickets', 'Tickets du service client'],
  ['returns', 'Demandes de retour'],
  ['campaigns', 'Campagnes marketing'],
  ['suppliers', 'Fournisseurs'],
  ['purchase-orders', 'Commandes fournisseurs'],
  ['expenses', 'Dépenses'],
] as const

export default function Reports() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resource, setResource] = useState<(typeof OPERATION_REPORTS)[number][0]>('returns')

  async function exportOrders() {
    setLoading(true)
    setError('')
    setNotice('')
    try {
      await downloadAdminFile('/v1/admin/reports/orders.csv', 'rosera-orders.csv')
      setNotice('Export CSV téléchargé.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'L’export a échoué.')
    } finally {
      setLoading(false)
    }
  }

  async function exportOperations() {
    setLoading(true)
    setError('')
    setNotice('')
    try {
      await downloadAdminFile(
        `/v1/admin/reports/operations.csv?resource=${encodeURIComponent(resource)}`,
        `rosera-${resource}.csv`,
      )
      setNotice('Export CSV téléchargé.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'L’export a échoué.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <PageHeader title="Rapports" subtitle="Exports produits directement depuis les données partagées." />
      <SourceNotice source="serveur" fichier="API /v1/admin/reports · SQLite" />
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}
      <Card title="Commandes" subtitle="Export CSV détaillé, une ligne par article commandé.">
        <div className="flex flex-col gap-4 p-5">
          <p className={MUTED}>
            Le fichier inclut les numéros, statuts, dates, devises, totaux et articles enregistrés. Il distingue les statuts
            de commande et ne présente pas les commandes comme payées lorsqu’aucun paiement n’est confirmé.
          </p>
          <div>
            <button type="button" disabled={loading} onClick={() => void exportOrders()} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {loading ? 'Préparation…' : 'Télécharger les commandes CSV'}
            </button>
          </div>
        </div>
      </Card>
      <div className="mt-6">
        <Card title="Opérations" subtitle="Export des demandes et registres administratifs.">
          <div className="flex flex-wrap items-end gap-3 p-5">
            <label className="flex min-w-[240px] flex-1 flex-col gap-1.5 text-[13px] text-encre">
              Données à exporter
              <select value={resource} onChange={(event) => {
                const selected = OPERATION_REPORTS.find(([key]) => key === event.target.value)
                if (selected) setResource(selected[0])
              }} className="h-10 rounded border border-filet bg-white px-3 text-[13px]">
                {OPERATION_REPORTS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <button type="button" disabled={loading} onClick={() => void exportOperations()} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {loading ? 'Préparation…' : 'Télécharger le CSV'}
            </button>
          </div>
        </Card>
      </div>
      <p className={`${MUTED} mt-4`}>Les exports PDF, Excel et les rapports programmés ne sont pas encore disponibles.</p>
    </>
  )
}
