import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Star } from 'lucide-react'
import { PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { Row } from '../ui/Table'
import { MUTED, TD } from '../ui/tokens'

/**
 * Avis.
 *
 * Il n’y a pas d’avis : il y a une note moyenne et un nombre d’avis,
 * écrits dans la fiche produit. Aucun texte, aucun auteur, aucune date.
 * L’écran le dit franchement plutôt que d’afficher un tableau vide de
 * « commentaires » qui laisserait croire à une modération possible.
 */
export default function Reviews() {
  const classes = useMemo(() => [...PRODUCTS].sort((a, b) => b.reviews - a.reviews), [])
  const total = PRODUCTS.reduce((n, p) => n + p.reviews, 0)
  const moyenne = PRODUCTS.reduce((s, p) => s + p.rating * p.reviews, 0) / (total || 1)
  const faibles = PRODUCTS.filter((p) => p.rating < 4.3)

  return (
    <>
      <PageHeader title="Avis" subtitle="Notes et volumes déclarés sur les fiches produit." />
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        <StatTile label="Avis déclarés" value={total} hint="Somme des compteurs de fiche" icon={<Star size={18} />} />
        <StatTile label="Note moyenne" value={moyenne.toFixed(2)} hint="Pondérée par le nombre d’avis" />
        <StatTile label="Sous 4,3" value={faibles.length} hint="Références les moins bien notées" />
      </div>

      <div className="mt-6 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Aucun avis n’est consultable.</strong> Les fiches portent une note
          et un compteur, pas de texte, pas d’auteur, pas de date : il n’y a donc rien à lire, à répondre ni à modérer.
          Tant qu’aucun service de collecte n’existe, ces chiffres ne reposent sur aucun avis réel — ils ne devraient
          pas rester affichés en ligne.
        </p>
      </div>

      <Card flush className="mt-6" title="Par produit">
        <Table caption="Notes par produit" columns={['Produit', 'Note', 'Avis', 'Répartition']}>
          {classes.map((p) => (
            <Row key={p.id}>
              <td className={TD}>
                <Link to={`/produits/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                  {p.name}
                </Link>
                <span className="block text-[12px] text-ardoise">{p.brand}</span>
              </td>
              <td className={TD}>{p.rating.toFixed(1)}</td>
              <td className={TD}>{p.reviews}</td>
              <td className={`${TD} w-[220px]`}>
                {/* Barre de la note sur cinq : lue d’un coup d’œil, chiffre à côté. */}
                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-full rounded-full bg-fond">
                    <div className="h-full rounded-full bg-noir" style={{ width: `${(p.rating / 5) * 100}%` }} />
                  </div>
                  <span className="shrink-0 text-[12px] text-ardoise">{Math.round((p.rating / 5) * 100)} %</span>
                </div>
              </td>
            </Row>
          ))}
        </Table>
      </Card>
    </>
  )
}
