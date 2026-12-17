import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS, replaceProducts, type Category, type CategoryDef, type Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, TD } from '../ui/tokens'
import { Plus, Table2, Trash2 } from 'lucide-react'
import { matches, useSearch } from '../lib/search'
import { useAdminConfig } from '../lib/useAdminConfig'
import { adminApi, fetchAdminProducts } from '../lib/api'

type Tri = 'nom' | 'prix' | 'note' | 'avis'

export default function Products() {
  const [rayon, setRayon] = useState<Category | 'tout'>('tout')
  // Archiver n'efface pas : le produit reste au catalogue avec active=false.
  // Sans ce filtre, un produit archivé reste dans la liste et le geste semble sans effet.
  const [masquerArchives, setMasquerArchives] = useState(true)
  const [tri, setTri] = useState<Tri>('nom')
  const [products, setProducts] = useState<Product[]>([])
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [notice, setNotice] = useState('')
  const { query } = useSearch()
  const categoryConfig = useAdminConfig<CategoryDef[]>('catalog-categories', CATEGORIES)
  const categories = categoryConfig.value

  useEffect(() => {
    let active = true
    fetchAdminProducts()
      .then((result) => {
        if (active) {
          setProducts(result.items)
          replaceProducts(result.items)
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Le catalogue n’a pas pu être chargé.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const liste = useMemo(() => {
    const l = products.filter(
      (p) =>
        (rayon === 'tout' || p.category === rayon) &&
        (!masquerArchives || p.active !== false) &&
        matches(`${p.name} ${p.brand} ${p.id}`, query),
    )
    const ordre: Record<Tri, (a: typeof l[number], b: typeof l[number]) => number> = {
      nom: (a, b) => a.name.localeCompare(b.name, 'fr'),
      prix: (a, b) => b.price - a.price,
      note: (a, b) => b.rating - a.rating,
      avis: (a, b) => b.reviews - a.reviews,
    }
    return [...l].sort(ordre[tri])
  }, [products, rayon, tri, query, masquerArchives])

  const visibles = masquerArchives ? products.filter((p) => p.active !== false) : products
  const archives = products.filter((p) => p.active === false).length
  const selectionVisible = liste.filter((product) => selection.has(product.id))
  const toutSelectionne = liste.length > 0 && selectionVisible.length === liste.length

  useEffect(() => {
    setSelection((current) => {
      const visibleIds = new Set(liste.map((product) => product.id))
      const next = new Set([...current].filter((id) => visibleIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [liste])

  const basculerSelectionVisible = () => {
    setSelection((current) => {
      const next = new Set(current)
      if (toutSelectionne) liste.forEach((product) => next.delete(product.id))
      else liste.forEach((product) => next.add(product.id))
      return next
    })
  }

  const supprimerSelection = async () => {
    if (selectionVisible.length === 0) return
    const noms = selectionVisible.map((product) => `« ${product.name} »`).join(', ')
    const detail = selectionVisible.length <= 3 ? ` (${noms})` : ''
    if (!window.confirm(
      `Supprimer définitivement ${selectionVisible.length} produit${selectionVisible.length > 1 ? 's' : ''}${detail} ?\n\nLes variantes, coûts d’achat, mouvements de stock et lignes de ces produits dans les paniers actifs seront supprimés. Si un produit parent est sélectionné, sélectionnez aussi ses fiches de teinte rattachées. Les commandes historiques sont conservées; la suppression sera refusée si une vente existe.`,
    )) return

    setDeleting(true)
    setDeleteError('')
    setNotice('')
    try {
      const response = await adminApi<{ deleted: number }>('/v1/catalog/products/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectionVisible.map((product) => product.id) }),
      })
      const deletedIds = new Set(selectionVisible.map((product) => product.id))
      const remaining = products.filter((product) => !deletedIds.has(product.id))
      setProducts(remaining)
      replaceProducts(PRODUCTS.filter((product) => !deletedIds.has(product.id)))
      setSelection(new Set())
      setNotice(`${response.deleted} produit${response.deleted > 1 ? 's' : ''} supprimé${response.deleted > 1 ? 's' : ''}.`)
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Les produits n’ont pas pu être supprimés.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Produits"
        subtitle={`${visibles.length} références ${masquerArchives ? 'publiées' : 'au catalogue'}${archives > 0 ? ` · ${archives} archivée${archives > 1 ? 's' : ''}` : ''}.`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/produits/import" className={BTN_GHOST}>
              <Table2 size={15} aria-hidden="true" />
              Ajout en masse
            </Link>
            <Link to="/produits/nouveau" className={BTN}>
              <Plus size={15} aria-hidden="true" />
              Nouveau produit
            </Link>
          </div>
        }
      />
      <SourceNotice source="serveur" fichier="API /v1/catalog/products · SQLite" />
      {(error || categoryConfig.error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{error || `Les catégories enregistrées n’ont pas pu être chargées : ${categoryConfig.error}`}</p>}
      {deleteError && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">Suppression impossible : {deleteError}</p>}
      {notice && <p role="status" className="mb-4 rounded border border-filet bg-fond px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setRayon('tout')}
          className={`h-8 rounded-full px-3.5 text-[13px] transition-colors ${
            rayon === 'tout' ? 'bg-noir text-white' : 'border border-filet bg-white hover:bg-fond'
          }`}
        >
          Tous <span className={rayon === 'tout' ? 'text-white/70' : 'text-ardoise'}>{visibles.length}</span>
        </button>
        {categories.map((c) => {
          const n = visibles.filter((p) => p.category === c.id).length
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setRayon(c.id as Category)}
              className={`h-8 rounded-full px-3.5 text-[13px] transition-colors ${
                rayon === c.id ? 'bg-noir text-white' : 'border border-filet bg-white hover:bg-fond'
              }`}
            >
              {c.label} <span className={rayon === c.id ? 'text-white/70' : 'text-ardoise'}>{n}</span>
            </button>
          )
        })}

        <label className="ml-auto flex items-center gap-2 text-[13px] text-ardoise">
          <input
            type="checkbox"
            checked={masquerArchives}
            onChange={(e) => setMasquerArchives(e.target.checked)}
            className="h-3.5 w-3.5 accent-noir"
          />
          Masquer les archivés{archives > 0 ? ` (${archives})` : ''}
        </label>

        <label className="flex items-center gap-2 text-[13px] text-ardoise">
          Trier par
          <select
            value={tri}
            onChange={(e) => setTri(e.target.value as Tri)}
            className="h-8 rounded border border-filet bg-white px-2 text-[13px] text-encre"
          >
            <option value="nom">Nom</option>
            <option value="prix">Prix décroissant</option>
            <option value="note">Note</option>
            <option value="avis">Nombre d’avis</option>
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_GHOST} onClick={basculerSelectionVisible} disabled={loading || deleting || liste.length === 0}>
          {toutSelectionne ? 'Désélectionner les résultats' : 'Sélectionner les résultats'}
        </button>
        {selectionVisible.length > 0 && (
          <>
            <span className="text-[13px] text-ardoise" aria-live="polite">
              {selectionVisible.length} sélectionné{selectionVisible.length > 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => void supprimerSelection()}
              disabled={deleting}
              className={`${BTN_GHOST} border-[#f3b4b1] text-[#c5221f] disabled:opacity-50`}
            >
              <Trash2 size={15} aria-hidden="true" />
              {deleting ? 'Suppression…' : 'Supprimer la sélection'}
            </button>
          </>
        )}
      </div>

      <Card flush>
        <Table
          caption="Catalogue des produits"
          columns={['Sélection', 'Produit', 'Rayon', 'Prix', 'Note', 'Stock', 'Signes']}
        >
          {loading ? (
            <EmptyRow colSpan={7}>Chargement du catalogue…</EmptyRow>
          ) : liste.length === 0 ? (
            <EmptyRow colSpan={7}>Aucun produit ne correspond.</EmptyRow>
          ) : (
            liste.map((p) => (
              <Row key={p.id}>
                <td className={TD}>
                  <input
                    type="checkbox"
                    checked={selection.has(p.id)}
                    disabled={deleting}
                    onChange={() => {
                      setSelection((current) => {
                        const next = new Set(current)
                        if (next.has(p.id)) next.delete(p.id)
                        else next.add(p.id)
                        return next
                      })
                    }}
                    aria-label={`Sélectionner ${p.name}`}
                    className="h-4 w-4 accent-noir"
                  />
                </td>
                <td className={TD}>
                  <div className="flex items-center gap-3">
                    {/* Pastille des deux teintes du visuel : repère visuel sans charger d’image. */}
                    <span
                      aria-hidden="true"
                      className="h-8 w-8 shrink-0 rounded"
                      style={{ background: `linear-gradient(135deg, ${p.tint[0]}, ${p.tint[1]})` }}
                    />
                    <span className="min-w-0">
                      <Link to={`/produits/${p.id}`} className="block font-medium underline-offset-4 hover:underline">
                        {p.name}
                      </Link>
                      <span className="block text-[12px] text-ardoise">{p.brand}</span>
                    </span>
                  </div>
                </td>
                <td className={TD}>{categories.find((c) => c.id === p.category)?.label ?? p.category}</td>
                <td className={TD}>
                  {formatPrice(p.price)}
                  {p.oldPrice && <s className="ml-2 text-[12px] text-ardoise">{formatPrice(p.oldPrice)}</s>}
                </td>
                <td className={TD}>
                  {p.rating.toFixed(1)} <span className="text-ardoise">({p.reviews})</span>
                </td>
                <td className={TD}>
                  {/*
                    `undefined` veut dire « non renseigné », pas « zéro » :
                    afficher 0 ferait croire à une rupture.
                  */}
                  {p.stock === undefined ? <span className="text-ardoise">Non renseigné</span> : p.stock}
                </td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1.5">
                    {p.isNew && <Chip>Nouveau</Chip>}
                    {p.isBestSeller && <Chip>Best-seller</Chip>}
                    {p.engravable && <Chip>Gravable</Chip>}
                    {p.noPromo && <Chip tone="alerte">Hors promo</Chip>}
                    {p.variants && <Chip>{p.variants.length} contenances</Chip>}
                    {p.active === false && <Chip tone="alerte">Archivé</Chip>}
                  </div>
                </td>
              </Row>
            ))
          )}
        </Table>
      </Card>
    </>
  )
}
