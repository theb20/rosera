import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { fetchAdminBrands, fetchAdminProducts, createAdminBrand, deleteAdminBrand, updateAdminBrand, type AdminBrand } from '../lib/api'
import type { Product } from '../domain/data/products'
import { matches, useSearch } from '../lib/search'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { BTN, BTN_GHOST, TD } from '../ui/tokens'

function brandID(name: string) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)
}

export default function Brands() {
  const [brands, setBrands] = useState<AdminBrand[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const { query } = useSearch()

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [brandResult, productResult] = await Promise.all([fetchAdminBrands(), fetchAdminProducts()])
      setBrands(brandResult.items)
      setProducts(productResult.items)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les marques n’ont pas pu être chargées.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const productsByBrand = useMemo(() => {
    const grouped = new Map<string, Product[]>()
    for (const product of products) {
      grouped.set(product.brand, [...(grouped.get(product.brand) ?? []), product])
    }
    return grouped
  }, [products])

  const visibleBrands = brands.filter((brand) => matches(brand.name, query))

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = name.trim()
    const id = brandID(trimmed)
    if (!trimmed || !id) {
      setError('Saisissez un nom de marque valide.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await createAdminBrand({ id, name: trimmed })
      setName('')
      setNotice('Marque créée.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La marque n’a pas pu être créée.')
    } finally {
      setSaving(false)
    }
  }

  async function saveEdit(id: string) {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await updateAdminBrand(id, editName)
      setEditing(null)
      setNotice('Marque mise à jour et produits associés synchronisés.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La marque n’a pas pu être mise à jour.')
    } finally {
      setSaving(false)
    }
  }

  async function remove(brand: AdminBrand) {
    // Le serveur refuse par un 409 une marque encore rattachée. Le dire ici, plutôt
    // que de sortir en silence: un bouton qui ne réagit pas n'apprend rien.
    if (brand.productCount > 0) {
      setNotice('')
      setError(
        `« ${brand.name} » est rattachée à ${brand.productCount} produit${brand.productCount > 1 ? 's' : ''}. ` +
          'Réaffectez-les à une autre marque avant de la supprimer.',
      )
      return
    }
    if (!window.confirm(`Supprimer la marque « ${brand.name} » ?`)) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await deleteAdminBrand(brand.id)
      setNotice('Marque supprimée.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La marque n’a pas pu être supprimée.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Marques" subtitle={`${brands.length} marques enregistrées dans le catalogue.`} />
      <SourceNotice source="serveur" fichier="API /v1/catalog/brands · SQLite" />

      {error && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded border border-[#a8d5b5] bg-[#e8f5e9] px-4 py-3 text-[13px] text-[#1b5e20]">{notice}</p>}

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Marques" value={brands.length} />
        <StatTile label="Produits rattachés" value={brands.reduce((total, brand) => total + brand.productCount, 0)} />
        <StatTile label="Marques sans produit" value={brands.filter((brand) => brand.productCount === 0).length} />
      </div>

      <Card className="mt-6">
        <h2 className="mb-3 text-[15px] font-medium">Ajouter une marque</h2>
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-[13px] text-ardoise">
            Nom de la marque
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={160}
              required
              className="h-10 rounded border border-filet bg-white px-3 text-encre"
            />
          </label>
          <button type="submit" disabled={saving || loading} className={BTN}>Créer la marque</button>
        </form>
      </Card>

      <Card className="mt-6" flush>
        <Table caption="Marques enregistrées" columns={['Marque', 'Produits associés', 'Actions']}>
          {loading ? (
            <EmptyRow colSpan={3}>Chargement des marques…</EmptyRow>
          ) : visibleBrands.length === 0 ? (
            <EmptyRow colSpan={3}>Aucune marque ne correspond.</EmptyRow>
          ) : (
            visibleBrands.map((brand) => (
              <Row key={brand.id}>
                <td className={TD}>
                  {editing === brand.id ? (
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void saveEdit(brand.id)
                      }}
                    >
                      <input
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        maxLength={160}
                        required
                        aria-label="Nom de la marque"
                        className="h-9 min-w-48 rounded border border-filet px-2"
                      />
                      <button type="submit" disabled={saving} className={BTN}>Enregistrer</button>
                      <button type="button" disabled={saving} className={BTN_GHOST} onClick={() => setEditing(null)}>Annuler</button>
                    </form>
                  ) : (
                    <div>
                      <p className="font-medium">{brand.name}</p>
                      <p className="text-[12px] text-ardoise">Identifiant : {brand.id}</p>
                    </div>
                  )}
                  {editing !== brand.id && (productsByBrand.get(brand.name)?.length ?? 0) > 0 && (
                    <ul className="mt-2 text-[12px] text-ardoise">
                      {productsByBrand.get(brand.name)?.map((product) => <li key={product.id}>{product.name}</li>)}
                    </ul>
                  )}
                </td>
                <td className={TD}>{brand.productCount}</td>
                <td className={TD}>
                  {editing !== brand.id && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        className={BTN_GHOST}
                        onClick={() => {
                          setEditing(brand.id)
                          setEditName(brand.name)
                        }}
                      >
                        Modifier
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        className={BTN_GHOST}
                        title={brand.productCount > 0 ? 'Réaffectez les produits avant de supprimer cette marque.' : undefined}
                        onClick={() => void remove(brand)}
                      >
                        Supprimer
                      </button>
                    </div>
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
