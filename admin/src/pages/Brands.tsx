import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS } from '../domain/data/products'
import { readOrders } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'
import { matches, useSearch } from '../lib/search'

/**
 * Marques.
 *
 * Il n’y a pas de table des marques : le catalogue porte un nom de maison
 * sur chaque produit, et la marque se déduit de là. C’est suffisant pour
 * piloter, et c’est honnête — tant qu’aucune marque n’a de logo, de récit
 * ni de page propre, prétendre les « gérer » serait exagéré.
 *
 * Ce que l’écran apporte vraiment : le poids de chaque maison au
 * catalogue et au chiffre d’affaires, ses rayons, et surtout les
 * orthographes voisines — « Nué » et « NUÉ » feraient deux marques sur le
 * site, et deux pages de filtre.
 */
interface Marque {
  nom: string
  produits: typeof PRODUCTS
  rayons: string[]
  prixMin: number
  prixMax: number
  note: number
  vendus: number
  revenu: number
}

/** Forme comparable d’un nom : casse, accents et espaces ignorés. */
const empreinte = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '')

export default function Brands() {
  const orders = useMemo(() => readOrders(), [])
  const { query } = useSearch()
  const [ouverte, setOuverte] = useState<string | null>(null)

  const marques = useMemo<Marque[]>(() => {
    const vendus = new Map<string, { qty: number; revenu: number }>()
    for (const o of orders.filter((x) => x.status !== 'annulee')) {
      for (const l of o.items) {
        const vu = vendus.get(l.brand) ?? { qty: 0, revenu: 0 }
        vu.qty += l.qty
        vu.revenu += l.unitPrice * l.qty
        vendus.set(l.brand, vu)
      }
    }

    const parNom = new Map<string, typeof PRODUCTS>()
    for (const p of PRODUCTS) {
      parNom.set(p.brand, [...(parNom.get(p.brand) ?? []), p])
    }

    return [...parNom.entries()]
      .map(([nom, produits]) => {
        const prix = produits.map((p) => p.price)
        const avis = produits.reduce((n, p) => n + p.reviews, 0)
        return {
          nom,
          produits,
          rayons: [...new Set(produits.map((p) => p.category))],
          prixMin: Math.min(...prix),
          prixMax: Math.max(...prix),
          note: avis ? produits.reduce((s, p) => s + p.rating * p.reviews, 0) / avis : 0,
          vendus: vendus.get(nom)?.qty ?? 0,
          revenu: vendus.get(nom)?.revenu ?? 0,
        }
      })
      .sort((a, b) => b.produits.length - a.produits.length)
  }, [orders])

  /** Noms qui se ressemblent de trop près pour être deux maisons. */
  const voisins = useMemo(() => {
    const groupes = new Map<string, string[]>()
    for (const m of marques) {
      const k = empreinte(m.nom)
      groupes.set(k, [...(groupes.get(k) ?? []), m.nom])
    }
    return [...groupes.values()].filter((g) => g.length > 1)
  }, [marques])

  const liste = marques.filter((m) => matches(m.nom, query))

  return (
    <>
      <PageHeader title="Marques" subtitle={`${marques.length} maisons représentées au catalogue.`} />
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Marques" value={marques.length} hint={`${PRODUCTS.length} produits au total`} />
        <StatTile
          label="Maison la mieux fournie"
          value={marques[0]?.nom ?? '—'}
          hint={marques[0] ? `${marques[0].produits.length} références` : undefined}
        />
        <StatTile
          label="Marques à une seule référence"
          value={marques.filter((m) => m.produits.length === 1).length}
          hint="Une page de marque pour un produit"
        />
        <StatTile label="Orthographes voisines" value={voisins.length} hint="Risque de marque dédoublée" />
      </div>

      {voisins.length > 0 && (
        <div className="mt-6 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4">
          <p className="text-[13px] leading-relaxed text-[#8c1d18]">
            <strong className="font-medium">Des noms de marque se ressemblent de trop près.</strong> Sur le site,
            chacun fait sa propre entrée de filtre et sa propre page : la cliente en voit deux là où il n’y a qu’une
            maison. À uniformiser dans le catalogue — {voisins.map((g) => g.join(' / ')).join(' · ')}.
          </p>
        </div>
      )}

      <Card className="mt-6" flush>
        <Table
          caption="Marques du catalogue"
          columns={['Marque', 'Références', 'Rayons', 'Gamme de prix', 'Note', 'Vendus', 'Chiffre']}
        >
          {liste.length === 0 ? (
            <EmptyRow colSpan={7}>Aucune marque ne correspond.</EmptyRow>
          ) : (
            liste.map((m) => (
              <Row key={m.nom}>
                <td className={TD}>
                  <button
                    type="button"
                    onClick={() => setOuverte(ouverte === m.nom ? null : m.nom)}
                    className="text-left font-medium underline-offset-4 hover:underline"
                    aria-expanded={ouverte === m.nom}
                  >
                    {m.nom}
                  </button>
                  {ouverte === m.nom && (
                    <ul className="mt-2 flex flex-col gap-1">
                      {m.produits.map((p) => (
                        <li key={p.id}>
                          <Link
                            to={`/produits/${p.id}`}
                            className="text-[12px] text-ardoise underline-offset-4 hover:underline"
                          >
                            {p.name} · {formatPrice(p.price)}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className={TD}>{m.produits.length}</td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1.5">
                    {m.rayons.map((r) => (
                      <Chip key={r}>{CATEGORIES.find((c) => c.id === r)?.label ?? r}</Chip>
                    ))}
                  </div>
                </td>
                <td className={TD}>
                  {m.prixMin === m.prixMax
                    ? formatPrice(m.prixMin)
                    : `${formatPrice(m.prixMin)} – ${formatPrice(m.prixMax)}`}
                </td>
                <td className={TD}>{m.note ? m.note.toFixed(1) : '—'}</td>
                <td className={TD}>{m.vendus || '—'}</td>
                <td className={TD}>{m.revenu ? formatPrice(m.revenu) : '—'}</td>
              </Row>
            ))
          )}
        </Table>
      </Card>

      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Une marque n’est qu’un nom, pour l’instant.</strong> Il n’y a ni
          logo, ni récit de maison, ni page de marque : le site ne propose que le filtre par marque dans le catalogue.
          Leur donner une identité propre — logo, texte, visuel d’en-tête — suppose de créer une véritable table des
          marques, ce qui ne se fait pas sans service pour la tenir.
        </p>
      </div>
    </>
  )
}
