import { CATEGORIES, PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { Chip } from '../ui/Badge'
import { MUTED } from '../ui/tokens'

/**
 * Catégories, sous-catégories et types.
 *
 * L’arbre est montré avec le nombre de produits à chaque nœud, y compris
 * les nœuds vides : une sous-catégorie déclarée mais sans produit est une
 * page de catalogue vide côté client. C’est précisément ce qu’on veut
 * repérer d’un coup d’œil.
 */
export default function Categories() {
  return (
    <>
      <PageHeader
        title="Catégories"
        subtitle={`${CATEGORIES.length} rayons, ${CATEGORIES.reduce((n, c) => n + c.subcategories.length, 0)} sous-rayons.`}
      />
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="flex flex-col gap-4">
        {CATEGORIES.map((c) => {
          const total = PRODUCTS.filter((p) => p.category === c.id).length
          return (
            <Card
              key={c.id}
              title={c.label}
              subtitle={c.tagline}
              action={
                total === 0 ? (
                  <Chip tone="alerte">Rayon vide</Chip>
                ) : (
                  <Chip tone="noir">{total} produits</Chip>
                )
              }
            >
              <ul className="grid grid-cols-3 gap-5 max-xl:grid-cols-2 max-md:grid-cols-1">
                {c.subcategories.map((s) => {
                  const n = PRODUCTS.filter((p) => p.category === c.id && p.subcategory === s.id).length
                  return (
                    <li key={s.id}>
                      <p className="flex items-center gap-2 text-[13px] font-medium text-encre">
                        {s.label}
                        <span className={n === 0 ? 'text-[#c5221f]' : 'text-ardoise'}>{n}</span>
                      </p>
                      <ul className="mt-1.5 flex flex-wrap gap-1.5">
                        {s.types.map((t) => (
                          <li key={t.id}>
                            <Chip>{t.label}</Chip>
                          </li>
                        ))}
                      </ul>
                    </li>
                  )
                })}
              </ul>
              {total === 0 && (
                <p className={`${MUTED} mt-5`}>
                  Ce rayon est déclaré dans la navigation mais ne contient aucun produit : côté boutique, il ouvre une
                  page vide.
                </p>
              )}
            </Card>
          )
        })}
      </div>
    </>
  )
}
