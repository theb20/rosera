import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import {
  AlertTriangle, ArrowDownWideNarrow, ArrowUpWideNarrow, CheckCircle2, ChevronDown, Clock,
  Download, FileSpreadsheet, History, ImagePlus, LogOut, Plus, RefreshCw, Search, Send,
  Trash2, Undo2, Upload, X,
} from 'lucide-react'
import readXlsxFile from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'
import { api, clearToken, getToken, type Catalog, type Category, type Merchant, type Product, type Revision, type RevisionStatus } from './api'
import type { Variant } from './api'
import { messageOf } from './errors'
import Login from './Login'
import './newstyles.css'

const pageSize = 50
const editableColumns = ['sku', 'name', 'price', 'promoPrice', 'stock'] as const

type StatusTone = 'neutral' | 'pending' | 'success' | 'danger'

const revisionStatuses: Record<RevisionStatus, { label: string; tone: StatusTone; detail: string }> = {
  draft: {
    label: 'Brouillon modifiable',
    tone: 'neutral',
    detail: 'Cette version n’est visible que de vous. Soumettez-la à ROSERA pour lancer la validation.',
  },
  submitted: {
    label: 'Soumis à ROSERA',
    tone: 'pending',
    detail: 'ROSERA a bien reçu votre catalogue. L’examen va démarrer : aucune action de votre part pour le moment.',
  },
  in_review: {
    label: 'En cours d’examen',
    tone: 'pending',
    detail: 'Une équipe ROSERA vérifie vos fiches produits (catégories, prix, visuels, descriptions).',
  },
  pending_approval: {
    label: 'En attente d’approbation finale',
    tone: 'pending',
    detail: 'L’examen est terminé. Il ne manque plus que l’approbation finale de ROSERA.',
  },
  approved: {
    label: 'Approuvé',
    tone: 'success',
    detail: 'Votre catalogue est approuvé. Il sera mis en ligne par ROSERA lors de la prochaine publication.',
  },
  rejected: {
    label: 'Refusé',
    tone: 'danger',
    detail: 'ROSERA n’a pas retenu cette version. Le motif est indiqué ci-dessous : corrigez-le puis soumettez à nouveau.',
  },
  published: {
    label: 'Publié en ligne',
    tone: 'success',
    detail: 'Cette version est en ligne sur la boutique ROSERA.',
  },
}

const reviewSteps: Array<{ status: RevisionStatus; label: string }> = [
  { status: 'draft', label: 'Brouillon' },
  { status: 'submitted', label: 'Soumis' },
  { status: 'in_review', label: 'Examen' },
  { status: 'pending_approval', label: 'Approbation' },
  { status: 'published', label: 'Publié' },
]

function statusLabel(status: RevisionStatus) {
  return revisionStatuses[status]?.label ?? status.replaceAll('_', ' ')
}

function stepIndexOf(status: RevisionStatus) {
  if (status === 'approved') return reviewSteps.length - 2
  if (status === 'rejected') return 2
  const index = reviewSteps.findIndex((step) => step.status === status)
  return index < 0 ? 0 : index
}

