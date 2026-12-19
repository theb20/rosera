import { Fragment, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Download, Search } from 'lucide-react'
import writeXlsxFile from 'write-excel-file/browser'
import {
  enqueueAdminEmailTest,
  fetchAdminEmailTestStatus,
  fetchAdminEmailTemplates,
  type AdminEmailTest,
  type AdminEmailTemplate,
} from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { FOCUS, INPUT, MUTED, TD } from '../ui/tokens'

const titreCell = (value: string) => ({
  value,
  fontWeight: 'bold' as const,
  backgroundColor: '#4b1231',
  textColor: '#ffffff',
  wrap: true,
})

const excelCell = (value: string) => ({ value, wrap: true, verticalAlign: 'top' as const })

export default function Emails() {
  const [items, setItems] = useState<AdminEmailTemplate[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [testFor, setTestFor] = useState('')
  const [testRecipient, setTestRecipient] = useState('')
  const [testing, setTesting] = useState(false)
  const [pendingTest, setPendingTest] = useState<AdminEmailTest | null>(null)
  const [testError, setTestError] = useState('')
  const [testNotice, setTestNotice] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    fetchAdminEmailTemplates()
      .then((result) => {
        if (!active) return
        setItems(result.items)
        setTotal(result.total)
      })
      .catch((cause: unknown) => {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'Impossible de charger les modèles d’e-mail.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category))].sort((a, b) => a.localeCompare(b, 'fr')),
    [items],
  )

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('fr')
    return items.filter((item) => {
      if (category && item.category !== category) return false
      return !needle || [
        item.id,
        item.category,
        item.trigger,
        item.recipient,
        item.subject,
        item.htmlFile,
        item.textFile,
      ].some((value) => value.toLocaleLowerCase('fr').includes(needle))
    })
  }, [category, items, query])

  async function sendTest(event: FormEvent<HTMLFormElement>, item: AdminEmailTemplate) {
    event.preventDefault()
    setTesting(true)
    setTestError('')
    setTestNotice('')
    try {
      const queued = await enqueueAdminEmailTest(item.id, testRecipient)
      setPendingTest(queued)
      setTestNotice(`Test mis en file pour ${queued.recipient} ; en attente de confirmation du fournisseur…`)

      let status = queued
      for (let attempt = 0; attempt < 20 && status.status === 'en-attente'; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000))
        status = await fetchAdminEmailTestStatus(queued.id)
      }

      if (status.status === 'envoye') {
        setPendingTest(null)
        setTestNotice(`E-mail de test envoyé par le fournisseur à ${status.recipient}.`)
      } else if (status.status === 'abandonne') {
        setPendingTest(null)
        setTestError(status.lastError || 'Le fournisseur a refusé l’envoi de l’e-mail de test.')
        setTestNotice('')
      } else {
        setPendingTest(status)
        setTestNotice(`L’e-mail reste en file d’attente pour ${status.recipient}. La confirmation du fournisseur n’est pas encore arrivée.`)
      }
    } catch (cause) {
      setTestError(cause instanceof Error ? cause.message : 'Impossible d’envoyer l’e-mail de test.')
    } finally {
      setTesting(false)
    }
  }

  async function checkTestStatus() {
    if (!pendingTest) return
    setTesting(true)
    setTestError('')
    try {
      const status = await fetchAdminEmailTestStatus(pendingTest.id)
      if (status.status === 'envoye') {
        setPendingTest(null)
        setTestNotice(`E-mail de test envoyé par le fournisseur à ${status.recipient}.`)
      } else if (status.status === 'abandonne') {
        setPendingTest(null)
        setTestError(status.lastError || 'Le fournisseur a refusé l’envoi de l’e-mail de test.')
        setTestNotice('')
      } else {
        setPendingTest(status)
        setTestNotice(`L’e-mail reste en file d’attente pour ${status.recipient}.`)
      }
    } catch (cause) {
      setTestError(cause instanceof Error ? cause.message : 'Impossible de vérifier l’état de l’e-mail.')
    } finally {
      setTesting(false)
    }
  }

  async function exportWorkbook() {
    setExporting(true)
    setError('')
    setNotice('')
    try {
      const headings = ['Catégorie', 'Identifiant', 'Déclencheur', 'Destinataire', 'Objet', 'Fichier HTML', 'Fichier texte', 'Mise en page']
      const inventory = [
        headings.map(titreCell),
        ...filtered.map((item) => [
          item.category,
          item.id,
          item.trigger,
          item.recipient,
          item.subject,
          item.htmlFile,
          item.textFile,
          item.layoutFile,
        ].map(excelCell)),
      ]
      await writeXlsxFile(
        [
          {
            sheet: 'Modèles e-mail',
            data: inventory,
            columns: [{ width: 22 }, { width: 31 }, { width: 43 }, { width: 34 }, { width: 57 }, { width: 34 }, { width: 34 }, { width: 42 }],
            stickyRowsCount: 1,
            orientation: 'landscape',
            showGridLines: false,
          },
          {
            sheet: 'Notes',
            data: [
              [titreCell('Portée de l’inventaire')],
              [excelCell('Ces lignes correspondent aux gabarits compilés et déclarés dans le code des services Go.')],
              [excelCell('Les sujets avec accolades contiennent une valeur dynamique, comme le nom de la boutique ou le numéro de commande.')],
              [excelCell('L’inventaire est en lecture seule : les gabarits sont compilés dans les services et leur modification nécessite une évolution backend dédiée.')],
            ],
            columns: [{ width: 110 }],
            showGridLines: false,
          },
        ],
        { fontFamily: 'Aptos', fontSize: 10 },
      ).toFile('rosera-inventaire-modeles-email.xlsx')
      setNotice(`${filtered.length} modèle${filtered.length === 1 ? '' : 's'} exporté${filtered.length === 1 ? '' : 's'} dans le classeur Excel.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de créer le classeur Excel.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Gestion des e-mails"
        subtitle="Inventaire des modèles transactionnels compilés dans les services ROSERA."
        action={
          <button
            type="button"
            disabled={loading || exporting || filtered.length === 0}
            onClick={() => void exportWorkbook()}
            className={`${FOCUS} inline-flex h-9 items-center gap-2 rounded bg-noir px-4 text-[13px] font-medium text-white hover:bg-[#35353b] disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <Download size={16} aria-hidden="true" />
            {exporting ? 'Création du classeur…' : 'Exporter en Excel'}
          </button>
        }
      />
      <SourceNotice source="serveur" fichier="API /v1/admin/email-templates · gabarits Go embarqués" />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
          {error}{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>Réessayer</button>
        </div>
      )}
      {testError && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{testError}</p>}
      {testNotice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{testNotice}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Modèles intégrés" value={total} hint="Source réelle : fichiers embarqués en Go" />
        <StatTile label="Catégories" value={categories.length} hint="Familles de messages transactionnels" />
        <StatTile label="Affichés" value={filtered.length} hint="Selon la recherche et le filtre actifs" />
      </div>

      <div className="mt-6">
        <Card flush title="Modèles présents" subtitle="Recherche dans les identifiants, sujets, événements, destinataires et fichiers.">
          <div className="flex flex-wrap gap-3 p-5">
            <label className="relative min-w-[220px] flex-1">
              <span className="sr-only">Rechercher un modèle</span>
              <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ardoise" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Rechercher un modèle…"
                className={`${INPUT} pl-9`}
              />
            </label>
            <label className="flex min-w-[200px] flex-col gap-1">
              <span className="sr-only">Filtrer par catégorie</span>
              <select value={category} onChange={(event) => setCategory(event.target.value)} className={`${INPUT} bg-white`}>
                <option value="">Toutes les catégories</option>
                {categories.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          <Table caption="Inventaire des modèles d’e-mail" columns={['Catégorie', 'Modèle', 'Déclencheur', 'Destinataire', 'Objet', 'Fichiers', 'Test']}>
            {filtered.length === 0 ? (
              <EmptyRow colSpan={7}>{loading ? 'Chargement des modèles…' : 'Aucun modèle correspondant.'}</EmptyRow>
            ) : filtered.map((item) => (
              <Fragment key={item.id}>
                <Row>
                  <td className={TD}><span className="rounded-full bg-fond px-2.5 py-1 text-[12px]">{item.category}</span></td>
                  <td className={`${TD} font-mono text-[12px]`}>{item.id}</td>
                  <td className={TD}>{item.trigger}</td>
                  <td className={TD}>{item.recipient}</td>
                  <td className={TD}>{item.subject}</td>
                  <td className={`${TD} whitespace-nowrap font-mono text-[11px]`}>
                    <span className="block">{item.htmlFile}</span>
                    <span className="mt-1 block text-ardoise">{item.textFile}</span>
                    <span className="mt-1 block text-ardoise">{item.layoutFile}</span>
                  </td>
                  <td className={TD}>
                    <button
                      type="button"
                      disabled={testing || pendingTest?.status === 'en-attente'}
                      onClick={() => {
                        setTestFor((current) => current === item.id ? '' : item.id)
                        setTestError('')
                        setTestNotice('')
                      }}
                      className={`${FOCUS} whitespace-nowrap underline underline-offset-4 disabled:opacity-50`}
                    >
                      {testFor === item.id ? 'Fermer' : 'Envoyer un test'}
                    </button>
                  </td>
                </Row>
                {testFor === item.id && (
                  <tr key={`${item.id}-test`} className="border-t border-filet-clair bg-[#f8f9fa]">
                    <td colSpan={7} className="px-6 py-4">
                      <form onSubmit={(event) => void sendTest(event, item)} className="flex flex-wrap items-end gap-3">
                        <label className="flex min-w-[250px] flex-1 flex-col gap-1.5 text-[13px] text-encre">
                          Adresse destinataire
                          <input
                            type="email"
                            required
                            autoComplete="email"
                            maxLength={254}
                            value={testRecipient}
                            onChange={(event) => setTestRecipient(event.target.value)}
                            placeholder="nom@exemple.com"
                            className={INPUT}
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={testing || pendingTest?.status === 'en-attente' || !testRecipient.trim()}
                          className={`${FOCUS} inline-flex h-9 items-center rounded bg-noir px-4 text-[13px] font-medium text-white hover:bg-[#35353b] disabled:cursor-not-allowed disabled:opacity-50`}
                        >
                          {testing ? 'Envoi en cours…' : 'Envoyer le test'}
                        </button>
                        {pendingTest?.status === 'en-attente' && (
                          <button
                            type="button"
                            disabled={testing}
                            onClick={() => void checkTestStatus()}
                            className={`${FOCUS} inline-flex h-9 items-center rounded border border-filet bg-white px-4 text-[13px] font-medium text-encre disabled:opacity-50`}
                          >
                            Vérifier l’état
                          </button>
                        )}
                        <p className={`${MUTED} basis-full`}>
                          Envoi du vrai modèle avec données fictives. Aucun changement de compte, commande ou paiement ne sera effectué.
                        </p>
                      </form>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
          <p className={`${MUTED} border-t border-filet-clair px-6 py-3`}>
            {loading ? 'Connexion au serveur…' : `${filtered.length} sur ${total} modèle${total === 1 ? '' : 's'}.`}
          </p>
        </Card>
      </div>

      <p className="mt-4 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les modèles sont actuellement embarqués dans les services Go. Cet écran les recense et permet l’export Excel ; il ne modifie
        pas leur contenu ni leur publication.
      </p>
    </>
  )
}
