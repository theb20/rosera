import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS, replaceProducts, type Category, type CategoryDef, type Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, TD } from '../ui/tokens'
import { Check, Pencil, Plus, Table2, Trash2, X } from 'lucide-react'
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
  const [editionId, setEditionId] = useState<string | null>(null)
  const [prixEdition, setPrixEdition] = useState('')
  const [stockEdition, setStockEdition] = useState('')
  const [motifStock, setMotifStock] = useState('')
  const [savingField, setSavingField] = useState<'prix' | 'stock' | null>(null)
  const [editError, setEditError] = useState('')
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
  const produitEnEdition = products.find((product) => product.id === editionId)

  const ouvrirEdition = (product: Product) => {
    setEditionId(product.id)
    setPrixEdition(String(product.price))
    setStockEdition(typeof product.stock === 'number' ? String(product.stock) : '')
    setMotifStock('')
    setEditError('')
  }

  const mettreAJourProduit = (saved: Product) => {
    setProducts((current) => current.map((product) => product.id === saved.id ? saved : product))
    replaceProducts(PRODUCTS.map((product) => product.id === saved.id ? saved : product))
  }

  const enregistrerPrix = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!produitEnEdition) return
    const price = Number(prixEdition)
    if (!prixEdition.trim() || !Number.isSafeInteger(price) || price < 0) {
      setEditError('Le prix doit être un nombre entier positif ou nul.')
      return
    }
    setSavingField('prix')
    setEditError('')
    setNotice('')
    try {
      const saved = await adminApi<Product>(`/v1/catalog/products/${encodeURIComponent(produitEnEdition.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...produitEnEdition, price }),
      })
      mettreAJourProduit(saved)
      setPrixEdition(String(saved.price))
      setNotice(`Prix de « ${saved.name} » enregistré.`)
    } catch (cause) {
      setEditError(cause instanceof Error ? cause.message : 'Le prix n’a pas pu être enregistré.')
    } finally {
      setSavingField(null)
    }
  }

  const enregistrerStock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!produitEnEdition) return
    if (produitEnEdition.variants?.length) {
      setEditError('Les stocks des produits à variantes se modifient dans le module Stock, variante par variante.')
      return
    }
    const stock = Number(stockEdition)
    if (!stockEdition.trim() || !Number.isSafeInteger(stock) || stock < 0 || stock > 1_000_000_000 || !motifStock.trim()) {
      setEditError('Saisissez une quantité entière valide et le motif obligatoire du mouvement.')
      return
    }
    setSavingField('stock')
    setEditError('')
    setNotice('')
    try {
      const saved = await adminApi<Product>(
        `/v1/catalog/products/${encodeURIComponent(produitEnEdition.id)}/stock`,
        {
          method: 'PATCH',
          body: JSON.stringify({ stock, reason: motifStock.trim() }),
        },
      )
      mettreAJourProduit(saved)
      setStockEdition(typeof saved.stock === 'number' ? String(saved.stock) : '')
      setMotifStock('')
      setNotice(`Stock de « ${saved.name} » enregistré avec son mouvement.`)
    } catch (cause) {
      setEditError(cause instanceof Error ? cause.message : 'Le stock n’a pas pu être enregistré.')
    } finally {
      setSavingField(null)
    }
  }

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
              Import / export CSV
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
      {editError && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{editError}</p>}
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
          columns={['Sélection', 'Produit', 'Rayon', 'Prix', 'Note', 'Stock', 'Signes', 'Actions']}
        >
          {loading ? (
            <EmptyRow colSpan={8}>Chargement du catalogue…</EmptyRow>
          ) : liste.length === 0 ? (
            <EmptyRow colSpan={8}>Aucun produit ne correspond.</EmptyRow>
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
                  {editionId === p.id ? (
                    <form onSubmit={enregistrerPrix} className="grid min-w-32 gap-2">
                      <label className="sr-only" htmlFor={`price-${p.id}`}>Prix de {p.name}</label>
                      <input
                        id={`price-${p.id}`}
                        type="number"
                        min="0"
                        step="1"
                        required
                        value={prixEdition}
                        onChange={(event) => setPrixEdition(event.target.value)}
                        className="h-9 w-32 rounded border border-filet bg-white px-2 text-[13px]"
                      />
                      <button type="submit" disabled={savingField !== null} className={`${BTN_GHOST} min-h-8 px-2 text-[12px]`}>
                        <Check size={14} aria-hidden="true" /> {savingField === 'prix' ? 'Enregistrement…' : 'Enregistrer prix'}
                      </button>
                    </form>
                  ) : (
                    <>
                      {formatPrice(p.price)}
                      {p.oldPrice && <s className="ml-2 text-[12px] text-ardoise">{formatPrice(p.oldPrice)}</s>}
                    </>
                  )}
                </td>
                <td className={TD}>
                  {p.rating.toFixed(1)} <span className="text-ardoise">({p.reviews})</span>
                </td>
                <td className={TD}>
                  {/*
                    `undefined` veut dire « non renseigné », pas « zéro » :
                    afficher 0 ferait croire à une rupture.
                  */}
                  {editionId === p.id && !p.variants?.length ? (
                    <form onSubmit={enregistrerStock} className="grid min-w-40 gap-2">
                      <label className="sr-only" htmlFor={`stock-${p.id}`}>Stock de {p.name}</label>
                      <input
                        id={`stock-${p.id}`}
                        type="number"
                        min="0"
                        max="1000000000"
                        step="1"
                        required
                        value={stockEdition}
                        onChange={(event) => setStockEdition(event.target.value)}
                        placeholder="Non renseigné"
                        className="h-9 w-32 rounded border border-filet bg-white px-2 text-[13px]"
                      />
                      <label className="sr-only" htmlFor={`reason-${p.id}`}>Motif de l’ajustement de stock</label>
                      <input
                        id={`reason-${p.id}`}
                        maxLength={250}
                        required
                        value={motifStock}
                        onChange={(event) => setMotifStock(event.target.value)}
                        placeholder="Motif obligatoire"
                        className="h-9 w-40 rounded border border-filet bg-white px-2 text-[12px]"
                      />
                      <button type="submit" disabled={savingField !== null} className={`${BTN_GHOST} min-h-8 px-2 text-[12px]`}>
                        <Check size={14} aria-hidden="true" /> {savingField === 'stock' ? 'Enregistrement…' : 'Enregistrer stock'}
                      </button>
                    </form>
                  ) : p.stock === undefined ? (
                    <span className="text-ardoise">Non renseigné</span>
                  ) : p.stock}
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
                <td className={TD}>
                  {editionId === p.id ? (
                    <div className="grid gap-2">
                      {p.variants?.length ? (
                        <Link to="/stock" className="text-[12px] underline underline-offset-2">
                          Ajuster les variantes dans Stock
                        </Link>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => { setEditionId(null); setEditError('') }}
                        disabled={savingField !== null}
                        className={`${BTN_GHOST} min-h-8 px-2 text-[12px]`}
                      >
                        <X size={14} aria-hidden="true" /> Fermer
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => ouvrirEdition(p)}
                      className={`${BTN_GHOST} min-h-8 px-2 text-[12px]`}
                      aria-label={`Modifier prix et stock de ${p.name}`}
                    >
                      <Pencil size={14} aria-hidden="true" /> Modifier
                    </button>
                  )}
                </td>
              </Row>
            ))
          )}
        </Table>
      </Card>
    </>
  )
}