function formatMoment(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function ReviewStatusPanel({ current, history }: { current: Revision; history: Revision[] }) {
  const [showHistory, setShowHistory] = useState(false)
  const currentStatus = revisionStatuses[current.status] ?? revisionStatuses.draft
  // Une version refusée est aussitôt recopiée dans un nouveau brouillon :
  // on remonte donc la dernière décision de ROSERA pour que le motif reste lisible.
  const lastDecision = history.find(
    (revision) => revision.id !== current.id && (revision.status === 'rejected' || revision.status === 'published'),
  )
  const blockingNote = current.status === 'rejected'
    ? current
    : lastDecision?.status === 'rejected'
      ? lastDecision
      : undefined
  const activeStep = stepIndexOf(current.status)

  return (
    <section className="review-panel" aria-label="Suivi de validation ROSERA">
      <div className="review-head">
        <div>
          <p className="eyebrow">SUIVI DE VALIDATION</p>
          <h2>Version {current.version} · {currentStatus.label}</h2>
          <p className="muted">{currentStatus.detail}</p>
        </div>
        <span className={`status-chip tone-${currentStatus.tone}`}>
          {currentStatus.tone === 'success' ? <CheckCircle2 size={13} /> : currentStatus.tone === 'danger' ? <AlertTriangle size={13} /> : <Clock size={13} />}
          {currentStatus.label}
        </span>
      </div>

      <ol className={`review-steps ${current.status === 'rejected' ? 'is-rejected' : ''}`}>
        {reviewSteps.map((step, index) => (
          <li
            key={step.status}
            className={index < activeStep ? 'done' : index === activeStep ? 'active' : ''}
            aria-current={index === activeStep ? 'step' : undefined}
          >
            <span className="dot" aria-hidden="true" />
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      {blockingNote && (
        <div className="review-note danger" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>Version {blockingNote.version} refusée par ROSERA{formatMoment(blockingNote.updatedAt) && ` le ${formatMoment(blockingNote.updatedAt)}`}</strong>
            <p>{blockingNote.reviewNote.trim() || 'Aucun motif n’a été précisé. Contactez ROSERA pour en connaître la raison.'}</p>
            <p className="muted">Corrigez les points signalés dans le brouillon ci-dessous, puis cliquez sur « Soumettre à ROSERA ».</p>
          </div>
        </div>
      )}

      {!blockingNote && current.reviewNote.trim() && (
        <div className="review-note" role="status">
          <strong>Message de ROSERA</strong>
          <p>{current.reviewNote.trim()}</p>
        </div>
      )}

      {!blockingNote && lastDecision?.status === 'published' && (
        <p className="review-last-published">
          <CheckCircle2 size={14} aria-hidden="true" />
          Version {lastDecision.version} en ligne depuis le {formatMoment(lastDecision.publishedAt ?? lastDecision.updatedAt)}.
        </p>
      )}

      {history.length > 1 && (
        <>
          <button type="button" className="review-history-toggle" onClick={() => setShowHistory((value) => !value)} aria-expanded={showHistory}>
            <History size={14} /> {showHistory ? 'Masquer l’historique' : `Voir l’historique des ${history.length} versions`}
          </button>
          {showHistory && (
            <ul className="review-history">
              {history.map((revision) => (
                <li key={revision.id}>
                  <span className={`status-chip tone-${(revisionStatuses[revision.status] ?? revisionStatuses.draft).tone}`}>{statusLabel(revision.status)}</span>
                  <strong>Version {revision.version}</strong>
                  <span className="muted">
                    {revision.publishedAt
                      ? `Publiée le ${formatMoment(revision.publishedAt)}`
                      : revision.submittedAt
                        ? `Soumise le ${formatMoment(revision.submittedAt)}`
                        : `Créée le ${formatMoment(revision.createdAt)}`}
                  </span>
                  {revision.reviewNote.trim() && <p className="review-history-note">{revision.reviewNote.trim()}</p>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

function parsePrice(value: string) {
  const parsed = Number(value.replace(',', '.'))
  return Number.isFinite(parsed) ? Math.round(parsed) : Number.NaN
}

function csvEscape(value: unknown) {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        cell += character
      }
    } else if (character === '"') {
      quoted = true
    } else if (character === ',') {
      row.push(cell)
      cell = ''
    } else if (character === '\n') {
      row.push(cell.replace(/\r$/, ''))
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += character
    }
  }
  if (quoted) throw new Error('Le fichier CSV contient un guillemet non fermé.')
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ''))
    rows.push(row)
  }
  return rows
}

function rowsToImport(rows: unknown[][], categories: Category[]) {
  const [header, ...data] = rows
  if (!header) throw new Error('Le fichier est vide.')
  const keys = header.map((value) => String(value ?? '').trim().toLowerCase())
  const column = (key: string) => keys.findIndex((value) => value === key.toLowerCase())
  const read = (row: unknown[], key: string) => {
    const index = column(key)
    return index < 0 ? '' : String(row[index] ?? '').trim()
  }
  const products = data.filter((row) => row.some((value) => String(value ?? '').trim() !== '')).map((row) => {
    const price = parsePrice(read(row, 'price'))
    const promoValue = read(row, 'promoPrice')
    const promoPrice = promoValue ? parsePrice(promoValue) : undefined
    const variantsValue = read(row, 'variants')
    const imagesValue = read(row, 'images')
    const variants = variantsValue ? parseVariants(variantsValue) : []
    let images: string[] = []
    if (imagesValue) {
      try {
        const parsed: unknown = JSON.parse(imagesValue)
        if (!Array.isArray(parsed) || !parsed.every((item): item is string => typeof item === 'string')) {
          throw new Error('invalid image ids')
        }
        images = parsed
      } catch {
        throw new Error(`Images invalides pour « ${read(row, 'name') || read(row, 'sku')} ».`)
      }
    }
    if (variantsValue && !variants) throw new Error(`Variantes invalides pour « ${read(row, 'name') || read(row, 'sku')} ».`)
    return {
      sku: read(row, 'sku'),
      name: read(row, 'name'),
      brand: read(row, 'brand'),
      categoryId: read(row, 'categoryId'),
      subcategoryId: read(row, 'subcategoryId'),
      typeId: read(row, 'typeId'),
      description: read(row, 'description'),
      price,
      ...(promoPrice === undefined ? {} : { promoPrice }),
      stock: Number(read(row, 'stock')),
      variants: variants ?? [],
      images,
    }
  })
  if (products.length === 0 || products.length > 500) {
    throw new Error('Importez entre 1 et 500 produits par fichier.')
  }
  for (const product of products) {
    const category = categories.find((item) => item.id === product.categoryId)
    const subcategory = category?.subcategories.find((item) => item.id === product.subcategoryId)
    if (!category || !subcategory) {
      throw new Error(`Catégorie ou sous-catégorie inconnue pour « ${product.name || product.sku} ».`)
    }
    if (!product.typeId && subcategory.types[0]) product.typeId = subcategory.types[0].id
    if (subcategory.types.length && !subcategory.types.some((item) => item.id === product.typeId)) {
      throw new Error(`Type de produit inconnu pour « ${product.name || product.sku} ».`)
    }
  }
  return products
}

function parseVariants(value: string): Variant[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const variants: Variant[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') return null
    const record = item as Record<string, unknown>
    if (typeof record.stock !== 'number' || typeof record.sku !== 'string') return null
    const label = typeof record.label === 'string' ? record.label : undefined
    const name = typeof record.name === 'string' ? record.name : ''
    const value = typeof record.value === 'string' ? record.value : ''
    const price = typeof record.price === 'number' ? record.price : undefined
    if (!label && (!name || !value)) return null
    variants.push({ name, value, sku: record.sku, stock: record.stock, ...(label ? { label } : {}), ...(price === undefined ? {} : { price }) })
  }
  return variants
}

function VariantEditor({
  variants,
  disabled,
  onSave,
  onError,
}: {
  variants: Variant[]
  disabled: boolean
  onSave: (variants: Variant[]) => void
  onError: (message: string) => void
}) {
  const [draft, setDraft] = useState(JSON.stringify(variants))
  useEffect(() => setDraft(JSON.stringify(variants)), [variants])
  return (
    <details>
      <summary>{variants.length} <ChevronDown size={12} /></summary>
      <textarea
        disabled={disabled}
        aria-label="Variantes au format JSON"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const parsed = parseVariants(draft)
          if (!parsed) {
            onError('Le JSON des variantes est invalide. Chaque variante doit contenir un libellé et un stock.')
            setDraft(JSON.stringify(variants))
            return
          }
          onSave(parsed)
        }}
        rows={3}
      />
    </details>
  )
}

function ImagePreview({ id }: { id?: string }) {
  const [source, setSource] = useState('')
  useEffect(() => {
    if (!id) {
      setSource('')
      return
    }
    let active = true
    let objectURL = ''
    api.image(id).then((value) => {
      objectURL = value
      if (active) setSource(value)
      else URL.revokeObjectURL(value)
    }).catch(() => {
      if (active) setSource('')
    })
    return () => {
      active = false
      if (objectURL) URL.revokeObjectURL(objectURL)
    }
  }, [id])
  return source ? <img src={source} alt="" className="product-thumb" /> : <span className="product-thumb product-thumb-empty">—</span>
}

export default function App() {
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [checking, setChecking] = useState(Boolean(getToken()))
  const [categories, setCategories] = useState<Category[]>([])
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [sort, setSort] = useState<'name' | 'price' | 'stock'>('name')
  const [ascending, setAscending] = useState(true)
  const [page, setPage] = useState(0)
  const [bulkPrice, setBulkPrice] = useState('')
  const [bulkStock, setBulkStock] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [historyCount, setHistoryCount] = useState(0)
  const undoHistory = useRef<Product[][]>([])
  const focusSnapshot = useRef<Product[] | null>(null)
  const productsRef = useRef(products)
  productsRef.current = products
  const importRef = useRef<HTMLInputElement>(null)

  const loadWorkspace = useCallback(async () => {
    setError('')
    const [categoryResult, catalogResult, revisionResult] = await Promise.all([
      api.categories(),
      api.catalog(),
      api.revisions().catch(() => ({ items: [] as Revision[] })),
    ])
    setCategories(categoryResult.items)
    setCatalog(catalogResult)
    setProducts(catalogResult.items)
    setRevisions(revisionResult.items)
  }, [])

  useEffect(() => {
    if (!getToken()) {
      setChecking(false)
      return
    }
    let active = true
    api.me().then((identity) => {
      if (active) setMerchant(identity)
    }).catch(() => {
      clearToken()
    }).finally(() => {
      if (active) setChecking(false)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!merchant) return
    loadWorkspace().catch((cause) => setError(messageOf(cause)))
  }, [merchant, loadWorkspace])

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    const filtered = products.filter((product) =>
      (!categoryFilter || product.categoryId === categoryFilter) &&
      (!query || `${product.name} ${product.sku} ${product.brand}`.toLocaleLowerCase().includes(query)),
    )
    filtered.sort((left, right) => {
      const result = sort === 'price' ? left.price - right.price : sort === 'stock' ? left.stock - right.stock : left.name.localeCompare(right.name)
      return ascending ? result : -result
    })
    return filtered
  }, [products, search, categoryFilter, sort, ascending])
  const pageCount = Math.max(1, Math.ceil(visibleProducts.length / pageSize))
  const pageProducts = visibleProducts.slice(page * pageSize, (page + 1) * pageSize)
  const isDraft = catalog?.revision.status === 'draft'
  const canCreateDraft = ['submitted', 'in_review', 'pending_approval', 'approved'].includes(catalog?.revision.status ?? '')

  const remember = (snapshot: Product[]) => {
    undoHistory.current = [...undoHistory.current.slice(-19), snapshot]
    setHistoryCount(undoHistory.current.length)
  }

  const updateLocal = (id: string, patch: Partial<Product>) => {
    setProducts((current) => current.map((product) => product.id === id ? { ...product, ...patch } : product))
  }

  const saveEditedProduct = async (product: Product) => {
    try {
      await api.updateProduct(product)
      setNotice(`Modifications de « ${product.name} » enregistrées.`)
      setError('')
    } catch (cause) {
      setError(messageOf(cause))
      await loadWorkspace().catch((loadError) => setError(messageOf(loadError)))
    }
  }

  const beginEdit = () => {
    focusSnapshot.current ??= productsRef.current
  }

  const endEdit = (id: string) => {
    const product = productsRef.current.find((item) => item.id === id)
    if (focusSnapshot.current) remember(focusSnapshot.current)
    focusSnapshot.current = null
    if (product) void saveEditedProduct(product)
  }

  const addProduct = async () => {
    if (!categories.length || !categories[0]?.subcategories[0]) {
      setError('Les catégories ROSERA ne sont pas disponibles.')
      return
    }
    const category = categories[0]
    const subcategory = category.subcategories[0]
    remember(products)
    setBusy(true)
    setError('')
    try {
      await api.createProducts([{
        sku: `SKU-${Date.now()}`, name: 'Nouveau produit', brand: '',
        categoryId: category.id, subcategoryId: subcategory.id, typeId: subcategory.types[0]?.id ?? '',
        description: '', price: 100, stock: 0, variants: [], images: [],
      }])
      await loadWorkspace()
      setNotice('Produit ajouté au brouillon.')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const createDraft = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const nextCatalog = await api.createDraft()
      setCatalog(nextCatalog)
      setProducts(nextCatalog.items)
      setRevisions((await api.revisions().catch(() => ({ items: revisions }))).items)
      setSelected(new Set())
      setPage(0)
      undoHistory.current = []
      setHistoryCount(0)
      focusSnapshot.current = null
      setNotice(`Brouillon v${nextCatalog.revision.version} créé. La version soumise reste inchangée pour ROSERA.`)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const removeSelected = async () => {
    if (!selected.size || !window.confirm(`Supprimer ${selected.size} produit(s) du brouillon ?`)) return
    remember(products)
    setBusy(true)
    try {
      await api.bulkDelete([...selected])
      setSelected(new Set())
      await loadWorkspace()
      setNotice('Produits supprimés du brouillon.')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const applyBulk = async () => {
    const ids = [...selected]
    const changes: { price?: number; stock?: number } = {}
    if (bulkPrice.trim()) changes.price = parsePrice(bulkPrice)
    if (bulkStock.trim()) changes.stock = Number(bulkStock)
    if (!ids.length || (!('price' in changes) && !('stock' in changes)) ||
      (changes.price !== undefined && (!Number.isFinite(changes.price) || changes.price <= 0)) ||
      (changes.stock !== undefined && (!Number.isInteger(changes.stock) || changes.stock < 0))) {
      setError('Saisissez un prix et/ou un stock valide pour la sélection.')
      return
    }
    remember(products)
    setBusy(true)
    try {
      await api.bulkUpdate(ids, changes)
      setBulkPrice('')
      setBulkStock('')
      await loadWorkspace()
      setNotice(`${ids.length} produit(s) modifié(s).`)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    const previous = undoHistory.current.pop()
    if (!previous) return
    setHistoryCount(undoHistory.current.length)
    const oldById = new Map(previous.map((product) => [product.id, product]))
    const currentById = new Map(products.map((product) => [product.id, product]))
    const removed = products.filter((product) => !oldById.has(product.id)).map((product) => product.id)
    const restored = previous.filter((product) => !currentById.has(product.id))
    const changed = previous.filter((product) => currentById.has(product.id) &&
      JSON.stringify(product) !== JSON.stringify(currentById.get(product.id)))
    setBusy(true)
    try {
      if (removed.length) await api.bulkDelete(removed)
      if (restored.length) {
        await api.createProducts(restored.map(({ id: _id, publicId: _publicId, validationStatus: _status, ...product }) => product))
      }
      for (const product of changed) await api.updateProduct(product)
      await loadWorkspace()
      setNotice('Dernière modification annulée.')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const applyPaste = async (event: ClipboardEvent<HTMLTableElement>) => {
    if (!isDraft) return
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    const rowIndex = Number(target.dataset.rowIndex)
    const columnIndex = Number(target.dataset.pasteColumn)
    if (!Number.isInteger(rowIndex) || !Number.isInteger(columnIndex)) return
    const text = event.clipboardData.getData('text/plain')
    if (!text.includes('\t') && !text.includes('\n')) return
    event.preventDefault()
    const rows = text.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
    const currentSnapshot = products
    const affected: Product[] = []
    const next = [...products]
    for (const [offset, values] of rows.entries()) {
      const row = pageProducts[rowIndex + offset]
      if (!row) continue
      const current = next.find((item) => item.id === row.id)
      if (!current) continue
      let changed: Product = current
      for (const [valueIndex, value] of values.entries()) {
        const field = editableColumns[columnIndex + valueIndex]
        if (!field) continue
        const cellValue = value.trim()
        switch (field) {
          case 'sku':
            changed = { ...changed, sku: cellValue }
            break
          case 'name':
            changed = { ...changed, name: cellValue }
            break
          case 'price': {
            const price = parsePrice(cellValue)
            if (Number.isFinite(price)) changed = { ...changed, price }
            break
          }
          case 'promoPrice': {
            const promoPrice = parsePrice(cellValue)
            if (Number.isFinite(promoPrice)) changed = { ...changed, promoPrice }
            break
          }
          case 'stock': {
            const stock = Number(cellValue)
            if (Number.isInteger(stock) && stock >= 0) changed = { ...changed, stock }
            break
          }
        }
      }
      const index = next.findIndex((item) => item.id === row.id)
      next[index] = changed
      affected.push(changed)
    }
    setProducts(next)
    remember(currentSnapshot)
    for (const product of affected) await saveEditedProduct(product)
  }

  const uploadImage = async (product: Product, file?: File) => {
    if (!file) return
    if (product.images.length >= 4) {
      setError('Un produit peut contenir au maximum quatre images.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const image = await api.uploadImage(file)
      const updated = { ...product, images: [...product.images, image.id] }
      remember(products)
      await api.updateProduct(updated)
      updateLocal(product.id, { images: updated.images })
      setNotice('Image ajoutée au brouillon.')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const removeImage = async (product: Product) => {
    if (!product.images.length) return
    remember(products)
    const updated = { ...product, images: product.images.slice(1) }
    setBusy(true)
    try {
      await api.updateProduct(updated)
      updateLocal(product.id, { images: updated.images })
      setNotice('Image retirée du brouillon.')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const importFile = async (file?: File) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const rows = file.name.toLowerCase().endsWith('.csv')
        ? parseCsv(await file.text())
        : (await readXlsxFile(file))[0]?.data ?? []
      const imported = rowsToImport(rows, categories)
      remember(products)
      await api.createProducts(imported)
      await loadWorkspace()
      setNotice(`${imported.length} produit(s) importé(s) dans le brouillon.`)
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
      if (importRef.current) importRef.current.value = ''
    }
  }

  const exportCsv = () => {
    const header = ['sku', 'name', 'brand', 'categoryId', 'subcategoryId', 'typeId', 'price', 'promoPrice', 'stock', 'description', 'variants', 'images']
    const rows = products.map((product) => [
      product.sku, product.name, product.brand, product.categoryId, product.subcategoryId, product.typeId,
      product.price, product.promoPrice ?? '',
      product.stock, product.description, JSON.stringify(product.variants), JSON.stringify(product.images),
    ])
    const content = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n')
    const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' })
    const href = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = href
    anchor.download = 'catalogue-rosera.csv'
    anchor.click()
    URL.revokeObjectURL(href)
  }

  const exportXlsx = async () => {
    const header = ['sku', 'name', 'brand', 'categoryId', 'subcategoryId', 'typeId', 'price', 'promoPrice', 'stock', 'description', 'variants', 'images']
    const data = products.map((product) => [
      product.sku, product.name, product.brand, product.categoryId, product.subcategoryId, product.typeId,
      product.price, product.promoPrice ?? null,
      product.stock, product.description, JSON.stringify(product.variants), JSON.stringify(product.images),
    ])
    try {
      await writeXlsxFile([{ sheet: 'Produits', data: [header, ...data] }])
        .toFile('catalogue-rosera.xlsx')
    } catch (cause) {
      setError(messageOf(cause))
    }
  }

  const submitRevision = async () => {
    if (!window.confirm('Transmettre ce brouillon à ROSERA pour contrôle ? Il sera verrouillé pendant l’analyse.')) return
    setBusy(true)
    setError('')
    try {
      await api.submit()
      await loadWorkspace()
      setNotice('Catalogue transmis à ROSERA. Suivez son avancement dans « Suivi de validation ».')
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    try {
      await api.logout()
    } catch (cause) {
      setError(messageOf(cause))
    } finally {
      clearToken()
    }
    setMerchant(null)
    setCatalog(null)
    setProducts([])
  }

  if (checking) return <div className="center-screen">Vérification de la session…</div>
  if (!merchant) return <Login onLogin={(identity) => setMerchant(identity)} />
  if (!catalog) return <div className="center-screen">{error ? <p role="alert">{error}</p> : 'Chargement du catalogue…'}</div>

  return (
    
    <main className="app-shell beauty-dashboard">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark small">R</div>
          <div className="brand-copy">
            <strong>ROSERA</strong>
            <span>MERCHANT STUDIO</span>
          </div>
        </div>

        <div className="merchant-identity">
          <div className="merchant-avatar">
            {merchant.name?.charAt(0)?.toUpperCase()}
          </div>
          <span>{merchant.name}</span>
          <button
            type="button"
            onClick={() => void signOut()}
            title="Se déconnecter"
          >
            <LogOut size={17} />
          </button>
        </div>
      </header>

      <section className="workspace">

        <div className="title-row">
          <div className="page-heading">
            <p className="eyebrow">
              ROSERA / ESPACE MARCHAND / CATALOGUE
            </p>

            <h1>Votre univers produits.</h1>

            <p className="muted">
              Gérez vos références, ajustez vos prix et préparez
              votre catalogue pour validation.
            </p>
          </div>

          <div className="heading-status">
            <span className="status-caption">VERSION {catalog.revision.version}</span>
            <span className={`status-chip ${
              isDraft ? 'status-draft' : 'status-locked'
            }`}>
              {statusLabel(catalog.revision.status)}
            </span>
          </div>
        </div>

        {error && (
          <div role="alert" className="alert alert-error">
            <span>{error}</span>
            <button onClick={() => setError('')} aria-label="Fermer">
              <X size={16} />
            </button>
          </div>
        )}

        {notice && (
          <div role="status" className="alert alert-success">
            <span>{notice}</span>
            <button onClick={() => setNotice('')} aria-label="Fermer">
              <X size={16} />
            </button>
          </div>
        )}

        <ReviewStatusPanel
          current={catalog.revision}
          history={revisions.length ? revisions : [catalog.revision]}
        />

        <section className="catalog-toolbar" aria-label="Outils du catalogue">

          <div className="toolbar-top">
            <div className="catalog-section-title">
              <span className="section-kicker">COLLECTION</span>
              <h2>Catalogue produits</h2>
              <span className="product-count">
                {visibleProducts.length} références
              </span>
            </div>

            <div className="toolbar-actions">
              {canCreateDraft && (
                <button
                  type="button"
                  onClick={() => void createDraft()}
                  disabled={busy}
                  className="secondary-button"
                >
                  <Plus size={16} />
                  Nouveau brouillon
                </button>
              )}

              {isDraft && (
                <button
                  type="button"
                  onClick={() => void addProduct()}
                  disabled={busy}
                  className="secondary-button"
                >
                  <Plus size={16} />
                  Ajouter un produit
                </button>
              )}
            </div>
          </div>

          <div className="toolbar-bottom">

            <div className="toolbar-main">

              <label className="search-field">
                <Search size={17} />
                <input
                  placeholder="Rechercher un produit, une référence..."
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(0);
                  }}
                />
              </label>

              <select
                value={categoryFilter}
                onChange={(event) => {
                  setCategoryFilter(event.target.value);
                  setPage(0);
                }}
                aria-label="Filtrer par catégorie"
              >
                <option value="">Toutes les catégories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.label}
                  </option>
                ))}
              </select>

              <select
                value={sort}
                onChange={(event) =>
                  setSort(event.target.value as typeof sort)
                }
                aria-label="Trier"
              >
                <option value="name">Nom</option>
                <option value="price">Prix</option>
                <option value="stock">Stock</option>
              </select>

              <button
                type="button"
                className="icon-button"
                onClick={() => setAscending((value) => !value)}
                title={ascending ? 'Ordre croissant' : 'Ordre décroissant'}
              >
                {ascending
                  ? <ArrowDownWideNarrow size={16} />
                  : <ArrowUpWideNarrow size={16} />}
              </button>

            </div>

            <div className="export-actions">

              <button
                type="button"
                className="icon-button"
                onClick={exportCsv}
                title="Exporter CSV"
              >
                <Download size={16} />
                CSV
              </button>

              <button
                type="button"
                className="icon-button"
                onClick={() => void exportXlsx()}
                title="Exporter Excel"
              >
                <FileSpreadsheet size={16} />
                XLSX
              </button>

              <button
                type="button"
                className="icon-button"
                onClick={() =>
                  void loadWorkspace().catch((cause) =>
                    setError(messageOf(cause))
                  )
                }
                title="Actualiser"
              >
                <RefreshCw size={16} />
              </button>

              {isDraft && (
                <>
                  <input
                    ref={importRef}
                    type="file"
                    accept=".csv,.xlsx"
                    hidden
                    onChange={(event) =>
                      void importFile(event.target.files?.[0])
                    }
                  />

                  <button
                    type="button"
                    onClick={() => importRef.current?.click()}
                    disabled={busy}
                    className="icon-button"
                  >
                    <Upload size={16} />
                    Importer
                  </button>
                </>
              )}

              <button
                type="button"
                className="icon-button"
                onClick={() => void undo()}
                disabled={!historyCount || busy || !isDraft}
                title="Annuler la dernière modification"
              >
                <Undo2 size={16} />
              </button>

              {isDraft && (
                <button
                  type="button"
                  onClick={() => void submitRevision()}
                  disabled={busy || products.length === 0}
                  className="primary-button compact"
                >
                  <Send size={15} />
                  Soumettre à ROSERA
                </button>
              )}

            </div>
          </div>
        </section>

        {isDraft && selected.size > 0 && (
          <section className="bulk-toolbar">
            <div className="bulk-selection">
              <span className="bulk-count">{selected.size}</span>
              <strong>Produits sélectionnés</strong>
            </div>

            <input
              aria-label="Nouveau prix"
              inputMode="decimal"
              placeholder="Nouveau prix (XOF)"
              value={bulkPrice}
              onChange={(event) => setBulkPrice(event.target.value)}
            />

            <input
              aria-label="Nouveau stock"
              inputMode="numeric"
              placeholder="Nouveau stock"
              value={bulkStock}
              onChange={(event) => setBulkStock(event.target.value)}
            />

            <button
              type="button"
              onClick={() => void applyBulk()}
              disabled={busy}
            >
              Appliquer
            </button>

            <button
              type="button"
              onClick={() => void removeSelected()}
              disabled={busy}
              className="danger-button"
            >
              <Trash2 size={15} />
              Supprimer
            </button>

            <button
              type="button"
              onClick={() => setSelected(new Set())}
              aria-label="Désélectionner"
            >
              <X size={15} />
            </button>
          </section>
        )}

        <div className="sheet-frame">

          <div className="sheet-header">
            <div>
              <span className="section-kicker">GESTION DES RÉFÉRENCES</span>
              <h3>Inventaire & informations produits</h3>
            </div>

            <span className="sheet-hint">
              <span className="live-dot" />
              Synchronisation catalogue
            </span>
          </div>

          <div className="sheet-scroll">

            <table
              className="catalog-sheet"
              onPaste={(event) => void applyPaste(event)}
            >
              <thead>
                <tr>
                  <th className="select-cell">
                    <input
                      type="checkbox"
                      aria-label="Sélectionner toutes les lignes visibles"
                      checked={
                        pageProducts.length > 0 &&
                        pageProducts.every((item) => selected.has(item.id))
                      }
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);

                          pageProducts.forEach((item) =>
                            event.target.checked
                              ? next.add(item.id)
                              : next.delete(item.id)
                          );

                          return next;
                        })
                      }
                    />
                  </th>

                  <th>VISUEL</th>
                  <th>RÉFÉRENCE</th>
                  <th>PRODUIT</th>
                  <th>MARQUE</th>
                  <th>CATÉGORIE</th>
                  <th>SOUS-CATÉGORIE</th>
                  <th>TYPE</th>
                  <th>PRIX (XOF)</th>
                  <th>PRIX PROMO</th>
                  <th>STOCK</th>
                  <th>DESCRIPTION</th>
                  <th>VARIANTES</th>
                  <th>VALIDATION</th>
                </tr>
              </thead>

              <tbody>
                {pageProducts.map((product, rowIndex) => {
                  const category = categories.find(
                    (item) => item.id === product.categoryId
                  );

                  const subcategories = category?.subcategories ?? [];

                  const selectedSubcategory = subcategories.find(
                    (item) => item.id === product.subcategoryId
                  );

                  return (
                    <tr key={product.id}>
                      <td className="select-cell">
                        <input
                          type="checkbox"
                          checked={selected.has(product.id)}
                          onChange={() => toggleSelected(product.id)}
                          aria-label={`Sélectionner ${product.name}`}
                        />
                      </td>

                      <td className="image-cell">
                        <ImagePreview id={product.images[0]} />

                        {isDraft && (
                          <label className="upload-image" title="Ajouter une image">
                            <ImagePlus size={14} />
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp,image/tiff,.tif,.tiff,.bmp"
                              onChange={(event) =>
                                void uploadImage(product, event.target.files?.[0])
                              }
                            />
                          </label>
                        )}

                        {isDraft && product.images.length > 0 && (
                          <button
                            type="button"
                            className="remove-image"
                            onClick={() => void removeImage(product)}
                            title="Retirer l'image principale"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </td>

                      <td>
                        <input
                          data-row-index={rowIndex}
                          data-paste-column="0"
                          disabled={!isDraft}
                          value={product.sku}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, { sku: event.target.value })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <input
                          data-row-index={rowIndex}
                          data-paste-column="1"
                          disabled={!isDraft}
                          value={product.name}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, { name: event.target.value })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <input
                          disabled={!isDraft}
                          value={product.brand}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, { brand: event.target.value })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <select
                          disabled={!isDraft}
                          value={product.categoryId}
                          onFocus={beginEdit}
                          onChange={(event) => {
                            const nextCategory = categories.find(
                              (item) => item.id === event.target.value
                            );

                            const nextSubcategory = nextCategory?.subcategories[0];

                            updateLocal(product.id, {
                              categoryId: event.target.value,
                              subcategoryId: nextSubcategory?.id ?? '',
                              typeId: nextSubcategory?.types[0]?.id ?? ''
                            });
                          }}
                          onBlur={() => endEdit(product.id)}
                        >
                          {categories.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td>
                        <select
                          disabled={!isDraft}
                          value={product.subcategoryId}
                          onFocus={beginEdit}
                          onChange={(event) => {
                            const subcategory = subcategories.find(
                              (item) => item.id === event.target.value
                            );

                            updateLocal(product.id, {
                              subcategoryId: event.target.value,
                              typeId: subcategory?.types[0]?.id ?? ''
                            });
                          }}
                          onBlur={() => endEdit(product.id)}
                        >
                          {subcategories.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td>
                        <select
                          disabled={!isDraft}
                          value={product.typeId}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, { typeId: event.target.value })
                          }
                          onBlur={() => endEdit(product.id)}
                        >
                          {selectedSubcategory?.types.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          )) ?? <option value="">—</option>}
                        </select>
                      </td>

                      <td>
                        <input
                          data-row-index={rowIndex}
                          data-paste-column="2"
                          type="number"
                          min="1"
                          step="1"
                          disabled={!isDraft}
                          value={product.price}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, {
                              price: parsePrice(event.target.value)
                            })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <input
                          data-row-index={rowIndex}
                          data-paste-column="3"
                          type="number"
                          min="1"
                          step="1"
                          disabled={!isDraft}
                          value={product.promoPrice ?? ''}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, {
                              promoPrice: event.target.value
                                ? parsePrice(event.target.value)
                                : undefined
                            })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <input
                          data-row-index={rowIndex}
                          data-paste-column="4"
                          type="number"
                          min="0"
                          step="1"
                          disabled={!isDraft}
                          value={product.stock}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, {
                              stock: Number(event.target.value)
                            })
                          }
                          onBlur={() => endEdit(product.id)}
                        />
                      </td>

                      <td>
                        <textarea
                          disabled={!isDraft}
                          value={product.description}
                          onFocus={beginEdit}
                          onChange={(event) =>
                            updateLocal(product.id, {
                              description: event.target.value
                            })
                          }
                          onBlur={() => endEdit(product.id)}
                          rows={1}
                        />
                      </td>

                      <td>
                        <VariantEditor
                          variants={product.variants}
                          disabled={!isDraft}
                          onError={setError}
                          onSave={(variants) => {
                            beginEdit();
                            updateLocal(product.id, { variants });
                            window.setTimeout(
                              () => endEdit(product.id),
                              0
                            );
                          }}
                        />
                      </td>

                      <td>
                        <span
                          className={`validation-chip ${
                            product.validationStatus === 'approved'
                              ? 'approved'
                              : product.validationStatus === 'rejected'
                                ? 'rejected'
                                : ''
                          }`}
                        >
                          {statusLabel(
                            product.validationStatus as RevisionStatus
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}

                {pageProducts.length === 0 && (
                  <tr>
                    <td colSpan={14} className="empty-row">
                      Aucun produit ne correspond à votre recherche.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <footer className="sheet-footer">
            <span>
              {visibleProducts.length} produit(s)
              <span className="footer-separator">·</span>
              Modifications privées jusqu'à publication
            </span>

            <div className="pagination">
              <button
                type="button"
                disabled={page === 0}
                onClick={() =>
                  setPage((value) => Math.max(0, value - 1))
                }
              >
                Précédent
              </button>

              <span>Page {page + 1} / {pageCount}</span>

              <button
                type="button"
                disabled={page + 1 >= pageCount}
                onClick={() =>
                  setPage((value) => Math.min(pageCount - 1, value + 1))
                }
              >
                Suivant
              </button>
            </div>
          </footer>
        </div>

        {!isDraft && (
          <div className="locked-note">
            Cette version reste verrouillée pendant son examen.
            Créez un nouveau brouillon pour poursuivre les modifications ;
            la version soumise restera inchangée pour ROSERA.
          </div>
        )}

      </section>
    </main>

  )
}
