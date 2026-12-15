import { COLLECTIONS } from '../domain/data/collections'
import { CATEGORIES, PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { TD } from '../ui/tokens'

/**
 * Collections mises en avant.
 *
 * Une collection ne liste pas des produits : elle mène à un rayon. On
 * vérifie donc ici que ce rayon existe et qu’il contient quelque chose —
 * une collection qui ouvre sur un rayon vide laisse une belle image et une
 * page blanche derrière, et rien ne le signale côté client.
 */
export default function Collections() {
  return (
    <>
      <PageHeader title="Collections" subtitle={`${COLLECTIONS.length} sélections mises en avant sur le site.`} />
      <SourceNotice source="code" fichier="src/data/collections.ts" />

      <Card flush>
        <Table
          caption="Collections"
          columns={['N°', 'Collection', 'Année', 'Mène au rayon', 'Notes', 'Visuel']}
        >
          {COLLECTIONS.length === 0 ? (
            <EmptyRow colSpan={6}>Aucune collection n’est déclarée.</EmptyRow>
          ) : (
            COLLECTIONS.map((c) => {
              const rayon = CATEGORIES.find((r) => r.id === c.category)
              const peuple = PRODUCTS.filter((p) => p.category === c.category).length
              return (
                <Row key={c.id}>
                  <td className={TD}>{c.index}</td>
                  <td className={TD}>
                    <span className="font-medium">{c.name}</span>
                    <span className="block text-[12px] text-ardoise">{c.tagline}</span>
                  </td>
                  <td className={TD}>{c.year}</td>
                  <td className={TD}>
                    {!rayon ? (
                      <Chip tone="alerte">Rayon inconnu : {c.category}</Chip>
                    ) : peuple === 0 ? (
                      <Chip tone="alerte">{rayon.label} — vide</Chip>
                    ) : (
                      <span>
                        {rayon.label} <span className="text-ardoise">({peuple})</span>
                      </span>
                    )}
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {c.notes.map((n) => (
                        <Chip key={n}>{n}</Chip>
                      ))}
                    </div>
                  </td>
                  <td className={TD}>
                    <code className="text-[12px] text-ardoise">{c.image}</code>
                  </td>
                </Row>
              )
            })
          )}
        </Table>
      </Card>
    </>
  )
}
