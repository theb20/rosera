import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  History,
  Mail,
  Monitor,
  Pencil,
  Plus,
  PowerOff,
  RotateCcw,
  Save,
  Search,
  Send,
  Smartphone,
  Stethoscope,
  Trash2,
  Upload,
} from 'lucide-react'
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
  runAdminCanvaDiagnostic,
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
  type AdminEmailTemplateVariable,
  type AdminEmailTemplateVersion,
  type AdminCanvaStatus,
  type AdminCanvaDiagnostic,
} from '../lib/api'
import Button from '../ui/Button'
import { Chip } from '../ui/Badge'
import EmptyState from '../ui/EmptyState'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { Skeleton } from '../ui/Skeleton'
import { useToast } from '../ui/Toast'
import { FOCUS, INPUT, MUTED } from '../ui/tokens'

/*
 * Atelier des e-mails : la liste à gauche, le modèle ouvert à droite.
 *
 * L'écran était un tableau de sept colonnes dont la dernière empilait jusqu'à
 * neuf liens soulignés, et chaque action — tester, apercevoir, historique —
 * dépliait une ligne sous celle qu'on lisait. Travailler sur un modèle
 * demandait de le retrouver dans la largeur, puis de suivre un dépliage qui
 * poussait tout le reste vers le bas.
 *
 * Un gestionnaire de modèles se consulte comme une messagerie : on choisit à
 * gauche, on travaille à droite, et rien ne bouge autour. Les deux volets
 * défilent séparément — la liste reste en place pendant qu'on fait défiler un
 * aperçu de 1 200 pixels de haut.
 *
 * Les confirmations passent par les notifications plutôt que par des bandeaux
 * empilés en haut de page : six bandeaux possibles repoussaient le contenu
 * d'autant, et c'est le contenu qu'on est venu voir.
 */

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

const CATEGORIES_MODELE = [
  'Personnalisé',
  'Compte',
  'Sécurité du compte',
  'Commande',
  'Paiement',
  'Remboursement',
  'Avis produit',
  'Marketing',
]

/** Identifiant du modèle en cours de création : il n'existe pas encore côté serveur. */
const BROUILLON = '@nouveau'

type Onglet = 'apercu' | 'contenu' | 'versions' | 'test' | 'canva'

const LIBELLES_ONGLETS: Record<Onglet, string> = {
  apercu: 'Aperçu',
  contenu: 'Contenu',
  versions: 'Versions',
  test: 'Test',
  canva: 'Canva',
}

const VARIABLES_MODELE_PERSONNALISE: AdminEmailTemplateVariable[] = [
  { tag: '{{.FirstName}}', description: 'Prénom de la cliente.' },
  { tag: '{{.ShopName}}', description: 'Nom de la boutique.' },
  { tag: '{{.SiteURL}}', description: 'Adresse du site.' },
  { tag: '{{.ContactEmail}}', description: 'Adresse e-mail de contact.' },
]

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

/**
 * Ouvre un onglet maintenant, pour y poser une adresse plus tard.
 *
 * L'onglet doit être demandé pendant le clic : ouvert après l'attente d'un
 * appel réseau, le navigateur ne le rattache plus à un geste et le bloque comme
 * une fenêtre surgissante. On l'ouvre donc vide, puis on l'envoie sur Canva
 * quand l'adresse arrive.
 *
 * `opener` est coupé aussitôt : sans cela, la page ouverte garde une prise sur
 * celle du back-office et peut la faire naviguer ailleurs.
 */
function ouvrirOngletEnAttente(): Window | null {
  const onglet = window.open('', '_blank')
  if (onglet) onglet.opener = null
  return onglet
}

/** Un modèle a-t-il un rendu HTML consultable, et par quel chemin ? */
function sourceApercu(item: AdminEmailTemplate): 'design' | 'canva' | 'aucun' {
  const canvaHtml = item.source === 'embedded' ? item.canvaTemplateHasHTML : item.hasCanvaHTML
  if (canvaHtml) return 'canva'
  if (item.design) return 'design'
  return 'aucun'
}

/**
 * Le volet d'aperçu.
 *
 * Hors du corps de la page parce qu'il est rendu depuis deux branches — la
 * lecture et l'édition. Défini à l'intérieur, React le démonterait à chaque
 * frappe et l'iframe repartirait blanche.
 */
