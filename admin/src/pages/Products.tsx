import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS, type Category } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, TD } from '../ui/tokens'
import { Plus, Table2 } from 'lucide-react'
import { matches, useSearch } from '../lib/search'

type Tri = 'nom' | 'prix' | 'note' | 'avis'

export default function Products() {
  const [rayon, setRayon] = useState<Category | 'tout'>('tout')
  const [tri, setTri] = useState<Tri>('nom')
  const { query } = useSearch()

  const liste = useMemo(() => {
    const l = PRODUCTS.filter(
      (p) => (rayon === 'tout' || p.category === rayon) && matches(`${p.name} ${p.brand} ${p.id}`, query),
    )
    const ordre: Record<Tri, (a: typeof l[number], b: typeof l[number]) => number> = {
      nom: (a, b) => a.name.localeCompare(b.name, 'fr'),
      prix: (a, b) => b.price - a.price,
      note: (a, b) => b.rating - a.rating,
      avis: (a, b) => b.reviews - a.reviews,
    }
    return [...l].sort(ordre[tri])
  }, [rayon, tri, query])

  return (
    <>
      <PageHeader
        title="Produits"
        subtitle={`${PRODUCTS.length} références au catalogue.`}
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
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setRayon('tout')}
          className={`h-8 rounded-full px-3.5 text-[13px] transition-colors ${
            rayon === 'tout' ? 'bg-noir text-white' : 'border border-filet bg-white hover:bg-fond'
          }`}
        >
          Tous <span className={rayon === 'tout' ? 'text-white/70' : 'text-ardoise'}>{PRODUCTS.length}</span>
        </button>
        {CATEGORIES.map((c) => {
          const n = PRODUCTS.filter((p) => p.category === c.id).length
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

      <Card flush>
        <Table
          caption="Catalogue des produits"
          columns={['Produit', 'Rayon', 'Prix', 'Note', 'Stock', 'Signes']}
        >
          {liste.length === 0 ? (
            <EmptyRow colSpan={6}>Aucun produit ne correspond.</EmptyRow>
          ) : (
            liste.map((p) => (
              <Row key={p.id}>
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
                <td className={TD}>{CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category}</td>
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
