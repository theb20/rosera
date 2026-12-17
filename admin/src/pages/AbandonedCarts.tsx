import { useCallback, useEffect, useState } from 'react'
import { adminApi, fetchAdminProducts } from '../lib/api'
import type { Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { BTN, FOCUS, MUTED, TD } from '../ui/tokens'

const PAGE_SIZE = 25

interface CartLine {
  productId: string
  variantId: string
  shade: string
  qty: number
}

interface AbandonedCart {
  id: string
  items: CartLine[]
  updatedAt: string
}

interface CartPage {
  items: AbandonedCart[]
  total: number
  limit: number
  offset: number
}

export default function AbandonedCarts() {
  const [page, setPage] = useState<CartPage>({ items: [], total: 0, limit: PAGE_SIZE, offset: 0 })
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [carts, catalog] = await Promise.all([
        adminApi<CartPage>(`/v1/catalog/abandoned-carts?limit=${PAGE_SIZE}&offset=${page.offset}`),
        fetchAdminProducts(),
      ])
      setPage(carts)
      setProducts(catalog.items)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les paniers abandonnés n’ont pas pu être chargés.')
    } finally {
      setLoading(false)
    }
  }, [page.offset])

  useEffect(() => { void load() }, [load])

  const productById = new Map(products.map((product) => [product.id, product]))
  const end = Math.min(page.offset + page.limit, page.total)

  return (
    <>
      <PageHeader title="Paniers abandonnés" subtitle="Paniers anonymes sans activité depuis au moins 24 heures." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/abandoned-carts · SQLite" />
      <p role="note" className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les paniers ne contiennent ni coordonnées ni prix et ne peuvent pas être associés à un client. Les e-mails de relance et la récupération automatisée ne sont pas configurés.
      </p>
      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">
          {error}{' '}
          <button type="button" className="underline" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        <StatTile label="Paniers inactifs" value={page.total} hint="Seuil d’inactivité : 24 heures" />
        <button type="button" disabled={loading} onClick={() => void load()} className={`${FOCUS} ${BTN} h-fit justify-self-end disabled:opacity-50`}>
          Actualiser
        </button>
      </div>

      <Card flush title="Paniers inactifs" subtitle="Les paniers convertis en commande sont exclus de cette liste.">
        <Table caption="Paniers abandonnés" columns={['Panier', 'Articles', 'Dernière activité']}>
          {page.items.length === 0 ? (
            <EmptyRow colSpan={3}>{loading ? 'Chargement…' : 'Aucun panier abandonné.'}</EmptyRow>
          ) : page.items.map((cart) => (
            <Row key={cart.id}>
              <td className={TD}>
                <span className="font-medium">Panier {cart.id.slice(0, 8)}</span>
                <span className={`${MUTED} block`}>{cart.items.length} ligne(s)</span>
              </td>
              <td className={`${TD} max-w-xl whitespace-pre-wrap`}>
                {cart.items.map((item) => {
                  const product = productById.get(item.productId)
                  const variant = product?.variants?.find((entry) => entry.id === item.variantId)
                  return `${product?.name ?? item.productId}${variant ? ` · ${variant.label}` : ''}${item.shade ? ` · ${item.shade}` : ''} × ${item.qty}`
                }).join('\n')}
              </td>
              <td className={TD}>{new Date(cart.updatedAt).toLocaleString('fr-FR')}</td>
            </Row>
          ))}
        </Table>
        <div className="flex items-center justify-between border-t border-filet px-6 py-3">
          <span className={MUTED}>Affichage {page.total === 0 ? 0 : page.offset + 1}–{end} sur {page.total}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page.offset === 0 || loading} onClick={() => setPage((current) => ({ ...current, offset: Math.max(0, current.offset - current.limit) }))} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
              Précédent
            </button>
            <button type="button" disabled={page.offset + page.limit >= page.total || loading} onClick={() => setPage((current) => ({ ...current, offset: current.offset + current.limit }))} className={`${FOCUS} rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40`}>
              Suivant
            </button>
          </div>
        </div>
      </Card>
    </>
  )
}