function PanneauApercu({
  html,
  chargement,
  erreur,
  largeur,
  onLargeur,
  titre,
  fichierHtml,
}: {
  html: string
  chargement: boolean
  erreur: string
  largeur: 'mobile' | 'bureau'
  onLargeur: (valeur: 'mobile' | 'bureau') => void
  titre: string
  fichierHtml?: string
}) {
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-filet-clair px-5 py-2.5">
        <p className="text-[12px] text-ardoise">
          {chargement ? 'Rendu en cours…' : 'Rendu du serveur, avec des données fictives.'}
        </p>
        <div className="flex gap-1" role="group" aria-label="Largeur de l’aperçu">
          {([['bureau', Monitor, 'Bureau'], ['mobile', Smartphone, 'Mobile']] as const).map(([valeur, Icone, libelle]) => (
            <button
              key={valeur}
              type="button"
              aria-pressed={largeur === valeur}
              onClick={() => onLargeur(valeur)}
              className={`${FOCUS} inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                largeur === valeur ? 'bg-accent text-accent-foreground' : 'text-ardoise hover:bg-surface-muted'
              }`}
            >
              <Icone size={14} aria-hidden="true" /> {libelle}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 bg-canvas p-4">
        {erreur ? (
          <EmptyState title="Aperçu indisponible" description={erreur} />
        ) : html ? (
          <div
            className={`mx-auto h-full overflow-hidden rounded-xl border border-filet bg-white transition-[max-width] duration-200 ${
              largeur === 'mobile' ? 'max-w-[390px]' : 'max-w-full'
            }`}
          >
            {/* `sandbox` vide : le HTML d'un modèle ne doit ni exécuter de
                script, ni atteindre la page qui l'affiche. */}
            <iframe
              title={`Aperçu — ${titre}`}
              sandbox=""
              srcDoc={html}
              className="h-full min-h-[32rem] w-full bg-white"
            />
          </div>
        ) : chargement ? (
          <Skeleton className="mx-auto h-full min-h-[32rem] max-w-[640px]" label="Chargement de l’aperçu" />
        ) : (
          <EmptyState
            icon={<FileCode2 size={24} aria-hidden="true" />}
            title="Pas d’aperçu pour ce modèle"
            description={
              fichierHtml
                ? `Ce gabarit est rendu par le service Go à partir de ${fichierHtml}. Créez-en une copie Canva pour en obtenir un rendu consultable ici.`
                : 'Ce gabarit est rendu par le service Go et n’expose pas de rendu consultable.'
            }
          />
        )}
      </div>
    </div>
  )
}

/** Ligne de définition, pour les fiches en lecture seule. */
function Ligne({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 border-b border-filet-clair py-2.5 last:border-0 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <dt className="text-[12px] uppercase tracking-[.04em] text-ardoise">{label}</dt>
      <dd className="min-w-0 break-words text-[13px] text-encre">{children}</dd>
    </div>
  )
}

function ListeVariables({ variables }: { variables: AdminEmailTemplateVariable[] }) {
  return (
    <details className="text-[12px]">
      <summary className="cursor-pointer font-medium text-encre">
        Afficher les {variables.length} variables
      </summary>
      <ul className="mt-2 grid gap-2">
        {variables.map((variable) => (
          <li key={variable.tag} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
            <code className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-encre">
              {variable.tag}
            </code>
            <span className="text-ardoise">{variable.description}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export default function Emails() {
  const { toast } = useToast()

  const [items, setItems] = useState<AdminEmailTemplate[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [loadError, setLoadError] = useState('')

  const [selectedId, setSelectedId] = useState('')
  const [tab, setTab] = useState<Onglet>('apercu')

  const [editing, setEditing] = useState(false)
  const [editor, setEditor] = useState<AdminEmailTemplateInput>(nouveauModele)
  const [saving, setSaving] = useState(false)

  const [previewHtml, setPreviewHtml] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [largeurApercu, setLargeurApercu] = useState<'mobile' | 'bureau'>('bureau')

  const [versions, setVersions] = useState<AdminEmailTemplateVersion[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)

  const [testRecipient, setTestRecipient] = useState('')
  const [testing, setTesting] = useState(false)
  const [pendingTest, setPendingTest] = useState<AdminEmailTest | null>(null)

  const [canvaStatus, setCanvaStatus] = useState<AdminCanvaStatus | null>(null)
  const [diagnostic, setDiagnostic] = useState<AdminCanvaDiagnostic | null>(null)
  const [diagnosticEnCours, setDiagnosticEnCours] = useState(false)
  const [canvaLoading, setCanvaLoading] = useState(true)
  const [canvaBusyAction, setCanvaBusyAction] = useState<'open' | 'import' | 'create' | 'publish' | 'unpublish' | ''>('')

  const canvaOAuthCallbackPending = useRef(
    new URL(window.location.href).searchParams.has('code') ||
      new URL(window.location.href).searchParams.has('state'),
  )
  /* Les aperçus s'enchaînent plus vite qu'ils ne reviennent : on ne garde que
     la réponse de la dernière demande, sinon une requête lente écrase celle
     qui l'a suivie et l'aperçu montre un état déjà corrigé. */
  const apercuDemande = useRef(0)

  const echec = useCallback(
    (cause: unknown, repli: string) => {
      toast(cause instanceof Error ? cause.message : repli, 'error')
    },
    [toast],
  )

  const reloadTemplates = useCallback(async () => {
    const result = await fetchAdminEmailTemplates()
    setItems(result.items)
    setTotal(result.total)
    return result.items
  }, [])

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
        setLoadError(cause instanceof Error ? cause.message : 'Impossible de charger les modèles d’e-mail.')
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
        if (active) echec(cause, 'Impossible de vérifier Canva.')
      })
      .finally(() => {
        if (active) setCanvaLoading(false)
      })
    return () => {
      active = false
    }
  }, [echec])

  useEffect(() => {
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const oauthError = url.searchParams.get('error')
    if (!code && !state && !oauthError) return

    window.history.replaceState({}, '', `${url.pathname}${url.hash}`)
    if (oauthError) {
      toast('Connexion Canva annulée ou refusée.', 'error')
      return
    }
    if (!code || !state) {
      toast('Réponse de connexion Canva incomplète. Recommencez la connexion.', 'error')
      return
    }
    completeAdminCanvaOAuth(code, state)
      .then((status) => {
        setCanvaStatus(status)
        toast('Canva est connecté. Vous pouvez maintenant créer ou ouvrir un design e-mail.', 'success')
      })
      .catch((cause: unknown) => {
        echec(cause, 'Impossible de terminer la connexion Canva.')
      })
  }, [echec, toast])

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

  /** La liste, regroupée par catégorie : c'est ainsi qu'on cherche un modèle. */
  const groupes = useMemo(() => {
    const parCategorie = new Map<string, AdminEmailTemplate[]>()
    for (const item of filtered) {
      const liste = parCategorie.get(item.category)
      if (liste) liste.push(item)
      else parCategorie.set(item.category, [item])
    }
    return [...parCategorie.entries()].sort(([a], [b]) => a.localeCompare(b, 'fr'))
  }, [filtered])

  const creating = selectedId === BROUILLON
  const selected = creating ? undefined : items.find((item) => item.id === selectedId)

  // Au premier chargement, un volet de droite vide n'apprend rien : on ouvre le
  // premier modèle de la liste.
  useEffect(() => {
    if (selectedId || filtered.length === 0) return
    setSelectedId(filtered[0].id)
  }, [filtered, selectedId])

  // Un modèle filtré hors de la liste ne doit pas rester ouvert à droite.
  useEffect(() => {
    if (!selectedId || creating) return
    if (!filtered.some((item) => item.id === selectedId)) {
      setSelectedId(filtered[0]?.id ?? '')
      setEditing(false)
    }
  }, [creating, filtered, selectedId])

  const onglets = useMemo<Onglet[]>(() => {
    /* En édition, « Contenu » et « Aperçu » et rien d'autre : versions, test et
       Canva portent sur un modèle enregistré, et leur formulaire d'envoi
       s'imbriquerait dans celui de l'éditeur — ce qu'un navigateur ne sait pas
       faire. */
    if (creating || editing) return ['contenu', 'apercu']
    if (!selected) return []
    const liste: Onglet[] = ['apercu', 'contenu']
    if (selected.source === 'custom') liste.push('versions')
    liste.push('test')
    if (canvaStatus?.configured) liste.push('canva')
    return liste
  }, [canvaStatus?.configured, creating, editing, selected])

  /*
   * Changer de modèle vide ce qui appartenait au précédent : son historique et
   * le suivi de son e-mail de test.
   *
   * L'onglet courant et le mode édition, eux, ne sont pas touchés ici.
   * « Dupliquer » et « Nouveau modèle » changent le modèle ouvert et ouvrent
   * l'éditeur dans le même geste ; un effet qui refermerait l'éditeur à chaque
   * changement de sélection annulerait précisément ce geste-là. C'est donc le
   * clic dans la liste qui remet l'atelier à plat — le seul endroit où changer
   * de modèle signifie « je passe à autre chose ».
   */
  useEffect(() => {
    setVersions([])
    setPendingTest(null)
    setPreviewError('')
  }, [selectedId])

  useEffect(() => {
    if (onglets.length > 0 && !onglets.includes(tab)) setTab(onglets[0])
  }, [onglets, tab])

  /** Charge l'aperçu du modèle ouvert, tant qu'on ne le modifie pas. */
  const chargerApercu = useCallback(
    async (item: AdminEmailTemplate) => {
      const demande = ++apercuDemande.current
      setPreviewLoading(true)
      setPreviewError('')
      try {
        const voie = sourceApercu(item)
        let html = ''
        if (voie === 'canva') {
          html = (await fetchAdminCanvaTemplatePreview(canvaTemplateTarget(item).id)).html
        } else if (voie === 'design' && item.design) {
          html = (await previewAdminEmailTemplate(item.design)).html
        }
        if (demande === apercuDemande.current) setPreviewHtml(html)
      } catch (cause) {
        if (demande === apercuDemande.current) {
          setPreviewHtml('')
          setPreviewError(cause instanceof Error ? cause.message : 'Impossible de charger l’aperçu.')
        }
      } finally {
        if (demande === apercuDemande.current) setPreviewLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (editing || creating) return
    if (!selected) {
      setPreviewHtml('')
      return
    }
    if (sourceApercu(selected) === 'aucun') {
      setPreviewHtml('')
      setPreviewLoading(false)
      return
    }
    void chargerApercu(selected)
  }, [chargerApercu, creating, editing, selected])

  /*
   * Aperçu vivant pendant l'édition.
   *
   * Le rendu est fait par le serveur — c'est lui qui applique l'échappement et
   * le gabarit —, donc chaque frappe ne peut pas déclencher un appel. Un demi-
   * tour de seconde d'inactivité suffit à ce que l'aperçu suive la frappe sans
   * la suivre lettre à lettre.
   */
  useEffect(() => {
    if (!editing && !creating) return
    const minuteur = window.setTimeout(() => {
      const demande = ++apercuDemande.current
      setPreviewLoading(true)
      previewAdminEmailTemplate(editor.design)
        .then((preview) => {
          if (demande === apercuDemande.current) {
            setPreviewHtml(preview.html)
            setPreviewError('')
          }
        })
        .catch((cause: unknown) => {
          if (demande === apercuDemande.current) {
            setPreviewError(cause instanceof Error ? cause.message : 'Impossible de prévisualiser le modèle.')
          }
        })
        .finally(() => {
          if (demande === apercuDemande.current) setPreviewLoading(false)
        })
    }, 500)
    return () => window.clearTimeout(minuteur)
  }, [creating, editing, editor.design])

  function openCreateEditor() {
    setEditor({ ...nouveauModele, design: { ...designInitiale } })
    setPreviewHtml('')
    setSelectedId(BROUILLON)
    setEditing(true)
    setTab('contenu')
  }

  function openEditEditor(item: AdminEmailTemplate) {
    if (!item.design) return
    setEditor({
      name: item.name,
      description: item.description ?? '',
      category: item.category,
      version: item.version,
      design: { ...item.design },
    })
    setSelectedId(item.id)
    setEditing(true)
    setTab('contenu')
  }

  async function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      if (creating) {
        const cree = await createAdminEmailTemplate(editor)
        await reloadTemplates()
        setSelectedId(cree.id)
        toast('Modèle créé comme brouillon.', 'success')
      } else {
        await updateAdminEmailTemplate(selectedId, editor)
        await reloadTemplates()
        toast('Modèle enregistré. Une nouvelle version a été créée.', 'success')
      }
      setEditing(false)
      setTab('apercu')
    } catch (cause) {
      echec(cause, 'Impossible d’enregistrer le modèle.')
    } finally {
      setSaving(false)
    }
  }

  async function duplicateTemplate(item: AdminEmailTemplate) {
    try {
      const copy = await duplicateAdminEmailTemplate(item.id)
      await reloadTemplates()
      openEditEditor(copy)
      toast('Copie créée comme brouillon. Modifiez-la avant tout envoi.', 'success')
    } catch (cause) {
      echec(cause, 'Impossible de dupliquer le modèle.')
    }
  }

  async function removeTemplate(item: AdminEmailTemplate) {
    if (!window.confirm(`Supprimer définitivement « ${item.name} » et son historique ?`)) return
    try {
      await deleteAdminEmailTemplate(item.id)
      const restants = await reloadTemplates()
      setSelectedId(restants[0]?.id ?? '')
      toast('Modèle personnalisé supprimé.', 'success')
    } catch (cause) {
      echec(cause, 'Impossible de supprimer le modèle.')
    }
  }

  const showHistory = useCallback(
    async (item: AdminEmailTemplate) => {
      setVersionsLoading(true)
      try {
        const result = await fetchAdminEmailTemplateVersions(item.id)
        setVersions(result.items)
      } catch (cause) {
        echec(cause, 'Impossible de charger l’historique.')
      } finally {
        setVersionsLoading(false)
      }
    },
    [echec],
  )

  // L'historique se charge à l'ouverture de son onglet : le demander avec la
  // liste ferait un appel par modèle pour une information rarement consultée.
  useEffect(() => {
    if (tab !== 'versions' || !selected || selected.source !== 'custom') return
    void showHistory(selected)
  }, [selected, showHistory, tab])

  async function restoreVersion(item: AdminEmailTemplate, version: AdminEmailTemplateVersion) {
    if (!window.confirm(`Restaurer la version ${version.version} ? La version actuelle sera conservée dans l’historique.`)) return
    try {
      await restoreAdminEmailTemplateVersion(item.id, version.id)
      await reloadTemplates()
      await showHistory(item)
      toast(`La version ${version.version} a été restaurée comme nouvelle version.`, 'success')
    } catch (cause) {
      echec(cause, 'Impossible de restaurer cette version.')
    }
  }

  async function connectCanva() {
    try {
      const { authorizationUrl } = await startAdminCanvaOAuth()
      window.location.assign(authorizationUrl)
    } catch (cause) {
      echec(cause, 'Impossible de démarrer la connexion Canva.')
    }
  }

  async function createCanvaCopy(item: AdminEmailTemplate) {
    const onglet = ouvrirOngletEnAttente()
    setCanvaBusyAction('create')
    try {
      const copy = await createAdminCanvaCopyForEmbedded(item.id)
      await reloadTemplates()
      const result = await createOrOpenAdminCanvaDesign(copy.id)
      // Onglet refusé par le navigateur : on bascule celui-ci, comme avant.
      if (onglet) onglet.location.replace(result.editUrl)
      else window.location.assign(result.editUrl)
    } catch (cause) {
      onglet?.close()
      echec(cause, 'Impossible de créer le brouillon Canva.')
    } finally {
      setCanvaBusyAction('')
    }
  }

  async function openCanvaDesign(item: AdminEmailTemplate) {
    const onglet = ouvrirOngletEnAttente()
    setCanvaBusyAction('open')
    try {
      const result = await createOrOpenAdminCanvaDesign(canvaTemplateTarget(item).id)
      if (onglet) onglet.location.replace(result.editUrl)
      else window.location.assign(result.editUrl)
    } catch (cause) {
      onglet?.close()
      echec(cause, 'Impossible d’ouvrir le design Canva.')
    } finally {
      setCanvaBusyAction('')
    }
  }

  async function publishCanvaDraft(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    if (!window.confirm(`Publier la version ${target.version} ? Les prochains e-mails automatiques utiliseront ce design.`)) return
    setCanvaBusyAction('publish')
    try {
      await publishAdminCanvaTemplate(target.id)
      await reloadTemplates()
      toast('Le design Canva est publié. Les prochains e-mails automatiques utiliseront cette version.', 'success')
    } catch (cause) {
      echec(cause, 'Impossible de publier le design Canva.')
    } finally {
      setCanvaBusyAction('')
    }
  }

  async function unpublishCanvaDraft(item: AdminEmailTemplate) {
    if (!window.confirm('Désactiver le design Canva ? Les e-mails automatiques reviendront au modèle intégré Go.')) return
    setCanvaBusyAction('unpublish')
    try {
      await unpublishAdminCanvaTemplate(canvaTemplateTarget(item).id)
      await reloadTemplates()
      toast('Le design Canva est désactivé. Les e-mails automatiques utilisent de nouveau le modèle intégré Go.', 'success')
    } catch (cause) {
      echec(cause, 'Impossible de désactiver le design Canva.')
    } finally {
      setCanvaBusyAction('')
    }
  }

  /*
   * Rejoue la chaîne d'import sans rien enregistrer, et affiche où elle casse.
   *
   * Le rapport est aussi écrit dans les journaux du serveur : si l'onglet se
   * ferme pendant l'opération, la trace reste consultable côté Railway.
   */
  async function lancerDiagnostic(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    setDiagnosticEnCours(true)
    setDiagnostic(null)
    try {
      setDiagnostic(await runAdminCanvaDiagnostic(target.id))
    } catch (cause) {
      echec(cause, 'Le diagnostic n’a pas pu être exécuté.')
    } finally {
      setDiagnosticEnCours(false)
    }
  }

  async function importCanvaExport(item: AdminEmailTemplate) {
    const target = canvaTemplateTarget(item)
    setCanvaBusyAction('import')
    try {
      const updated = await importAdminCanvaDesign(target.id)
      const rafraichis = await reloadTemplates()
      const courant = rafraichis.find((candidate) => candidate.id === item.id) ?? item
      setTab('apercu')
      await chargerApercu(courant)
      toast(`Export Canva importé et enregistré comme version ${updated.version}.`, 'success')
    } catch (cause) {
      echec(cause, 'Impossible d’importer le design Canva.')
    } finally {
      setCanvaBusyAction('')
    }
  }

  async function sendTest(event: FormEvent<HTMLFormElement>, item: AdminEmailTemplate) {
    event.preventDefault()
    setTesting(true)
    try {
      const testTemplateId = item.source === 'embedded' && item.canvaTemplateHasHTML
        ? item.canvaTemplateId ?? item.id
        : item.id
      const queued = await enqueueAdminEmailTest(testTemplateId, testRecipient)
      setPendingTest(queued)
      toast(`Test mis en file pour ${queued.recipient} ; en attente du fournisseur…`)

      let status = queued
      for (let attempt = 0; attempt < 20 && status.status === 'en-attente'; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000))
        status = await fetchAdminEmailTestStatus(queued.id)
      }

      if (status.status === 'envoye') {
        setPendingTest(null)
        toast(`E-mail de test envoyé par le fournisseur à ${status.recipient}.`, 'success')
      } else if (status.status === 'abandonne') {
        setPendingTest(null)
        toast(status.lastError || 'Le fournisseur a refusé l’envoi de l’e-mail de test.', 'error')
      } else {
        setPendingTest(status)
        toast(`L’e-mail reste en file d’attente pour ${status.recipient}.`)
      }
    } catch (cause) {
      echec(cause, 'Impossible d’envoyer l’e-mail de test.')
    } finally {
      setTesting(false)
    }
  }

  async function checkTestStatus() {
    if (!pendingTest) return
    setTesting(true)
    try {
      const status = await fetchAdminEmailTestStatus(pendingTest.id)
      if (status.status === 'envoye') {
        setPendingTest(null)
        toast(`E-mail de test envoyé par le fournisseur à ${status.recipient}.`, 'success')
      } else if (status.status === 'abandonne') {
        setPendingTest(null)
        toast(status.lastError || 'Le fournisseur a refusé l’envoi de l’e-mail de test.', 'error')
      } else {
        setPendingTest(status)
        toast(`L’e-mail reste en file d’attente pour ${status.recipient}.`)
      }
    } catch (cause) {
      echec(cause, 'Impossible de vérifier l’état de l’e-mail.')
    } finally {
      setTesting(false)
    }
  }

  async function exportWorkbook() {
    setExporting(true)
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
      toast(`${filtered.length} modèle${filtered.length === 1 ? '' : 's'} exporté${filtered.length === 1 ? '' : 's'} dans le classeur Excel.`, 'success')
    } catch (cause) {
      echec(cause, 'Impossible de créer le classeur Excel.')
    } finally {
      setExporting(false)
    }
  }

  const majDesign = (champ: keyof AdminEmailDesign, valeur: string) =>
    setEditor((current) => ({ ...current, design: { ...current.design, [champ]: valeur } }))

  const canvaOccupe = canvaBusyAction !== ''

  return (
    <>
      <PageHeader
        title="E-mails"
        subtitle="Modèles transactionnels : aperçu, contenu, versions et envoi de test."
        action={
          <div className="flex flex-wrap gap-2">
            <Button icon={<Plus size={16} aria-hidden="true" />} onClick={openCreateEditor}>
              Nouveau modèle
            </Button>
            <Button
              variant="secondary"
              icon={<Download size={16} aria-hidden="true" />}
              disabled={loading || filtered.length === 0}
              loading={exporting}
              onClick={() => void exportWorkbook()}
            >
              {exporting ? 'Création du classeur…' : 'Exporter en Excel'}
            </Button>
          </div>
        }
      />

      {loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-status-danger-text/30 bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
          {loadError}{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>Réessayer</button>
        </div>
      )}

      {/*
        Hauteur calée sur la fenêtre pour que les deux volets défilent chez eux
        plutôt que d'allonger la page. Le retrait couvre la barre noire, les
        marges de la charpente, le fil d'Ariane et l'en-tête ; `min-h` garde
        l'atelier utilisable sur un portable, où le calcul ne laisserait qu'une
        bande.
      */}
      <div className="grid gap-4 lg:h-[calc(100dvh-17rem)] lg:min-h-[34rem] lg:grid-cols-[clamp(17rem,24vw,21rem)_minmax(0,1fr)]">
        {/* ── Volet de gauche : chercher et choisir ──────────────────────── */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-filet bg-surface shadow-[var(--rosera-shadow-card)]">
          <div className="grid gap-2 border-b border-filet-clair p-3">
            <label className="relative block">
              <span className="sr-only">Rechercher un modèle</span>
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ardoise" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Rechercher un modèle…"
                className={`${INPUT} pl-9`}
              />
            </label>
            <label className="block">
              <span className="sr-only">Filtrer par catégorie</span>
              <select value={category} onChange={(event) => setCategory(event.target.value)} className={INPUT}>
                <option value="">Toutes les catégories ({items.length})</option>
                {categories.map((name) => (
                  <option key={name} value={name}>
                    {name} ({items.filter((item) => item.category === name).length})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {loading ? (
              <div className="grid gap-3 p-3" aria-busy="true" aria-label="Chargement des modèles">
                {Array.from({ length: 7 }, (_, index) => <Skeleton key={index} className="h-14" />)}
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<Mail size={24} aria-hidden="true" />}
                title="Aucun modèle"
                description={query || category ? 'Aucun modèle ne correspond à cette recherche.' : 'Le catalogue est vide.'}
              />
            ) : (
              groupes.map(([nom, membres]) => (
                <section key={nom}>
                  <h2 className="sticky top-0 z-10 border-b border-filet-clair bg-surface-muted/95 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[.08em] text-ardoise backdrop-blur">
                    {nom} <span className="font-normal">· {membres.length}</span>
                  </h2>
                  <ul>
                    {membres.map((item) => {
                      const actif = item.id === selectedId
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            aria-current={actif ? 'true' : undefined}
                            onClick={() => {
                              setSelectedId(item.id)
                              setEditing(false)
                              setTab('apercu')
                            }}
                            className={`${FOCUS} block w-full border-b border-filet-clair px-3 py-2.5 text-left transition-colors ${
                              actif ? 'bg-accent-soft' : 'hover:bg-surface-muted'
                            }`}
                          >
                            <span className={`block truncate text-[13px] ${actif ? 'font-semibold text-encre' : 'font-medium text-encre'}`}>
                              {item.name}
                            </span>
                            <span className="mt-0.5 block truncate text-[12px] text-ardoise">{item.subject}</span>
                            <span className="mt-1.5 flex flex-wrap gap-1">
                              {item.source === 'custom' ? (
                                <Chip>Personnalisé · v{item.version}</Chip>
                              ) : (
                                <Chip>Intégré</Chip>
                              )}
                              {item.canvaTemplateActive && <Chip tone="noir">Canva en ligne</Chip>}
                              {item.canvaTemplateId && !item.canvaTemplateActive && <Chip>Brouillon Canva</Chip>}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>

          <p className={`${MUTED} border-t border-filet-clair px-3 py-2`}>
            {loading
              ? 'Connexion au serveur…'
              : `${filtered.length} sur ${total} modèle${total === 1 ? '' : 's'} · ${categories.length} catégorie${categories.length === 1 ? '' : 's'}`}
          </p>
        </aside>

        {/* ── Volet de droite : le modèle ouvert ─────────────────────────── */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-filet bg-surface shadow-[var(--rosera-shadow-card)]">
          {!creating && !selected ? (
            <EmptyState
              icon={<Mail size={28} aria-hidden="true" />}
              title="Aucun modèle ouvert"
              description="Choisissez un modèle dans la liste pour en voir l’aperçu, le contenu et ses versions."
            />
          ) : (
            <>
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-filet-clair px-5 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-[17px] font-semibold tracking-tight text-encre">
                    {creating ? 'Nouveau modèle' : selected?.name}
                  </h2>
                  <p className="mt-0.5 truncate text-[12px] text-ardoise">
                    {creating ? 'Brouillon jamais envoyé' : <span className="font-mono">{selected?.id}</span>}
                  </p>
                </div>

                {selected && !editing && (
                  <div className="flex flex-wrap gap-2">
                    {selected.source === 'custom' && (
                      <>
                        <Button size="sm" variant="secondary" icon={<Pencil size={15} aria-hidden="true" />} onClick={() => openEditEditor(selected)}>
                          Modifier
                        </Button>
                        <Button size="sm" variant="secondary" icon={<Copy size={15} aria-hidden="true" />} onClick={() => void duplicateTemplate(selected)}>
                          Dupliquer
                        </Button>
                        <Button size="sm" variant="danger" icon={<Trash2 size={15} aria-hidden="true" />} onClick={() => void removeTemplate(selected)}>
                          Supprimer
                        </Button>
                      </>
                    )}
                    {selected.source === 'embedded' && (
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-surface-muted px-3 py-2 text-[12px] text-ardoise">
                        <FileCode2 size={14} aria-hidden="true" /> Lecture seule
                      </span>
                    )}
                  </div>
                )}

                {editing && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => { setEditing(false); if (creating) setSelectedId(filtered[0]?.id ?? '') }}>
                      Annuler
                    </Button>
                    <Button size="sm" form="formulaire-modele" type="submit" loading={saving} icon={<Save size={15} aria-hidden="true" />}>
                      {saving ? 'Enregistrement…' : 'Enregistrer'}
                    </Button>
                  </div>
                )}
              </header>

              <nav aria-label="Sections du modèle" className="flex shrink-0 gap-1 overflow-x-auto border-b border-filet-clair px-3">
                {onglets.map((identifiant) => (
                  <button
                    key={identifiant}
                    type="button"
                    aria-current={tab === identifiant ? 'page' : undefined}
                    onClick={() => setTab(identifiant)}
                    className={`${FOCUS} -mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors ${
                      tab === identifiant
                        ? 'border-accent text-encre'
                        : 'border-transparent text-ardoise hover:text-encre'
                    }`}
                  >
                    {LIBELLES_ONGLETS[identifiant]}
                  </button>
                ))}
              </nav>

              {editing ? (
                /* L'éditeur enveloppe les deux onglets, pas seulement le sien :
                   le bouton « Enregistrer » de l'en-tête vise ce formulaire par
                   son `id`, et resterait sans effet si quitter l'onglet
                   Contenu le démontait. */
                <form
                  id="formulaire-modele"
                  onSubmit={(event) => void saveTemplate(event)}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
                >
                  {tab === 'contenu' && (
                    <div className="grid gap-4 p-5">
                      <div className="grid gap-4 md:grid-cols-3">
                        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                          Nom du modèle
                          <input required maxLength={120} value={editor.name} onChange={(event) => setEditor({ ...editor, name: event.target.value })} className={INPUT} />
                        </label>
                        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                          Catégorie
                          <select value={editor.category} onChange={(event) => setEditor({ ...editor, category: event.target.value })} className={INPUT}>
                            {CATEGORIES_MODELE.map((value) => <option key={value}>{value}</option>)}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                          Description
                          <input maxLength={500} value={editor.description} onChange={(event) => setEditor({ ...editor, description: event.target.value })} className={INPUT} />
                        </label>
                    </div>

                    <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                      Objet de l’e-mail
                      <input required maxLength={160} value={editor.design.subject} onChange={(event) => majDesign('subject', event.target.value)} className={INPUT} />
                    </label>
                    <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                      Pré-en-tête
                      <input maxLength={200} value={editor.design.preheader} onChange={(event) => majDesign('preheader', event.target.value)} className={INPUT} />
                      <span className={MUTED}>Première ligne affichée par la messagerie, après l’objet.</span>
                    </label>
                    <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                      Titre
                      <input required maxLength={120} value={editor.design.title} onChange={(event) => majDesign('title', event.target.value)} className={INPUT} />
                    </label>
                    <div className="flex flex-col gap-1.5">
                      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                        Message
                        <textarea required maxLength={8000} rows={9} value={editor.design.body} onChange={(event) => majDesign('body', event.target.value)} className={`${INPUT} resize-y py-2.5`} />
                      </label>
                      <span className={`${MUTED} block`}>Variables disponibles pour les modèles personnalisés :</span>
                      <ListeVariables variables={VARIABLES_MODELE_PERSONNALISE} />
                    </div>

                    <div className="grid gap-4 md:grid-cols-3">
                      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
                        Texte du bouton (facultatif)
                        <input maxLength={80} value={editor.design.actionLabel} onChange={(event) => majDesign('actionLabel', event.target.value)} className={INPUT} />
                      </label>
                      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre md:col-span-2">
                        Lien du bouton (HTTPS ou chemin interne)
                        <input type="text" maxLength={2048} value={editor.design.actionUrl} onChange={(event) => majDesign('actionUrl', event.target.value)} placeholder="https://rosera.ci/ ou /compte" className={INPUT} />
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-6 rounded-xl border border-filet-clair bg-surface-muted/50 p-4">
                      <label className="flex items-center gap-3 text-[13px] font-medium text-encre">
                        Couleur principale
                        <input type="color" value={editor.design.primaryColor} onChange={(event) => majDesign('primaryColor', event.target.value)} className="h-9 w-12 rounded border border-filet bg-surface p-1" />
                      </label>
                      <label className="flex items-center gap-3 text-[13px] font-medium text-encre">
                        Couleur de fond
                        <input type="color" value={editor.design.backgroundColor} onChange={(event) => majDesign('backgroundColor', event.target.value)} className="h-9 w-12 rounded border border-filet bg-surface p-1" />
                      </label>
                      <p className={`${MUTED} basis-full`}>
                        L’aperçu se met à jour pendant la frappe. Le contenu est du texte simple ; le rendu HTML applique
                        automatiquement l’échappement de sécurité.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" loading={saving} icon={<Save size={16} aria-hidden="true" />}>
                        {saving ? 'Enregistrement…' : 'Enregistrer'}
                      </Button>
                      <Button type="button" variant="secondary" icon={<Eye size={16} aria-hidden="true" />} onClick={() => setTab('apercu')}>
                        Voir l’aperçu
                      </Button>
                    </div>
                    </div>
                  )}

                  {tab === 'apercu' && (
                  <PanneauApercu
                    html={previewHtml}
                    chargement={previewLoading}
                    erreur={previewError}
                    largeur={largeurApercu}
                    onLargeur={setLargeurApercu}
                    titre={creating ? 'nouveau modèle' : selected?.name ?? ''}
                    fichierHtml={selected?.htmlFile}
                  />
                  )}
                </form>
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {tab === 'apercu' && (
                  <PanneauApercu
                    html={previewHtml}
                    chargement={previewLoading}
                    erreur={previewError}
                    largeur={largeurApercu}
                    onLargeur={setLargeurApercu}
                    titre={creating ? 'nouveau modèle' : selected?.name ?? ''}
                    fichierHtml={selected?.htmlFile}
                  />
                  )}

                  {tab === 'contenu' && selected && (
                    <dl className="px-5 py-3">
                      <Ligne label="Catégorie">{selected.category}</Ligne>
                      <Ligne label="Objet">{selected.subject}</Ligne>
                      {selected.description && <Ligne label="Description">{selected.description}</Ligne>}
                      <Ligne label="Déclencheur">{selected.trigger || '—'}</Ligne>
                      <Ligne label="Destinataire">{selected.recipient || '—'}</Ligne>
                      <Ligne label="Variables disponibles">
                        <ListeVariables variables={selected.availableVariables ?? VARIABLES_MODELE_PERSONNALISE} />
                      </Ligne>
                      <Ligne label="Source">
                        {selected.source === 'custom'
                          ? `Personnalisé · version ${selected.version} · ${selected.status}`
                          : 'Intégré au service Go'}
                      </Ligne>
                      {selected.htmlFile && (
                        <Ligne label="Fichiers">
                          <span className="font-mono text-[12px]">
                            {selected.htmlFile} · {selected.textFile} · {selected.layoutFile}
                          </span>
                        </Ligne>
                      )}
                      {selected.canvaTemplateId && (
                        <Ligne label="Canva">
                          {selected.canvaTemplateActive
                            ? `Actif · version publiée ${selected.canvaPublishedVersion}`
                            : `Brouillon · v${selected.canvaTemplateVersion}`}
                          {selected.canvaTemplateActive && selected.canvaTemplateVersion !== selected.canvaPublishedVersion
                            ? ` · v${selected.canvaTemplateVersion} en attente de publication`
                            : ''}
                        </Ligne>
                      )}
                    </dl>
                  )}

                  {tab === 'contenu' && selected?.source === 'embedded' && (
                    <p className="mx-5 mb-5 rounded-lg border border-status-warning-text/20 bg-status-warning px-4 py-3 text-[13px] leading-relaxed text-status-warning-text">
                      Les modèles intégrés Go restent protégés : leur contenu ne se modifie pas ici. Pour les changer,
                      créez une copie Canva depuis l’onglet Canva, testez-la, puis publiez-la explicitement.
                    </p>
                  )}

                  {/* ── Versions ───────────────────────────────────────────── */}
                  {tab === 'versions' && selected && (
                    <div className="p-5">
                      {versionsLoading ? (
                        <div className="grid gap-2" aria-busy="true">
                          {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-11" />)}
                        </div>
                      ) : versions.length === 0 ? (
                        <EmptyState
                          icon={<History size={24} aria-hidden="true" />}
                          title="Aucune version antérieure"
                          description="L’historique se remplit à chaque enregistrement du modèle."
                        />
                      ) : (
                        <ul className="grid gap-2">
                          {versions.map((version) => (
                            <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-filet-clair px-4 py-3 text-[13px]">
                              <span className="min-w-0">
                                <span className="font-medium text-encre">Version {version.version}</span>
                                <span className="block text-[12px] text-ardoise">
                                  {new Date(version.createdAt).toLocaleString('fr-FR')}
                                  {version.createdBy ? ` · ${version.createdBy}` : ''}
                                </span>
                              </span>
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<RotateCcw size={14} aria-hidden="true" />}
                                onClick={() => void restoreVersion(selected, version)}
                              >
                                Restaurer
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* ── Test ───────────────────────────────────────────────── */}
                  {tab === 'test' && selected && (
                    <form onSubmit={(event) => void sendTest(event, selected)} className="grid max-w-xl gap-4 p-5">
                      <label className="flex flex-col gap-1.5 text-[13px] font-medium text-encre">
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
                      <p className={MUTED}>
                        {selected.source === 'embedded' && selected.canvaTemplateHasHTML
                          ? 'Envoi du brouillon Canva avec des données fictives. Aucun changement de compte, commande ou paiement ne sera effectué.'
                          : 'Envoi du modèle avec des données fictives. Aucun changement de compte, commande ou paiement ne sera effectué.'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          loading={testing}
                          disabled={pendingTest?.status === 'en-attente' || selected.status === 'archive' || !testRecipient.trim()}
                          icon={<Send size={16} aria-hidden="true" />}
                        >
                          {testing ? 'Envoi en cours…' : 'Envoyer le test'}
                        </Button>
                        {pendingTest?.status === 'en-attente' && (
                          <Button type="button" variant="secondary" disabled={testing} onClick={() => void checkTestStatus()}>
                            Vérifier l’état
                          </Button>
                        )}
                      </div>
                      {pendingTest?.status === 'en-attente' && (
                        <p role="status" className="rounded-lg border border-filet-clair bg-surface-muted px-4 py-3 text-[13px] text-ardoise">
                          En file d’attente pour {pendingTest.recipient}. La confirmation du fournisseur n’est pas encore arrivée.
                        </p>
                      )}
                      {selected.status === 'archive' && (
                        <p className={MUTED}>Ce modèle est archivé : l’envoi de test est désactivé.</p>
                      )}
                    </form>
                  )}

                  {/* ── Canva ──────────────────────────────────────────────── */}
                  {tab === 'canva' && selected && (
                    <div className="grid gap-4 p-5">
                      <p className="text-[13px] leading-relaxed text-ardoise">
                        {canvaLoading
                          ? 'Vérification de la connexion Canva…'
                          : canvaStatus?.connected
                            ? 'Canva s’ouvre dans un onglet dédié. Modifiez le design, revenez ici pour l’importer et le tester : les e-mails envoyés aux clients ne changent qu’après une publication explicite.'
                            : canvaStatus?.configured
                              ? 'L’application Canva est configurée sur le serveur, mais aucun compte Canva n’est encore connecté.'
                              : 'Il manque les identifiants Canva côté backend. Configurez les variables CANVA_* indiquées dans la documentation du backend.'}
                      </p>

                      {!canvaLoading && canvaStatus?.configured && (
                        <div className="flex flex-wrap items-center gap-3">
                          <Button
                            variant={canvaStatus.connected ? 'secondary' : 'primary'}
                            onClick={() => void connectCanva()}
                          >
                            {canvaStatus.connected ? 'Reconnecter Canva' : 'Connecter Canva'}
                          </Button>
                          {canvaStatus.connected && (
                            /* Le lien reste offert une fois connecté : un design
                               s'ouvre avec le compte Canva du navigateur, pas
                               avec celui qui a autorisé l'application. Quand
                               les deux diffèrent, Canva répond 403, et
                               reconnecter depuis le bon compte est le seul
                               remède depuis ici. */
                            <span className={MUTED}>
                              À refaire si Canva refuse d’ouvrir un design : la connexion doit porter le compte
                              avec lequel vous êtes identifiée dans ce navigateur.
                            </span>
                          )}
                        </div>
                      )}

                      {!canvaLoading && canvaStatus?.configured && (
                        <div className="grid gap-3 rounded-xl border border-filet-clair bg-surface-muted px-4 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-[13px] font-medium text-encre">Diagnostic de l’import</p>
                              <p className={MUTED}>
                                Rejoue les étapes une par une, sans rien enregistrer, et indique laquelle bloque.
                              </p>
                            </div>
                            <Button
                              variant="secondary"
                              loading={diagnosticEnCours}
                              disabled={diagnosticEnCours || canvaOccupe}
                              icon={<Stethoscope size={16} aria-hidden="true" />}
                              onClick={() => void lancerDiagnostic(selected)}
                            >
                              {diagnosticEnCours ? 'Analyse…' : 'Lancer le diagnostic'}
                            </Button>
                          </div>

                          {diagnostic && (
                            <div className="grid gap-2" role="status" aria-live="polite">
                              <ol className="grid gap-1">
                                {diagnostic.etapes.map((etape) => (
                                  <li
                                    key={etape.etape}
                                    className="flex gap-2 rounded-lg bg-canvas px-3 py-2 text-[12px] leading-relaxed"
                                  >
                                    <span aria-hidden="true" className="shrink-0">
                                      {etape.etat === 'ok' ? '✅' : etape.etat === 'echec' ? '❌' : '⏭️'}
                                    </span>
                                    <span className="min-w-0">
                                      <span className="font-medium text-encre">{etape.libelle}</span>
                                      <span className="sr-only">
                                        {etape.etat === 'ok'
                                          ? ' : réussie'
                                          : etape.etat === 'echec'
                                            ? ' : en échec'
                                            : ' : non exécutée'}
                                      </span>
                                      {etape.detail && (
                                        <span
                                          className={
                                            etape.etat === 'echec'
                                              ? ' block text-status-danger-text'
                                              : ' block text-ardoise'
                                          }
                                        >
                                          {etape.detail}
                                        </span>
                                      )}
                                    </span>
                                  </li>
                                ))}
                              </ol>
                              <p
                                className={`rounded-lg px-3 py-2 text-[12px] leading-relaxed ${
                                  diagnostic.reussi && !diagnostic.fidelite?.aVerifier.length
                                    ? 'bg-status-success text-status-success-text'
                                    : 'bg-status-danger text-status-danger-text'
                                }`}
                              >
                                <strong>{diagnostic.conclusion}</strong>
                                {diagnostic.aSuivre && <> {diagnostic.aSuivre}</>}
                              </p>

                              {diagnostic.fidelite && (
                                <div className="grid gap-2">
                                  <p className="text-[12px] text-ardoise">{diagnostic.fidelite.resume}</p>

                                  {diagnostic.fidelite.aVerifier.length > 0 && (
                                    <div className="grid gap-1 rounded-lg border border-status-danger-text/20 bg-status-danger px-3 py-2">
                                      <p className="text-[12px] font-medium text-status-danger-text">
                                        Pertes inattendues — {diagnostic.fidelite.aVerifier.length}
                                      </p>
                                      <ul className="grid gap-1">
                                        {diagnostic.fidelite.aVerifier.map((perte, index) => (
                                          <li key={`${perte.categorie}-${perte.libelle}-${index}`} className="text-[12px] leading-relaxed text-status-danger-text">
                                            <span className="font-medium">{perte.categorie} · {perte.libelle}</span>
                                            <span className="block opacity-80">{perte.detail}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}

                                  {diagnostic.fidelite.attendues.length > 0 && (
                                    <details className="rounded-lg bg-canvas px-3 py-2">
                                      <summary className="cursor-pointer text-[12px] text-ardoise">
                                        Retraits volontaires — {diagnostic.fidelite.attendues.length} (ce qui doit disparaître)
                                      </summary>
                                      <ul className="mt-2 grid gap-1">
                                        {diagnostic.fidelite.attendues.map((perte, index) => (
                                          <li key={`${perte.categorie}-${perte.libelle}-${index}`} className="text-[12px] leading-relaxed text-ardoise">
                                            <span className="font-medium text-encre">{perte.libelle}</span>
                                            <span className="block">{perte.detail}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </details>
                                  )}
                                </div>
                              )}

                              {diagnostic.exportHtml && diagnostic.emailHtml && (
                                <div className="grid gap-2">
                                  <p className="text-[12px] font-medium text-encre">
                                    Comparaison visuelle
                                  </p>
                                  <p className={MUTED}>
                                    À gauche la maquette Canva telle qu’exportée, à droite l’e-mail réellement
                                    produit. C’est ce HTML de droite qui part aux clientes.
                                  </p>
                                  <div className="grid gap-2 md:grid-cols-2">
                                    {([
                                      ['Design Canva (source)', diagnostic.exportHtml],
                                      ['E-mail produit (envoyé)', diagnostic.emailHtml],
                                    ] as const).map(([titre, html]) => (
                                      <figure key={titre} className="grid gap-1">
                                        <figcaption className={MUTED}>{titre}</figcaption>
                                        <iframe
                                          title={titre}
                                          srcDoc={html}
                                          sandbox=""
                                          referrerPolicy="no-referrer"
                                          className="h-80 w-full rounded-lg border border-filet-clair bg-white"
                                        />
                                      </figure>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {canvaStatus?.connected && (
                        <>
                          {canvaBusyAction === 'import' && (
                            <div role="status" aria-live="polite" className="grid gap-2 rounded-xl border border-filet-clair bg-surface-muted px-4 py-3">
                              <p className="text-[12px] text-ardoise">
                                Canva prépare l’export, puis ROSERA l’importe. Cela peut prendre jusqu’à une minute.
                              </p>
                              <progress aria-label="Import Canva en cours" className="h-2 w-full accent-accent" />
                            </div>
                          )}

                          <div className="flex flex-wrap gap-2">
                            {selected.source === 'embedded' && !selected.canvaTemplateId ? (
                              <Button
                                loading={canvaBusyAction === 'create'}
                                disabled={canvaOccupe}
                                icon={<Copy size={16} aria-hidden="true" />}
                                onClick={() => void createCanvaCopy(selected)}
                              >
                                {canvaBusyAction === 'create' ? 'Création…' : 'Créer une copie Canva'}
                              </Button>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  loading={canvaBusyAction === 'open'}
                                  disabled={canvaOccupe}
                                  icon={<ExternalLink size={16} aria-hidden="true" />}
                                  onClick={() => void openCanvaDesign(selected)}
                                >
                                  {(selected.source === 'embedded' ? selected.canvaTemplateHasDesign : selected.hasCanvaDesign)
                                    ? 'Ouvrir dans Canva'
                                    : 'Créer dans Canva'}
                                </Button>
                                <Button
                                  variant="secondary"
                                  loading={canvaBusyAction === 'import'}
                                  disabled={
                                    canvaOccupe ||
                                    !(selected.source === 'embedded' ? selected.canvaTemplateHasDesign : selected.hasCanvaDesign)
                                  }
                                  icon={<Upload size={16} aria-hidden="true" />}
                                  onClick={() => void importCanvaExport(selected)}
                                >
                                  {canvaBusyAction === 'import' ? 'Import…' : 'Importer depuis Canva'}
                                </Button>
                                {(selected.source === 'embedded' ? selected.canvaTemplateHasHTML : selected.hasCanvaHTML) &&
                                  (!selected.canvaTemplateActive ||
                                    selected.canvaTemplateVersion !== selected.canvaPublishedVersion) && (
                                    <Button
                                      loading={canvaBusyAction === 'publish'}
                                      disabled={canvaOccupe}
                                      onClick={() => void publishCanvaDraft(selected)}
                                    >
                                      {canvaBusyAction === 'publish' ? 'Publication…' : 'Publier pour les clients'}
                                    </Button>
                                  )}
                                {selected.canvaTemplateActive && (
                                  <Button
                                    variant="danger"
                                    loading={canvaBusyAction === 'unpublish'}
                                    disabled={canvaOccupe}
                                    icon={<PowerOff size={16} aria-hidden="true" />}
                                    onClick={() => void unpublishCanvaDraft(selected)}
                                  >
                                    {canvaBusyAction === 'unpublish' ? 'Désactivation…' : 'Désactiver Canva'}
                                  </Button>
                                )}
                              </>
                            )}
                          </div>

                          <div className="rounded-lg border border-status-warning-text/20 bg-status-warning px-4 py-3 text-[13px] leading-relaxed text-status-warning-text">
                            <p>
                              Une copie Canva importée reste un brouillon isolé jusqu’à sa publication. Ajoutez dans Canva
                              les variables dont ce gabarit a besoin pour conserver les informations propres au message.
                            </p>
                            <div className="mt-2">
                              <ListeVariables variables={selected.availableVariables ?? VARIABLES_MODELE_PERSONNALISE} />
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <div className="mt-4">
        <SourceNotice source="serveur" fichier="API /v1/admin/email-templates · catalogue Go + modèles personnalisés" />
      </div>
    </>
  )
}
