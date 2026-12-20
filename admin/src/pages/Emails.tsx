import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Copy, Download, Eye, History, Pencil, Plus, RotateCcw, Save, Search, Trash2 } from 'lucide-react'
import writeXlsxFile from 'write-excel-file/browser'
import {
  completeAdminCanvaOAuth,
  createAdminCanvaCopyForEmbedded,
  createAdminEmailTemplate,
  createOrOpenAdminCanvaDesign,
  deleteAdminEmailTemplate,
  duplicateAdminEmailTemplate,
  enqueueAdminEmailTest,
  fetchAdminCanvaStatus,
  fetchAdminCanvaTemplatePreview,
  fetchAdminEmailTestStatus,
  fetchAdminEmailTemplateVersions,
  fetchAdminEmailTemplates,
  importAdminCanvaDesign,
  publishAdminCanvaTemplate,
  previewAdminEmailTemplate,
  restoreAdminEmailTemplateVersion,
  startAdminCanvaOAuth,
  unpublishAdminCanvaTemplate,
  updateAdminEmailTemplate,
  type AdminEmailDesign,
  type AdminEmailTest,
  type AdminEmailTemplate,
  type AdminEmailTemplateInput,
  type AdminEmailTemplateVersion,
  type AdminCanvaStatus,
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

const designInitiale: AdminEmailDesign = {
  subject: '',
  preheader: '',
  title: '',
  body: '',
  actionLabel: '',
  actionUrl: '',
  primaryColor: '#430608',
  backgroundColor: '#FCE4E3',
}

const nouveauModele: AdminEmailTemplateInput = {
  name: '',
  description: '',
  category: 'Personnalisé',
  design: designInitiale,
}

function canvaTemplateTarget(item: AdminEmailTemplate): AdminEmailTemplate {
  if (item.source !== 'embedded' || !item.canvaTemplateId) return item
  return {
    ...item,
    id: item.canvaTemplateId,
    source: 'custom',
    version: item.canvaTemplateVersion,
    hasCanvaDesign: item.canvaTemplateHasDesign,
    hasCanvaHTML: item.canvaTemplateHasHTML,
  }
}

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
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [editor, setEditor] = useState<AdminEmailTemplateInput>(nouveauModele)
  const [saving, setSaving] = useState(false)
  const [previewHtml, setPreviewHtml] = useState('')
  const [historyFor, setHistoryFor] = useState('')
  const [versions, setVersions] = useState<AdminEmailTemplateVersion[]>([])
  const [canvaStatus, setCanvaStatus] = useState<AdminCanvaStatus | null>(null)
  const [canvaLoading, setCanvaLoading] = useState(true)
  const [canvaError, setCanvaError] = useState('')
  const [canvaBusyFor, setCanvaBusyFor] = useState('')
  const [canvaBusyAction, setCanvaBusyAction] = useState<'open' | 'import' | 'create' | 'publish' | 'unpublish' | ''>('')
  const [canvaPreviewFor, setCanvaPreviewFor] = useState('')
  const [canvaPreviewHtml, setCanvaPreviewHtml] = useState('')
  const canvaOAuthCallbackPending = useRef(
    new URL(window.location.href).searchParams.has('code') ||
      new URL(window.location.href).searchParams.has('state'),
  )

  async function reloadTemplates() {
    const result = await fetchAdminEmailTemplates()
    setItems(result.items)
    setTotal(result.total)
  }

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

  useEffect(() => {
    if (canvaOAuthCallbackPending.current) {
      setCanvaLoading(false)
      return
    }
    let active = true
    fetchAdminCanvaStatus()
      .then((status) => {
        if (active) setCanvaStatus(status)
      })
      .catch((cause: unknown) => {
        if (active) setCanvaError(cause instanceof Error ? cause.message : 'Impossible de vérifier Canva.')
      })
      .finally(() => {
        if (active) setCanvaLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const oauthError = url.searchParams.get('error')
    if (!code && !state && !oauthError) return

    window.history.replaceState({}, '', `${url.pathname}${url.hash}`)
    if (oauthError) {
      setCanvaError('Connexion Canva annulée ou refusée.')
      return
    }
    if (!code || !state) {
      setCanvaError('Réponse de connexion Canva incomplète. Recommencez la connexion.')
      return
    }
    completeAdminCanvaOAuth(code, state)
      .then((status) => {
        setCanvaStatus(status)
        setCanvaError('')
        setNotice('Canva est connecté. Vous pouvez maintenant créer ou ouvrir un design e-mail.')
      })
      .catch((cause: unknown) => {
        setCanvaError(cause instanceof Error ? cause.message : 'Impossible de terminer la connexion Canva.')
      })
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
        item.name,
        item.category,
        item.trigger ?? '',
        item.recipient ?? '',
        item.subject,
        item.htmlFile ?? '',
        item.textFile ?? '',
      ].some((value) => value.toLocaleLowerCase('fr').includes(needle))
    })
  }, [category, items, query])

  function openCreateEditor() {
    setEditingId('')
    setEditor({ ...nouveauModele, design: { ...designInitiale } })
    setPreviewHtml('')
    setError('')
    setEditorOpen(true)
  }

  function openEditEditor(item: AdminEmailTemplate) {
    if (!item.design) return
    setEditingId(item.id)
    setEditor({
      name: item.name,
      description: item.description ?? '',
      category: item.category,
      version: item.version,
      design: { ...item.design },
    })
    setPreviewHtml('')
    setError('')
    setEditorOpen(true)
  }

  async function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (editingId) {
        await updateAdminEmailTemplate(editingId, editor)
        setNotice('Modèle enregistré. Une nouvelle version a été créée.')
      } else {
        await createAdminEmailTemplate(editor)
        setNotice('Modèle créé comme brouillon.')
      }
      await reloadTemplates()
      setEditorOpen(false)
      setPreviewHtml('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible d’enregistrer le modèle.')
    } finally {
      setSaving(false)
    }
  }

  async function previewTemplate() {
    setError('')
    try {
      const preview = await previewAdminEmailTemplate(editor.design)
      setPreviewHtml(preview.html)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de prévisualiser le modèle.')
    }
  }

  async function duplicateTemplate(item: AdminEmailTemplate) {
    setError('')
    try {
      const copy = await duplicateAdminEmailTemplate(item.id)
      await reloadTemplates()
      openEditEditor(copy)
      setNotice('Copie créée comme brouillon. Modifiez-la avant tout envoi.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de dupliquer le modèle.')
    }
  }

  async function removeTemplate(item: AdminEmailTemplate) {
    if (!window.confirm(`Supprimer définitivement « ${item.name} » et son historique ?`)) return
    setError('')
    try {
      await deleteAdminEmailTemplate(item.id)
      await reloadTemplates()
      setNotice('Modèle personnalisé supprimé.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de supprimer le modèle.')
    }
  }

  async function showHistory(item: AdminEmailTemplate) {
    setError('')
    try {
      const result = await fetchAdminEmailTemplateVersions(item.id)
      setVersions(result.items)
      setHistoryFor(item.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger l’historique.')
    }
  }

  async function restoreVersion(item: AdminEmailTemplate, version: AdminEmailTemplateVersion) {
    if (!window.confirm(`Restaurer la version ${version.version} ? La version actuelle sera conservée dans l’historique.`)) return
    setError('')
    try {
      await restoreAdminEmailTemplateVersion(item.id, version.id)
      await reloadTemplates()
      await showHistory(item)
      setNotice(`La version ${version.version} a été restaurée comme nouvelle version.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de restaurer cette version.')
    }
  }

  async function connectCanva() {
    setCanvaError('')
    try {
      const { authorizationUrl } = await startAdminCanvaOAuth()
      window.location.assign(authorizationUrl)
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible de démarrer la connexion Canva.')
    }
  }

  async function createCanvaCopy(item: AdminEmailTemplate) {
    setCanvaBusyFor(item.id)
    setCanvaBusyAction('create')
    setCanvaError('')
    try {
      const copy = await createAdminCanvaCopyForEmbedded(item.id)
      await reloadTemplates()
      const result = await createOrOpenAdminCanvaDesign(copy.id)
      window.location.assign(result.editUrl)
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible de créer le brouillon Canva.')
      setCanvaBusyFor('')
      setCanvaBusyAction('')
    }
  }

  async function openCanvaDesign(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    setCanvaBusyFor(item.id)
    setCanvaBusyAction('open')
    setCanvaError('')
    try {
      const result = await createOrOpenAdminCanvaDesign(target.id)
      window.location.assign(result.editUrl)
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible d’ouvrir le design Canva.')
      setCanvaBusyFor('')
      setCanvaBusyAction('')
    }
  }

  async function publishCanvaDraft(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    if (!window.confirm(`Publier la version ${target.version} ? Les prochains e-mails automatiques utiliseront ce design.`)) return
    setCanvaBusyFor(item.id)
    setCanvaBusyAction('publish')
    setCanvaError('')
    try {
      await publishAdminCanvaTemplate(target.id)
      await reloadTemplates()
      setNotice('Le design Canva est publié. Les prochains e-mails automatiques utiliseront cette version.')
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible de publier le design Canva.')
    } finally {
      setCanvaBusyFor('')
      setCanvaBusyAction('')
    }
  }

  async function unpublishCanvaDraft(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    if (!window.confirm('Désactiver le design Canva ? Les e-mails automatiques reviendront au modèle intégré Go.')) return
    setCanvaBusyFor(item.id)
    setCanvaBusyAction('unpublish')
    setCanvaError('')
    try {
      await unpublishAdminCanvaTemplate(target.id)
      await reloadTemplates()
      setNotice('Le design Canva est désactivé. Les e-mails automatiques utilisent de nouveau le modèle intégré Go.')
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible de désactiver le design Canva.')
    } finally {
      setCanvaBusyFor('')
      setCanvaBusyAction('')
    }
  }

  async function importCanvaExport(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    setCanvaBusyFor(item.id)
    setCanvaBusyAction('import')
    setCanvaError('')
    setCanvaPreviewHtml('')
    try {
      const updated = await importAdminCanvaDesign(target.id)
      await reloadTemplates()
      const preview = await fetchAdminCanvaTemplatePreview(target.id)
      setCanvaPreviewFor(item.id)
      setCanvaPreviewHtml(preview.html)
      setNotice(`Export Canva importé et enregistré comme version ${updated.version}.`)
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible d’importer le design Canva.')
    } finally {
      setCanvaBusyFor('')
      setCanvaBusyAction('')
    }
  }

  async function previewCanvaExport(item: AdminEmailTemplate) {
    setCanvaError('')
    try {
      const preview = await fetchAdminCanvaTemplatePreview(canvaTemplateTarget(item).id)
      setCanvaPreviewFor(item.id)
      setCanvaPreviewHtml(preview.html)
    } catch (cause) {
      setCanvaError(cause instanceof Error ? cause.message : 'Impossible de charger l’aperçu Canva.')
    }
  }

  async function sendTest(event: FormEvent<HTMLFormElement>, item: AdminEmailTemplate) {
    event.preventDefault()
    setTesting(true)
    setTestError('')
    setTestNotice('')
    try {
      const testTemplateId = item.source === 'embedded' && item.canvaTemplateHasHTML
        ? item.canvaTemplateId ?? item.id
        : item.id
      const queued = await enqueueAdminEmailTest(testTemplateId, testRecipient)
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
      const headings = ['Catégorie', 'Modèle', 'Identifiant', 'Source', 'Déclencheur', 'Destinataire', 'Objet', 'Fichier HTML', 'Fichier texte', 'Mise en page']
      const inventory = [
        headings.map(titreCell),
        ...filtered.map((item) => [
          item.category,
          item.name,
          item.id,
          item.source === 'custom' ? 'Personnalisé' : 'Intégré',
          item.trigger ?? '',
          item.recipient ?? '',
          item.subject,
          item.htmlFile ?? '',
          item.textFile ?? '',
          item.layoutFile ?? '',
        ].map(excelCell)),
      ]
      await writeXlsxFile(
        [
          {
            sheet: 'Modèles e-mail',
            data: inventory,
            columns: [{ width: 22 }, { width: 35 }, { width: 31 }, { width: 17 }, { width: 43 }, { width: 34 }, { width: 57 }, { width: 34 }, { width: 34 }, { width: 42 }],
            stickyRowsCount: 1,
            orientation: 'landscape',
            showGridLines: false,
          },
          {
            sheet: 'Notes',
            data: [
              [titreCell('Portée de l’inventaire')],
              [excelCell('Le catalogue combine les gabarits intégrés aux services Go et les brouillons personnalisés persistés par le back-office.')],
              [excelCell('Les sujets avec accolades contiennent une valeur dynamique, comme le nom de la boutique ou le numéro de commande.')],
              [excelCell('Les gabarits intégrés restent en lecture seule. Les modèles personnalisés peuvent être créés, modifiés, dupliqués, restaurés et supprimés ici.')],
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
        subtitle="Inventaire des modèles intégrés et gestion des modèles personnalisés."
        action={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={openCreateEditor} className={`${FOCUS} inline-flex h-9 items-center gap-2 rounded bg-noir px-4 text-[13px] font-medium text-white hover:bg-[#35353b]`}>
              <Plus size={16} aria-hidden="true" /> Nouveau modèle
            </button>
            <button
              type="button"
              disabled={loading || exporting || filtered.length === 0}
              onClick={() => void exportWorkbook()}
              className={`${FOCUS} inline-flex h-9 items-center gap-2 rounded border border-filet bg-white px-4 text-[13px] font-medium text-encre hover:bg-fond disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <Download size={16} aria-hidden="true" />
              {exporting ? 'Création du classeur…' : 'Exporter en Excel'}
            </button>
          </div>
        }
      />
      <SourceNotice source="serveur" fichier="API /v1/admin/email-templates · catalogue Go + modèles personnalisés" />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
          {error}{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>Réessayer</button>
        </div>
      )}
      {canvaError && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{canvaError}</p>}
      {testError && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{testError}</p>}
      {testNotice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{testNotice}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="mt-5">
        <Card title="Éditeur Canva" subtitle="Canva s’ouvre dans un onglet dédié ; importer crée un brouillon. Une publication explicite est nécessaire pour changer les e-mails envoyés aux clients.">
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <p className="max-w-3xl text-[13px] leading-relaxed text-ardoise">
              {canvaLoading
                ? 'Vérification de la connexion Canva…'
                : canvaStatus?.connected
                  ? 'Canva est connecté. Créez ou ouvrez le design, modifiez-le dans Canva, puis revenez ici pour importer et tester le brouillon. Les modèles intégrés ne changent qu’après publication explicite.'
                  : canvaStatus?.configured
                    ? 'L’application Canva est configurée sur le serveur, mais aucun compte Canva n’est encore connecté.'
                    : 'Il manque les identifiants Canva côté backend. Configurez les variables CANVA_* indiquées dans la documentation du backend.'}
            </p>
            {!canvaLoading && canvaStatus?.configured && (
              <button
                type="button"
                onClick={() => void connectCanva()}
                className={`${FOCUS} inline-flex h-9 items-center rounded bg-noir px-4 text-[13px] font-medium text-white hover:bg-[#35353b]`}
              >
                {canvaStatus.connected ? 'Reconnecter Canva' : 'Connecter Canva'}
              </button>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Modèles au total" value={total} hint="Intégrés et personnalisés" />
        <StatTile label="Catégories" value={categories.length} hint="Familles de messages transactionnels" />
        <StatTile label="Affichés" value={filtered.length} hint="Selon la recherche et le filtre actifs" />
      </div>

      {editorOpen && (
        <div className="mt-6">
          <Card title={editingId ? 'Modifier le modèle' : 'Créer un modèle'} subtitle="Le contenu est du texte simple ; le rendu HTML applique automatiquement l’échappement de sécurité.">
            <form onSubmit={(event) => void saveTemplate(event)} className="space-y-5 p-5">
              <div className="grid gap-4 md:grid-cols-3">
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Nom du modèle
                  <input required maxLength={120} value={editor.name} onChange={(event) => setEditor({ ...editor, name: event.target.value })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Catégorie
                  <select value={editor.category} onChange={(event) => setEditor({ ...editor, category: event.target.value })} className={`${INPUT} bg-white`}>
                    {['Personnalisé', 'Compte', 'Sécurité du compte', 'Commande', 'Paiement', 'Remboursement', 'Avis produit', 'Marketing'].map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Description
                  <input maxLength={500} value={editor.description} onChange={(event) => setEditor({ ...editor, description: event.target.value })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre md:col-span-3">
                  Objet de l’e-mail
                  <input required maxLength={160} value={editor.design.subject} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, subject: event.target.value } })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre md:col-span-3">
                  Pré-en-tête
                  <input maxLength={200} value={editor.design.preheader} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, preheader: event.target.value } })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre md:col-span-3">
                  Titre
                  <input required maxLength={120} value={editor.design.title} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, title: event.target.value } })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre md:col-span-3">
                  Message
                  <textarea required maxLength={8000} rows={7} value={editor.design.body} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, body: event.target.value } })} className={`${INPUT} resize-y`} />
                  <span className={MUTED}>Variables disponibles : {'{{.FirstName}}'}, {'{{.ShopName}}'}, {'{{.SiteURL}}'}, {'{{.ContactEmail}}'}.</span>
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Texte du bouton (facultatif)
                  <input maxLength={80} value={editor.design.actionLabel} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, actionLabel: event.target.value } })} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre md:col-span-2">
                  Lien du bouton (HTTPS ou chemin interne)
                  <input type="text" maxLength={2048} value={editor.design.actionUrl} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, actionUrl: event.target.value } })} placeholder="https://rosera.ci/ ou /compte" className={INPUT} />
                </label>
                <label className="flex items-center gap-3 text-[13px] text-encre">
                  Couleur principale
                  <input type="color" value={editor.design.primaryColor} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, primaryColor: event.target.value } })} className="h-9 w-12 rounded border border-filet bg-white p-1" />
                </label>
                <label className="flex items-center gap-3 text-[13px] text-encre">
                  Couleur de fond
                  <input type="color" value={editor.design.backgroundColor} onChange={(event) => setEditor({ ...editor, design: { ...editor.design, backgroundColor: event.target.value } })} className="h-9 w-12 rounded border border-filet bg-white p-1" />
                </label>
              </div>
              {previewHtml && (
                <div className="overflow-hidden rounded-lg border border-filet">
                  <div className="border-b border-filet-clair bg-fond px-4 py-2 text-[12px] font-medium text-ardoise">Aperçu sécurisé — données fictives</div>
                  <iframe title="Aperçu du modèle d’e-mail" sandbox="" srcDoc={previewHtml} className="h-[520px] w-full bg-white" />
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void previewTemplate()} className={`${FOCUS} inline-flex h-9 items-center gap-2 rounded border border-filet bg-white px-4 text-[13px] font-medium text-encre`}>
                  <Eye size={16} aria-hidden="true" /> Prévisualiser
                </button>
                <button type="submit" disabled={saving} className={`${FOCUS} inline-flex h-9 items-center gap-2 rounded bg-noir px-4 text-[13px] font-medium text-white disabled:opacity-50`}>
                  <Save size={16} aria-hidden="true" /> {saving ? 'Enregistrement…' : 'Enregistrer'}
                </button>
                <button type="button" onClick={() => setEditorOpen(false)} className={`${FOCUS} h-9 rounded border border-filet bg-white px-4 text-[13px] font-medium text-encre`}>Annuler</button>
              </div>
            </form>
          </Card>
        </div>
      )}

      <div className="mt-6">
        <Card flush title="Modèles présents" subtitle="Les modèles intégrés restent protégés. Créez une copie Canva, testez-la, puis publiez-la explicitement pour remplacer le modèle client.">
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
          <Table caption="Inventaire des modèles d’e-mail" columns={['Catégorie', 'Modèle', 'Déclencheur', 'Destinataire', 'Objet', 'Source et fichiers', 'Actions']}>
            {filtered.length === 0 ? (
              <EmptyRow colSpan={7}>{loading ? 'Chargement des modèles…' : 'Aucun modèle correspondant.'}</EmptyRow>
            ) : filtered.map((item) => (
              <Fragment key={item.id}>
                <Row>
                  <td className={TD}><span className="rounded-full bg-fond px-2.5 py-1 text-[12px]">{item.category}</span></td>
                  <td className={TD}><span className="block font-medium">{item.name}</span><span className="font-mono text-[11px] text-ardoise">{item.id}</span></td>
                  <td className={TD}>{item.trigger || '—'}</td>
                  <td className={TD}>{item.recipient || '—'}</td>
                  <td className={TD}>{item.subject}</td>
                  <td className={`${TD} whitespace-nowrap font-mono text-[11px]`}>
                    <span className="block font-sans text-[12px]">{item.source === 'custom' ? `Personnalisé · v${item.version} · ${item.status}` : 'Intégré au service Go'}</span>
                    {item.source === 'embedded' && item.canvaTemplateId && (
                      <span className="mt-1 block font-sans text-[12px]">
                        {item.canvaTemplateActive
                          ? `Canva actif · version publiée ${item.canvaPublishedVersion}`
                          : `Brouillon Canva · v${item.canvaTemplateVersion}`}
                        {item.canvaTemplateActive && item.canvaTemplateVersion !== item.canvaPublishedVersion
                          ? ` · v${item.canvaTemplateVersion} en attente de publication`
                          : ''}
                      </span>
                    )}
                    {item.htmlFile && <span className="mt-1 block">{item.htmlFile} · {item.textFile} · {item.layoutFile}</span>}
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-x-3 gap-y-2 text-[12px]">
                      {item.source === 'custom' && (
                        <>
                          <button type="button" onClick={() => openEditEditor(item)} className={`${FOCUS} inline-flex items-center gap-1 underline`}><Pencil size={13} aria-hidden="true" /> Modifier</button>
                          <button type="button" onClick={() => void duplicateTemplate(item)} className={`${FOCUS} inline-flex items-center gap-1 underline`}><Copy size={13} aria-hidden="true" /> Dupliquer</button>
                          <button type="button" onClick={() => void showHistory(item)} className={`${FOCUS} inline-flex items-center gap-1 underline`}><History size={13} aria-hidden="true" /> Versions</button>
                          <button type="button" onClick={() => void removeTemplate(item)} className={`${FOCUS} inline-flex items-center gap-1 text-red-700 underline`}><Trash2 size={13} aria-hidden="true" /> Supprimer</button>
                          {canvaStatus?.connected && (
                            <>
                              <button type="button" disabled={canvaBusyFor === item.id} onClick={() => void openCanvaDesign(item)} className={`${FOCUS} inline-flex items-center gap-1 underline disabled:opacity-50`}>
                                {canvaBusyFor === item.id && canvaBusyAction === 'open' ? 'Ouverture…' : item.hasCanvaDesign ? 'Ouvrir Canva' : 'Créer dans Canva'}
                              </button>
                              <button type="button" disabled={!item.hasCanvaDesign || canvaBusyFor === item.id} onClick={() => void importCanvaExport(item)} className={`${FOCUS} inline-flex items-center gap-1 underline disabled:opacity-50`}>
                                {canvaBusyFor === item.id && canvaBusyAction === 'import' ? 'Import…' : 'Importer Canva'}
                              </button>
                              {item.hasCanvaHTML && (
                                <button type="button" onClick={() => void previewCanvaExport(item)} className={`${FOCUS} inline-flex items-center gap-1 underline`}>
                                  Aperçu Canva
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {item.source === 'embedded' && canvaStatus?.connected && (
                        item.canvaTemplateId ? (
                          <>
                            <button type="button" disabled={canvaBusyFor === item.id} onClick={() => void openCanvaDesign(item)} className={`${FOCUS} inline-flex items-center gap-1 underline disabled:opacity-50`}>
                              {canvaBusyFor === item.id && canvaBusyAction === 'open' ? 'Ouverture…' : item.canvaTemplateHasDesign ? 'Ouvrir Canva' : 'Créer dans Canva'}
                            </button>
                            <button type="button" disabled={!item.canvaTemplateHasDesign || canvaBusyFor === item.id} onClick={() => void importCanvaExport(item)} className={`${FOCUS} inline-flex items-center gap-1 underline disabled:opacity-50`}>
                              {canvaBusyFor === item.id && canvaBusyAction === 'import' ? 'Import…' : 'Importer Canva'}
                            </button>
                            {item.canvaTemplateHasHTML && (
                              <button type="button" onClick={() => void previewCanvaExport(item)} className={`${FOCUS} inline-flex items-center gap-1 underline`}>
                                Aperçu Canva
                              </button>
                            )}
                            {item.canvaTemplateHasHTML &&
                              (!item.canvaTemplateActive || item.canvaTemplateVersion !== item.canvaPublishedVersion) && (
                              <button type="button" disabled={canvaBusyFor === item.id} onClick={() => void publishCanvaDraft(item)} className={`${FOCUS} inline-flex items-center gap-1 font-medium text-emerald-800 underline disabled:opacity-50`}>
                                {canvaBusyFor === item.id && canvaBusyAction === 'publish' ? 'Publication…' : 'Publier pour les clients'}
                              </button>
                            )}
                            {item.canvaTemplateActive && (
                              <button type="button" disabled={canvaBusyFor === item.id} onClick={() => void unpublishCanvaDraft(item)} className={`${FOCUS} inline-flex items-center gap-1 text-red-700 underline disabled:opacity-50`}>
                                {canvaBusyFor === item.id && canvaBusyAction === 'unpublish' ? 'Désactivation…' : 'Désactiver Canva'}
                              </button>
                            )}
                          </>
                        ) : (
                          <button type="button" disabled={canvaBusyFor === item.id} onClick={() => void createCanvaCopy(item)} className={`${FOCUS} inline-flex items-center gap-1 underline disabled:opacity-50`}>
                            {canvaBusyFor === item.id && canvaBusyAction === 'create' ? 'Création…' : 'Créer une copie Canva'}
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        disabled={testing || pendingTest?.status === 'en-attente' || item.status === 'archive'}
                        onClick={() => {
                          setTestFor((current) => current === item.id ? '' : item.id)
                          setTestError('')
                          setTestNotice('')
                        }}
                        className={`${FOCUS} whitespace-nowrap underline underline-offset-4 disabled:opacity-50`}
                      >
                        {testFor === item.id
                          ? 'Fermer test'
                          : item.source === 'embedded' && item.canvaTemplateHasHTML
                            ? 'Tester le brouillon Canva'
                            : 'Envoyer un test'}
                      </button>
                    </div>
                  </td>
                </Row>
                {canvaBusyFor === item.id && canvaBusyAction === 'import' && (
                  <tr key={`${item.id}-canva-import-progress`} className="border-t border-filet-clair bg-[#f8f9fa]">
                    <td colSpan={7} className="px-6 py-4">
                      <div role="status" aria-live="polite" className="space-y-2">
                        <p className="text-[12px] text-ardoise">
                          Canva prépare l’export, puis ROSERA l’importe. Cela peut prendre jusqu’à une minute.
                        </p>
                        <progress aria-label="Import Canva en cours" className="h-2 w-full accent-noir" />
                      </div>
                    </td>
                  </tr>
                )}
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
                          {item.source === 'embedded' && item.canvaTemplateHasHTML
                            ? 'Envoi du brouillon Canva avec des données fictives. Aucun changement de compte, commande ou paiement ne sera effectué.'
                            : 'Envoi du modèle avec des données fictives. Aucun changement de compte, commande ou paiement ne sera effectué.'}
                        </p>
                      </form>
                    </td>
                  </tr>
                )}
                {canvaPreviewFor === item.id && canvaPreviewHtml && (
                  <tr key={`${item.id}-canva-preview`} className="border-t border-filet-clair bg-[#f8f9fa]">
                    <td colSpan={7} className="px-6 py-4">
                      <div className="mb-2 flex items-center justify-between text-[12px] text-ardoise">
                        <span>Aperçu de l’HTML importé — version ROSERA {item.canvaTemplateVersion ?? item.version}</span>
                        <button type="button" onClick={() => setCanvaPreviewFor('')} className={`${FOCUS} underline`}>Fermer</button>
                      </div>
                      <iframe title={`Aperçu Canva — ${item.name}`} sandbox="" srcDoc={canvaPreviewHtml} className="h-[520px] w-full rounded border border-filet bg-white" />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
          {historyFor && (
            <div className="border-t border-filet-clair bg-fond px-5 py-4">
              <div className="mb-3 flex items-center justify-between gap-4">
                <h3 className="text-[13px] font-semibold">Historique des versions</h3>
                <button type="button" onClick={() => setHistoryFor('')} className={`${FOCUS} text-[12px] underline`}>Fermer</button>
              </div>
              <ul className="space-y-2">
                {versions.map((version) => (
                  <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded border border-filet bg-white px-3 py-2 text-[12px]">
                    <span>Version {version.version} · {new Date(version.createdAt).toLocaleString('fr-FR')}</span>
                    <button type="button" onClick={() => {
                      const item = items.find((candidate) => candidate.id === historyFor)
                      if (item) void restoreVersion(item, version)
                    }} className={`${FOCUS} inline-flex items-center gap-1 underline`}><RotateCcw size={13} aria-hidden="true" /> Restaurer</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className={`${MUTED} border-t border-filet-clair px-6 py-3`}>
            {loading ? 'Connexion au serveur…' : `${filtered.length} sur ${total} modèle${total === 1 ? '' : 's'}.`}
          </p>
        </Card>
      </div>

      <p className="mt-4 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les modèles intégrés Go restent protégés. Une copie Canva importée reste un brouillon isolé jusqu’à sa publication ;
        les variables dynamiques comme {'{{.FirstName}}'}, {'{{.ShopName}}'} et {'{{.Data.Numero}}'} doivent être ajoutées dans Canva
        pour conserver les informations propres à chaque cliente ou commande.
      </p>
    </>
  )
}
