import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { adminApi, fetchAdminProducts, fetchOperationRecords, saveOperationRecord, type OperationRecord, type OperationResource } from '../lib/api'
import type { Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import { Chip } from '../ui/Badge'
import Table, { EmptyRow, Row } from '../ui/Table'
import { dateCourte } from '../lib/stats'
import { useSearch } from '../lib/search'
import { BTN, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'
import { SHOP, type Currency } from '../domain/config'

const PAGE_SIZE = 25

interface PurchaseOrderItem {
  productId: string
  variantId?: string
  quantity: number
  received: number
  unitCost?: number
}

interface TicketMessage {
  id: string
  sender: string
  body: string
  createdAt: string
}

function ticketMessages(value: unknown): TicketMessage[] {
  if (!Array.isArray(value)) return []
  return value.filter((message): message is TicketMessage =>
    Boolean(message) &&
    typeof message === 'object' &&
    'id' in message && typeof message.id === 'string' &&
    'sender' in message && typeof message.sender === 'string' &&
    'body' in message && typeof message.body === 'string' &&
    'createdAt' in message && typeof message.createdAt === 'string',
  )
}

function returnReasonLabel(value: unknown): string {
  const labels: Record<string, string> = {
    'produit-endommage': 'Produit endommagé',
    'article-manquant': 'Article manquant',
    'erreur-de-commande': 'Erreur de commande',
    'ne-convient-pas': 'Le produit ne convient pas',
    autre: 'Autre motif',
  }
  return typeof value === 'string' ? labels[value] ?? value : 'Motif non précisé'
}

function purchaseItems(value: unknown): PurchaseOrderItem[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is PurchaseOrderItem =>
    item !== null &&
    typeof item === 'object' &&
    'productId' in item && typeof item.productId === 'string' &&
    'quantity' in item && typeof item.quantity === 'number' &&
    'received' in item && typeof item.received === 'number' &&
    (!('unitCost' in item) || typeof item.unitCost === 'number') &&
    (!('variantId' in item) || typeof item.variantId === 'string'),
  )
}

function purchaseCostSummary(items: PurchaseOrderItem[], currency: Currency): string | undefined {
  if (items.length === 0 || items.some((item) => !Number.isSafeInteger(item.unitCost) || item.unitCost! < 0)) return undefined
  const total = items.reduce((sum, item) => sum + BigInt(item.quantity) * BigInt(item.unitCost!), 0n)
  const whole = new Intl.NumberFormat('fr-FR').format(currency === 'EUR' ? total / 100n : total).replace(/\u202f/g, '\u00a0')
  if (currency === 'XOF') return `${whole}\u00a0FCFA`
  return `${whole},${(total % 100n).toString().padStart(2, '0')}\u00a0€`
}

export interface FeatureModuleProps {
  title: string
  subtitle: string
  features: string[]
  priority?: 'Priorité élevée' | 'Fonctionnalité complémentaire'
  workflow?: string[]
  source?: string
  resource?: OperationResource
  statuses?: string[]
  limitation?: string
}

export default function FeatureModule(props: FeatureModuleProps) {
  if (props.resource) return <ConnectedModule key={props.resource} {...props} resource={props.resource} />
  return <PlaceholderModule {...props} />
}

function ConnectedModule({
  title,
  subtitle,
  features,
  priority = 'Fonctionnalité complémentaire',
  workflow,
  resource,
  statuses = ['nouveau', 'en-cours', 'resolu', 'clos'],
  limitation,
}: FeatureModuleProps & { resource: OperationResource }) {
  const [page, setPage] = useState({ items: [] as OperationRecord[], total: 0, limit: PAGE_SIZE, offset: 0 })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [subject, setSubject] = useState('')
  const [details, setDetails] = useState('')
  const [ticketNote, setTicketNote] = useState('')
  const [recordData, setRecordData] = useState<Record<string, unknown>>({})
  const [status, setStatus] = useState(statuses[0] ?? 'nouveau')
  const [editingId, setEditingId] = useState<string>()
  const [products, setProducts] = useState<Product[]>([])
  const [lineProductId, setLineProductId] = useState('')
  const [lineVariantId, setLineVariantId] = useState('')
  const [lineQuantity, setLineQuantity] = useState('1')
  const [lineUnitCost, setLineUnitCost] = useState('0')
  const [purchaseOrderItems, setPurchaseOrderItems] = useState<PurchaseOrderItem[]>([])
  const [purchaseCurrency, setPurchaseCurrency] = useState<Currency>(SHOP.currency)
  const [suppliers, setSuppliers] = useState<OperationRecord[]>([])
  const [supplierId, setSupplierId] = useState('')
  const [receiving, setReceiving] = useState<OperationRecord>()
  const [receiptQuantities, setReceiptQuantities] = useState<Record<string, string>>({})
  const { query } = useSearch()
  const isPurchaseOrder = resource === 'purchase-orders'

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setPage(await fetchOperationRecords(resource, PAGE_SIZE, page.offset, query))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger les enregistrements.')
    } finally {
      setLoading(false)
    }
  }, [page.offset, query, resource])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!isPurchaseOrder) return
    Promise.all([fetchAdminProducts(), fetchOperationRecords('suppliers', 100)])
      .then(([catalog, supplierPage]) => {
        setProducts(catalog.items)
        setSuppliers(supplierPage.items)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Impossible de charger les produits et fournisseurs.'))
  }, [isPurchaseOrder])

  useEffect(() => {
    setPage((current) => current.offset === 0 ? current : { ...current, offset: 0 })
  }, [query])

  const startEdit = (record: OperationRecord) => {
    setEditingId(record.id)
    setSubject(record.subject)
    setDetails(typeof record.data.description === 'string' ? record.data.description : '')
    setRecordData({ ...record.data })
    setStatus(record.status)
    setPurchaseOrderItems(purchaseItems(record.data.items))
    setPurchaseCurrency(record.data.currency === 'EUR' ? 'EUR' : 'XOF')
    setSupplierId(typeof record.data.supplierId === 'string' ? record.data.supplierId : '')
    setTicketNote('')
    setNotice('')
  }

  const resetForm = () => {
    setEditingId(undefined)
    setSubject('')
    setDetails('')
    setRecordData({})
    setStatus(statuses[0] ?? 'nouveau')
    setPurchaseOrderItems([])
    setPurchaseCurrency(SHOP.currency)
    setSupplierId('')
    setTicketNote('')
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    if (isPurchaseOrder && (!supplierId || purchaseOrderItems.length === 0)) {
      setSaving(false)
      setError('Choisissez un fournisseur actif et ajoutez au moins un article à la commande.')
      return
    }
    try {
      await saveOperationRecord(resource, {
        subject: subject.trim(),
        status,
        data: isPurchaseOrder
          ? { ...recordData, description: details.trim(), supplierId, currency: purchaseCurrency, items: purchaseOrderItems }
          : { ...recordData, description: details.trim() },
      }, editingId)
      setNotice(editingId ? 'Enregistrement mis à jour.' : 'Enregistrement créé.')
      resetForm()
      if (!editingId && page.offset > 0) setPage((current) => ({ ...current, offset: 0 }))
      else await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible d’enregistrer les modifications.')
    } finally {
      setSaving(false)
    }
  }

  const submitTicketNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const body = ticketNote.trim()
    if (resource !== 'tickets' || !editingId || !body) return
    setSaving(true)
    setError('')
    setNotice('')
    const messages = ticketMessages(recordData.messages)
    const nextMessage: TicketMessage = {
      id: crypto.randomUUID(),
      sender: 'Équipe ROSERA',
      body,
      createdAt: new Date().toISOString(),
    }
    try {
      const updated = await saveOperationRecord('tickets', {
        subject: subject.trim(),
        status,
        data: { ...recordData, description: details.trim(), messages: [...messages, nextMessage] },
      }, editingId)
      setRecordData(updated.data)
      setTicketNote('')
      setNotice('Note interne ajoutée à l’historique. Elle n’a pas été envoyée au client.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La note interne n’a pas pu être enregistrée.')
    } finally {
      setSaving(false)
    }
  }

  const nextPage = () => setPage((current) => ({ ...current, offset: current.offset + current.limit }))
  const previousPage = () => setPage((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))
  const pageStart = page.total === 0 ? 0 : page.offset + 1
  const pageEnd = Math.min(page.offset + page.limit, page.total)
  const lineProduct = products.find((product) => product.id === lineProductId)
  const purchaseOrderLocked = isPurchaseOrder && (status === 'partiellement-recu' || status === 'recu')
  const editableStatuses = isPurchaseOrder
    ? statuses.filter((value) => value !== 'partiellement-recu' && value !== 'recu')
    : statuses

  function addPurchaseItem() {
    const quantity = Number(lineQuantity)
    const unitCost = Number(lineUnitCost)
    if (!lineProduct || !Number.isSafeInteger(quantity) || quantity < 1 || (lineProduct.variants?.length && !lineVariantId) ||
      !Number.isSafeInteger(unitCost) || unitCost < 0 || unitCost > 1_000_000_000_000) {
      setError('Choisissez un produit et une quantité positive, puis saisissez un coût unitaire entier valide.')
      return
    }
    const existing = purchaseOrderItems.find((item) => item.productId === lineProductId && item.variantId === (lineVariantId || undefined))
    if (existing) {
      if (existing.unitCost !== unitCost) {
        setError('Le même produit et la même variante doivent conserver un coût unitaire identique dans cette commande.')
        return
      }
      setPurchaseOrderItems((items) => items.map((item) =>
        item === existing ? { ...item, quantity: item.quantity + quantity } : item,
      ))
    } else {
      setPurchaseOrderItems((items) => [...items, {
        productId: lineProductId,
        ...(lineVariantId ? { variantId: lineVariantId } : {}),
        quantity,
        received: 0,
        unitCost,
      }])
    }
    setLineProductId('')
    setLineVariantId('')
    setLineQuantity('1')
    setLineUnitCost('0')
    setError('')
  }

  function beginReceipt(record: OperationRecord) {
    const items = purchaseItems(record.data.items)
    setReceiving(record)
    setReceiptQuantities(Object.fromEntries(items.map((item, index) => [
      String(index),
      String(Math.max(0, item.quantity - item.received)),
    ])))
    setError('')
    setNotice('')
  }

  async function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!receiving) return
    const items = purchaseItems(receiving.data.items)
    const receipt = items.flatMap((item, index) => {
      const quantity = Number(receiptQuantities[String(index)] ?? 0)
      return Number.isSafeInteger(quantity) && quantity > 0
        ? [{ productId: item.productId, ...(item.variantId ? { variantId: item.variantId } : {}), quantity }]
        : []
    })
    if (receipt.length === 0) {
      setError('Saisissez au moins une quantité reçue.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await adminApi<OperationRecord>(`/v1/operations/purchase-orders/${encodeURIComponent(receiving.id)}/receive`, {
        method: 'POST',
        body: JSON.stringify({ items: receipt }),
      })
      setNotice('Réception enregistrée; les stocks ont été mis à jour.')
      setReceiving(undefined)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La réception n’a pas pu être enregistrée.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <SourceNotice source="serveur" fichier="API /v1/operations · SQLite" />
      {limitation && (
        <p role="note" className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
          {limitation}
        </p>
      )}
      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] text-encre">{notice}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Enregistrements" value={page.total} hint="Données stockées dans la base partagée" />
        <StatTile label="Priorité" value={priority === 'Priorité élevée' ? 'Élevée' : 'Complémentaire'} />
        <StatTile label="Fonctionnalités prévues" value={features.length} />
        <StatTile label="État" value="Connecté" hint="Lecture et mise à jour serveur" />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title={editingId ? 'Modifier l’enregistrement' : 'Nouvel enregistrement'} subtitle="Les changements sont enregistrés sur le serveur.">
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <label className="flex flex-col gap-1.5 text-[13px] text-encre">
              Sujet
              <input
                required
                maxLength={200}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] text-encre">
              Notes
              <textarea
                maxLength={10000}
                rows={4}
                value={details}
                onChange={(event) => setDetails(event.target.value)}
                className={`${INPUT} resize-y`}
              />
            </label>
            {resource === 'tickets' && editingId && (
              <>
                <div className="rounded border border-filet bg-fond px-4 py-3 text-[13px]">
                  <p className="font-medium text-encre">Coordonnées de la demande</p>
                  <p className="mt-2 text-ardoise">
                    {typeof recordData.customerName === 'string' ? recordData.customerName : 'Client'}
                    {typeof recordData.email === 'string' ? ` · ${recordData.email}` : ''}
                  </p>
                  {typeof recordData.orderNumber === 'string' && recordData.orderNumber && (
                    <p className="mt-1 text-ardoise">Commande indiquée : {recordData.orderNumber}</p>
                  )}
                </div>
                <form onSubmit={submitTicketNote} className="rounded border border-filet p-4">
                  <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                    Ajouter une note à l’historique interne
                    <textarea
                      required
                      maxLength={10000}
                      rows={3}
                      value={ticketNote}
                      onChange={(event) => setTicketNote(event.target.value)}
                      className={`${INPUT} resize-y`}
                    />
                  </label>
                  <p className={`${MUTED} mt-2`}>Cette note est conservée dans le back-office; elle n’est pas envoyée au client.</p>
                  <button type="submit" disabled={saving || !ticketNote.trim()} className={`${FOCUS} ${BTN} mt-3 disabled:opacity-50`}>
                    {saving ? 'Enregistrement…' : 'Ajouter à l’historique'}
                  </button>
                </form>
              </>
            )}
            {resource === 'returns' && editingId && (
              <div className="rounded border border-filet bg-fond px-4 py-3 text-[13px]">
                <p className="font-medium text-encre">Demande client</p>
                <p className="mt-2 text-ardoise">
                  Commande : {typeof recordData.orderNumber === 'string' ? recordData.orderNumber : '—'}
                </p>
                <p className="mt-1 text-ardoise">Motif : {returnReasonLabel(recordData.reason)}</p>
                {typeof recordData.message === 'string' && recordData.message && (
                  <p className="mt-2 whitespace-pre-wrap text-ardoise">{recordData.message}</p>
                )}
              </div>
            )}
            {isPurchaseOrder && (
              <>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Fournisseur
                <select required disabled={purchaseOrderLocked} value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className={INPUT}>
                  <option value="">Choisir un fournisseur actif</option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id} disabled={supplier.status !== 'actif' && supplier.id !== supplierId}>
                      {supplier.subject}{supplier.status !== 'actif' ? ' (inactif)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Devise du coût d’approvisionnement
                <select disabled={purchaseOrderLocked} value={purchaseCurrency} onChange={(event) => setPurchaseCurrency(event.target.value as Currency)} className={INPUT}>
                  <option value="XOF">XOF · FCFA</option>
                  <option value="EUR">EUR · euro</option>
                </select>
              </label>
              <div className="rounded border border-filet p-4">
                <p className="mb-3 text-[13px] font-medium text-encre">Articles à approvisionner</p>
                {purchaseOrderLocked && <p className={`${MUTED} mb-3`}>Les articles sont verrouillés dès la première réception afin de préserver l’historique des quantités reçues.</p>}
                <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
                  <label className="flex flex-col gap-1.5 text-[12px] text-encre">
                    Produit
                    <select disabled={purchaseOrderLocked} value={lineProductId} onChange={(event) => { setLineProductId(event.target.value); setLineVariantId('') }} className={INPUT}>
                      <option value="">Choisir un produit</option>
                      {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                    </select>
                  </label>
                  {lineProduct?.variants?.length ? (
                    <label className="flex flex-col gap-1.5 text-[12px] text-encre">
                      Variante
                      <select disabled={purchaseOrderLocked} value={lineVariantId} onChange={(event) => setLineVariantId(event.target.value)} className={INPUT}>
                        <option value="">Choisir une variante</option>
                        {lineProduct.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.label}</option>)}
                      </select>
                    </label>
                  ) : <div />}
                  <label className="flex flex-col gap-1.5 text-[12px] text-encre">
                    Quantité commandée
                    <input disabled={purchaseOrderLocked} type="number" min="1" max="1000000000" step="1" value={lineQuantity} onChange={(event) => setLineQuantity(event.target.value)} className={INPUT} />
                  </label>
                  <label className="flex flex-col gap-1.5 text-[12px] text-encre">
                    Coût unitaire {purchaseCurrency === 'EUR' ? '(centimes)' : '(FCFA)'}
                    <input disabled={purchaseOrderLocked} type="number" min="0" max="1000000000000" step="1" value={lineUnitCost} onChange={(event) => setLineUnitCost(event.target.value)} className={INPUT} />
                  </label>
                  <div className="flex items-end">
                    <button type="button" disabled={purchaseOrderLocked} onClick={addPurchaseItem} className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px] disabled:opacity-50`}>Ajouter l’article</button>
                  </div>
                </div>
                {purchaseOrderItems.length > 0 && (
                  <ul className="mt-4 divide-y divide-filet-clair">
                    {purchaseOrderItems.map((item, index) => {
                      const product = products.find((entry) => entry.id === item.productId)
                      const variant = product?.variants?.find((entry) => entry.id === item.variantId)
                      return (
                        <li key={`${item.productId}:${item.variantId ?? ''}`} className="flex items-center justify-between gap-3 py-2 text-[12px]">
                          <span>
                            {product?.name ?? item.productId}{variant ? ` · ${variant.label}` : ''} — {item.quantity} commandé{item.quantity === 1 ? '' : 's'}, {item.received} reçu{item.received === 1 ? '' : 's'}
                            {item.unitCost !== undefined ? ` · ${purchaseCostSummary([item], purchaseCurrency)} / unité` : ' · coût non renseigné'}
                          </span>
                          {item.received === 0 && !purchaseOrderLocked && (
                            <button type="button" className={`${FOCUS} underline underline-offset-4`} onClick={() => setPurchaseOrderItems((items) => items.filter((_, itemIndex) => itemIndex !== index))}>
                              Retirer
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
              </>
            )}
            <label className="flex flex-col gap-1.5 text-[13px] text-encre">
              Statut
              <select value={status} onChange={(event) => setStatus(event.target.value)} className={INPUT}>
                {!editableStatuses.includes(status) && <option value={status}>{status} (historique)</option>}
                {editableStatuses.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={saving} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
                {saving ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Créer'}
              </button>
              {editingId && (
                <button type="button" className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px]`} onClick={resetForm}>
                  Annuler
                </button>
              )}
            </div>
          </form>
        </Card>

        <Card title="Flux de traitement" subtitle="Statuts disponibles pour ce module.">
          {workflow ? (
            <ol className="flex flex-col gap-3">
              {workflow.map((step, index) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fond text-[12px] font-medium text-encre">{index + 1}</span>
                  <span className="pt-1 text-[13px] text-encre">{step}</span>
                </li>
              ))}
            </ol>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {statuses.map((value) => <li key={value}><Chip>{value}</Chip></li>)}
            </ul>
          )}
        </Card>
      </div>

      {isPurchaseOrder && receiving && (
        <div className="mt-6">
          <Card title={`Réceptionner · ${receiving.subject}`} subtitle="Indiquez les quantités réellement reçues. Le stock est mis à jour en une transaction.">
            <form onSubmit={submitReceipt} className="flex flex-col gap-4 p-5">
              <div className="grid gap-3">
                {purchaseItems(receiving.data.items).map((item, index) => {
                  const remaining = item.quantity - item.received
                  const product = products.find((entry) => entry.id === item.productId)
                  const variant = product?.variants?.find((entry) => entry.id === item.variantId)
                  return (
                    <label key={`${item.productId}:${item.variantId ?? ''}`} className="grid grid-cols-[1fr_120px] items-center gap-3 text-[13px] text-encre">
                      <span>{product?.name ?? item.productId}{variant ? ` · ${variant.label}` : ''} — restant {remaining}</span>
                      <input type="number" min="0" max={remaining} step="1" value={receiptQuantities[String(index)] ?? '0'} onChange={(event) => setReceiptQuantities((current) => ({ ...current, [String(index)]: event.target.value }))} className={INPUT} />
                    </label>
                  )
                })}
              </div>
              <div className="flex gap-2">
                <button type="submit" disabled={saving} className={`${FOCUS} ${BTN} disabled:opacity-50`}>{saving ? 'Enregistrement…' : 'Confirmer la réception'}</button>
                <button type="button" disabled={saving} onClick={() => setReceiving(undefined)} className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px]`}>Annuler</button>
              </div>
            </form>
          </Card>
        </div>
      )}

      <div className="mt-6">
        <Card flush title="Enregistrements" subtitle={`Affichage ${pageStart}–${pageEnd} sur ${page.total}.`}>
          <Table caption={`Enregistrements : ${title}`} columns={['Sujet', 'Notes', 'Statut', 'Créé le', ...(isPurchaseOrder ? ['Actions'] : [''])]}>
            {page.items.length === 0 ? (
              <EmptyRow colSpan={5}>{loading ? 'Chargement…' : 'Aucun enregistrement.'}</EmptyRow>
            ) : page.items.map((record) => (
              <Row key={record.id}>
                <td className={TD}>
                  <span className="block font-medium">{record.subject}</span>
                  <span className={`${MUTED} block`}>{record.id}</span>
                </td>
                <td className={`${TD} max-w-sm whitespace-pre-wrap`}>
                  {resource === 'tickets' && ticketMessages(record.data.messages).length > 0 ? (
                    <ol className="grid gap-2">
                      {ticketMessages(record.data.messages).map((message) => (
                        <li key={message.id} className="rounded bg-fond px-3 py-2">
                          <span className="block text-[11px] text-ardoise">
                            {message.sender === 'client' ? 'Message client' : message.sender}
                            {' · '}{dateCourte(message.createdAt)}
                          </span>
                          <span className="mt-1 block">{message.body}</span>
                        </li>
                      ))}
                    </ol>
                  ) : resource === 'returns' ? (
                    <div className="grid gap-1">
                      <span>Commande : {typeof record.data.orderNumber === 'string' ? record.data.orderNumber : '—'}</span>
                      <span>Motif : {returnReasonLabel(record.data.reason)}</span>
                      {typeof record.data.message === 'string' && record.data.message && <span className="whitespace-pre-wrap">{record.data.message}</span>}
                      {typeof record.data.description === 'string' && record.data.description && <span className="text-ardoise">Note interne : {record.data.description}</span>}
                    </div>
                  ) : typeof record.data.description === 'string' ? record.data.description : '—'}
                  {resource === 'tickets' && typeof record.data.customerName === 'string' && (
                    <span className={`${MUTED} mt-2 block`}>
                      {record.data.customerName}
                      {typeof record.data.email === 'string' ? ` · ${record.data.email}` : ''}
                    </span>
                  )}
                  {isPurchaseOrder && (
                    <>
                      <span className={`${MUTED} mt-1 block`}>{purchaseItems(record.data.items).length} article(s)</span>
                      <span className={`${MUTED} mt-1 block`}>
                        Coût prévu : {purchaseCostSummary(purchaseItems(record.data.items), record.data.currency === 'EUR' ? 'EUR' : 'XOF') ?? 'incomplet'}
                      </span>
                    </>
                  )}
                </td>
                <td className={TD}><Chip>{record.status}</Chip></td>
                <td className={TD}>{dateCourte(record.createdAt)}</td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-3">
                    <button type="button" className={`${FOCUS} underline underline-offset-4`} onClick={() => startEdit(record)}>Modifier</button>
                    {isPurchaseOrder && ['transmis', 'confirme', 'partiellement-recu'].includes(record.status) &&
                      purchaseItems(record.data.items).some((item) => item.quantity > item.received) && (
                        <button type="button" className={`${FOCUS} underline underline-offset-4`} onClick={() => beginReceipt(record)}>Réceptionner</button>
                      )}
                  </div>
                </td>
              </Row>
            ))}
          </Table>
          <div className="flex items-center justify-between border-t border-filet px-6 py-3">
            <span className={MUTED}>Page de {page.limit} enregistrements</span>
            <div className="flex gap-2">
              <button type="button" disabled={page.offset === 0 || loading} onClick={previousPage} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
                Précédent
              </button>
              <button type="button" disabled={page.offset + page.limit >= page.total || loading} onClick={nextPage} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
                Suivant
              </button>
            </div>
          </div>
        </Card>
      </div>
    </>
  )
}

function PlaceholderModule({
  title,
  subtitle,
  features,
  priority = 'Fonctionnalité complémentaire',
  workflow,
  source = 'Aucun service métier connecté',
}: FeatureModuleProps) {
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <SourceNotice source="absente" fichier={source} />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Fonctionnalités" value={features.length} hint="Préparées dans ce module" />
        <StatTile label="Priorité" value={priority === 'Priorité élevée' ? 'Élevée' : 'Complémentaire'} />
        <StatTile label="Enregistrements" value="—" hint="Aucun service connecté" />
        <StatTile label="État" value="À connecter" hint="Les données ne sont pas simulées" />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title="Fonctionnalités du module" subtitle="Ce module n’est pas encore relié à un service métier.">
          <ul className="grid gap-3">
            {features.map((feature) => (
              <li key={feature} className="flex items-center justify-between gap-4 rounded border border-filet-clair px-4 py-3">
                <span className="text-[13px] text-encre">{feature}</span>
                <Chip>À connecter</Chip>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={workflow ? 'Flux prévu' : 'Données nécessaires'}>
          {workflow ? (
            <ol className="flex flex-col gap-3">
              {workflow.map((step, index) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fond text-[12px] font-medium text-encre">{index + 1}</span>
                  <span className="pt-1 text-[13px] text-encre">{step}</span>
                </li>
              ))}
            </ol>
          ) : <p className={MUTED}>Les données doivent provenir d’un service partagé avec la boutique.</p>}
        </Card>
      </div>
    </>
  )
}
