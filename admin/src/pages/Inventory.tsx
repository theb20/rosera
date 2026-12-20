import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { PRODUCTS, replaceProducts, type Product } from '../domain/data/products'
import { adminApi, fetchAdminConfig, fetchAdminProducts, saveAdminConfig } from '../lib/api'
import { DEFAULT_LOW_STOCK_THRESHOLD, isLowStock, parseLowStockThreshold } from '../lib/inventory'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, FOCUS, MUTED, TD } from '../ui/tokens'

interface StockMovement {
  id: string
  productId: string
  productName: string
  variantId: string | null
  quantity: number
  reason: string
  orderId: string | null
  createdAt: string
  unitCost: number | null
  currency: 'XOF' | 'EUR'
}

interface StockThresholdConfig {
  threshold?: unknown
}

function stockOf(product: Product) {
  if (typeof product.stock === 'number') return product.stock
  if (product.variants?.length && product.variants.every((variant) => typeof variant.stock === 'number')) {
    return product.variants.reduce((total, variant) => total + (variant.stock ?? 0), 0)
  }
  return undefined
}

export default function Inventory() {
  const [products, setProducts] = useState<Product[]>(PRODUCTS)
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [productId, setProductId] = useState('')
  const [variantId, setVariantId] = useState('')
  const [stock, setStock] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [threshold, setThreshold] = useState(DEFAULT_LOW_STOCK_THRESHOLD)
  const [thresholdDraft, setThresholdDraft] = useState(String(DEFAULT_LOW_STOCK_THRESHOLD))
  const [savingThreshold, setSavingThreshold] = useState(false)
  const [movementOffset, setMovementOffset] = useState(0)
  const [movementProductId, setMovementProductId] = useState('')
  const [movementTotal, setMovementTotal] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    const [{ items }, thresholdConfig] = await Promise.all([
      fetchAdminProducts(),
      fetchAdminConfig<StockThresholdConfig>('stock-low-threshold'),
    ])
    const configuredThreshold = thresholdConfig.value?.threshold
    if (configuredThreshold !== undefined && configuredThreshold !== null) {
      if (typeof configuredThreshold !== 'number' || !Number.isSafeInteger(configuredThreshold) ||
        configuredThreshold < 0 || configuredThreshold > 1_000_000) {
        throw new Error('Le seuil de stock enregistré est invalide.')
      }
      setThreshold(configuredThreshold)
      setThresholdDraft(String(configuredThreshold))
    } else {
      setThreshold(DEFAULT_LOW_STOCK_THRESHOLD)
      setThresholdDraft(String(DEFAULT_LOW_STOCK_THRESHOLD))
    }
    replaceProducts(items)
    setProducts(items)
  }, [])

  const loadHistory = useCallback(async (offset: number, selectedProductId: string) => {
    const query = new URLSearchParams({ limit: '50', offset: String(offset) })
    if (selectedProductId) query.set('productId', selectedProductId)
    const history = await adminApi<{ items: StockMovement[]; total: number }>(
      `/v1/catalog/stock-movements?${query.toString()}`,
    )
    setMovements(history.items)
    setMovementTotal(history.total)
  }, [])

  useEffect(() => {
    Promise.all([refresh(), loadHistory(movementOffset, movementProductId)]).catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : 'Le stock n’a pas pu être chargé.')
    })
  }, [refresh, loadHistory, movementOffset, movementProductId])

  const selectedProduct = products.find((product) => product.id === productId)
  const selectedVariant = selectedProduct?.variants?.find((variant) => variant.id === variantId)

  useEffect(() => {
    if (!selectedProduct) {
      setStock('')
      return
    }
    const current = variantId ? selectedVariant?.stock : selectedProduct.stock
    setStock(typeof current === 'number' ? String(current) : '')
  }, [productId, selectedProduct, selectedVariant, variantId])

  const { renseignes, inconnus, ruptures, bas } = useMemo(() => {
    const renseignes = products.filter((product) => stockOf(product) !== undefined)
    const inconnus = products.filter((product) => stockOf(product) === undefined)
    return {
      renseignes,
      inconnus,
      ruptures: renseignes.filter((product) => stockOf(product) === 0),
      bas: renseignes.filter((product) => isLowStock(stockOf(product), threshold)),
    }
  }, [products, threshold])

  async function saveThreshold(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextThreshold = parseLowStockThreshold(thresholdDraft)
    if (nextThreshold === null) {
      setError('Saisissez un seuil entier compris entre 0 et 1 000 000.')
      return
    }
    setSavingThreshold(true)
    setError('')
    setNotice('')
    try {
      await saveAdminConfig('stock-low-threshold', { threshold: nextThreshold })
      setThreshold(nextThreshold)
      setThresholdDraft(String(nextThreshold))
      setNotice('Le seuil de stock bas a été enregistré.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Le seuil de stock bas n’a pas pu être enregistré.')
    } finally {
      setSavingThreshold(false)
    }
  }

  async function saveStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedProduct || !stock.trim() || !reason.trim()) return
    const count = Number(stock)
    if (!Number.isSafeInteger(count) || count < 0 || count > 1_000_000_000) {
      setError('Saisissez un nombre entier compris entre 0 et 1 000 000 000.')
      return
    }

    setSaving(true)
    setError('')
    setNotice('')
    let stockSaved = false
    try {
      await adminApi<Product>(`/v1/catalog/products/${encodeURIComponent(productId)}/stock`, {
        method: 'PATCH',
        body: JSON.stringify({ stock: count, variantId, reason: reason.trim() }),
      })
      stockSaved = true
      setReason('')
      setNotice('Le stock a été enregistré.')
      setMovementOffset(0)
      await refresh()
      await loadHistory(0, movementProductId)
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : 'Erreur inconnue.'
      setError(stockSaved
        ? `Le stock a été enregistré, mais l’actualisation de la page a échoué : ${message}`
        : `Le stock n’a pas pu être enregistré : ${message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Stock" subtitle="Stocks disponibles, ajustements et historique des mouvements." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/products · SQLite" />

      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Références suivies" value={renseignes.length} hint={`sur ${products.length} au catalogue`} />
        <StatTile label="Stock non renseigné" value={inconnus.length} hint="Ni disponible ni en rupture : inconnu" />
        <StatTile label="En rupture" value={ruptures.length} hint="Stock déclaré à zéro" icon={<AlertTriangle size={18} />} />
        <StatTile label="Stock bas" value={bas.length} hint={`${threshold} unités ou moins`} />
      </div>

      <Card title="Seuil d’alerte" subtitle="Ce réglage est partagé avec le catalogue et conservé côté serveur.">
        <form onSubmit={saveThreshold} className="flex flex-wrap items-end gap-3 p-5">
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Alerter à partir de (unités)
            <input
              type="number"
              min="0"
              max="1000000"
              step="1"
              value={thresholdDraft}
              onChange={(event) => setThresholdDraft(event.target.value)}
              className={`${FOCUS} h-10 w-48 rounded border border-filet bg-white px-3 text-[13px]`}
            />
          </label>
          <button type="submit" disabled={savingThreshold} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
            {savingThreshold ? 'Enregistrement…' : 'Enregistrer le seuil'}
          </button>
        </form>
      </Card>

      <Card title="Ajuster un stock" subtitle="La nouvelle quantité et son motif sont enregistrés côté serveur.">
        <form onSubmit={saveStock} className="grid grid-cols-2 gap-4 p-5 max-sm:grid-cols-1">
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Produit
            <select required value={productId} onChange={(event) => { setProductId(event.target.value); setVariantId('') }} className={`${FOCUS} h-10 rounded border border-filet bg-white px-3 text-[13px]`}>
              <option value="">Choisir un produit</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select>
          </label>
          {selectedProduct?.variants?.length ? (
            <label className="grid gap-1.5 text-[12px] font-medium text-encre">
              Variante
              <select required value={variantId} onChange={(event) => setVariantId(event.target.value)} className={`${FOCUS} h-10 rounded border border-filet bg-white px-3 text-[13px]`}>
                <option value="">Choisir une variante</option>
                {selectedProduct.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.label}</option>)}
              </select>
            </label>
          ) : <div />}
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Quantité disponible
            <input required type="number" min="0" max="1000000000" step="1" value={stock} onChange={(event) => setStock(event.target.value)} className={`${FOCUS} h-10 rounded border border-filet bg-white px-3 text-[13px]`} />
          </label>
          <label className="grid gap-1.5 text-[12px] font-medium text-encre">
            Motif de l’ajustement
            <input required maxLength={250} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex. inventaire, réception fournisseur" className={`${FOCUS} h-10 rounded border border-filet bg-white px-3 text-[13px]`} />
          </label>
          <div className="col-span-2 max-sm:col-span-1">
            <button type="submit" disabled={saving || !products.length || (Boolean(selectedProduct?.variants?.length) && !variantId)} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {saving ? 'Enregistrement…' : 'Enregistrer le stock'}
            </button>
          </div>
        </form>
      </Card>

      <div className="mt-6 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">« Non renseigné » n’est jamais interprété comme zéro.</strong>{' '}
          Les quantités inconnues restent distinctes des ruptures. Pour les produits à variantes, l’ajustement s’applique
          à une variante; le total produit est recalculé lorsque toutes les variantes ont un stock renseigné.
        </p>
      </div>

      <div className="mt-6 flex flex-col gap-4">
        <Card flush title="À surveiller" subtitle="Ruptures et stocks bas, les plus faibles d’abord.">
          <Table caption="Produits en rupture ou en stock bas" columns={['Produit', 'Stock', 'Prix', 'État']}>
            {[...ruptures, ...bas].length === 0 ? (
              <EmptyRow colSpan={4}>Aucune alerte sur les références dont le stock est renseigné.</EmptyRow>
            ) : (
              [...ruptures, ...bas].sort((a, b) => (stockOf(a) ?? 0) - (stockOf(b) ?? 0)).map((product) => (
                <Row key={product.id}>
                  <td className={TD}>
                    <Link to={`/produits/${product.id}`} className="font-medium underline-offset-4 hover:underline">{product.name}</Link>
                    <span className="block text-[12px] text-ardoise">{product.brand}</span>
                  </td>
                  <td className={TD}>{stockOf(product)}</td>
                  <td className={TD}>{formatPrice(product.price)}</td>
                  <td className={TD}>{stockOf(product) === 0 ? <Chip tone="alerte">Rupture</Chip> : <Chip>Stock bas</Chip>}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card flush title="Stock non renseigné" subtitle="Quantités inconnues, sans les confondre avec une rupture.">
          <Table caption="Produits dont le stock n’est pas renseigné" columns={['Produit', 'Rayon', 'Prix', 'Contenances']}>
            {inconnus.length === 0 ? (
              <EmptyRow colSpan={4}>Tous les stocks sont renseignés.</EmptyRow>
            ) : (
              inconnus.map((product) => (
                <Row key={product.id}>
                  <td className={TD}>
                    <Link to={`/produits/${product.id}`} className="font-medium underline-offset-4 hover:underline">{product.name}</Link>
                    <span className="block text-[12px] text-ardoise">{product.brand}</span>
                  </td>
                  <td className={TD}>{product.category}</td>
                  <td className={TD}>{formatPrice(product.price)}</td>
                  <td className={TD}>{product.variants ? `${product.variants.length} contenances` : <span className={MUTED}>Une seule</span>}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card flush title="Historique des mouvements" subtitle={`${movementTotal} mouvement${movementTotal === 1 ? '' : 's'} enregistré${movementTotal === 1 ? '' : 's'}.`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-filet-clair px-5 py-3">
            <label className="flex items-center gap-2 text-[12px] font-medium text-encre">
              Filtrer par produit
              <select
                value={movementProductId}
                onChange={(event) => { setMovementProductId(event.target.value); setMovementOffset(0) }}
                className={`${FOCUS} h-9 rounded border border-filet bg-white px-2 text-[13px]`}
              >
                <option value="">Tous les produits</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2 text-[12px] text-ardoise">
              <span>{movementTotal === 0 ? '0 mouvement' : `${movementOffset + 1}–${Math.min(movementOffset + movements.length, movementTotal)} sur ${movementTotal}`}</span>
              <button
                type="button"
                disabled={movementOffset === 0}
                onClick={() => setMovementOffset((offset) => Math.max(0, offset - 50))}
                className={`${FOCUS} rounded border border-filet px-3 py-1.5 disabled:opacity-50`}
              >
                Précédent
              </button>
              <button
                type="button"
                disabled={movementOffset + 50 >= movementTotal}
                onClick={() => setMovementOffset((offset) => offset + 50)}
                className={`${FOCUS} rounded border border-filet px-3 py-1.5 disabled:opacity-50`}
              >
                Suivant
              </button>
            </div>
          </div>
          <Table caption="Historique des mouvements de stock" columns={['Date', 'Produit', 'Variation', 'Coût unitaire', 'Motif']}>
            {movements.length === 0 ? (
              <EmptyRow colSpan={5}>Aucun mouvement de stock enregistré.</EmptyRow>
            ) : movements.map((movement) => (
              <Row key={movement.id}>
                <td className={TD}>{new Date(movement.createdAt).toLocaleString('fr-FR')}</td>
                <td className={TD}>
                  <Link to={`/produits/${movement.productId}`} className="font-medium underline-offset-4 hover:underline">{movement.productName}</Link>
                  {movement.variantId && <span className="block text-[12px] text-ardoise">Variante : {movement.variantId}</span>}
                </td>
                <td className={TD}>{movement.quantity > 0 ? '+' : ''}{movement.quantity}</td>
                <td className={TD}>
                  {movement.unitCost == null
                    ? <span className={MUTED}>Non renseigné</span>
                    : formatPrice(movement.unitCost, movement.currency)}
                </td>
                <td className={TD}>{movement.reason}</td>
              </Row>
            ))}
          </Table>
        </Card>
      </div>
    </>
  )
}
