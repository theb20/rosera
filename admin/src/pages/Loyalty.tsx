import { useMemo } from 'react'
import { formatPrice } from '../domain/config'
import { CART } from '../domain/data/cartConfig'
import { TIERS } from '../domain/data/loyalty'
import { readOrders } from '../domain/lib/orders'
import { readProfile } from '../domain/lib/profile'
import { summarize, tierFor, nextTier } from '../domain/lib/loyalty'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'

/**
 * Programme de fidélité.
 *
 * Deux natures de données sur le même écran, et il faut les distinguer :
 * les paliers sont écrits dans le code (lecture seule), les points d’un
 * membre se calculent à partir de ses commandes.
 */
export default function Loyalty() {
  const orders = useMemo(() => readOrders(), [])
  const profil = useMemo(() => readProfile(), [])
  const etat = useMemo(() => summarize(orders), [orders])
  const palier = tierFor(etat.points)
  const suivant = nextTier(etat.points)

  return (
    <>
      <PageHeader title="Fidélité" subtitle="« Les Amis de la Rosera » : paliers, avantages et points." />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Membres" value={profil.member ? 1 : 0} hint="Comptes ayant adhéré, sur ce poste" />
        <StatTile label="Points cumulés" value={etat.points} hint="Hors commandes annulées" />
        <StatTile label="Palier atteint" value={palier.name} hint={palier.perks[0]} />
        <StatTile
          label="Prochain palier"
          value={suivant ? suivant.name : '—'}
          hint={suivant ? `Encore ${etat.remaining} points` : 'Palier le plus haut atteint'}
        />
      </div>

      <div className="mt-6">
        <SourceNotice source="code" fichier="src/data/loyalty.ts" />
      </div>

      <Card
        flush
        title="Paliers"
        subtitle={`Un point par tranche de ${formatPrice(CART.pointsPerUnit)} réellement payée.`}
      >
        <Table caption="Paliers du programme" columns={['Palier', 'Seuil', 'Avantages']}>
          {TIERS.map((t) => (
            <Row key={t.id}>
              <td className={TD}>
                <span className="font-medium">{t.name}</span>
                {t.id === palier.id && (
                  <>
                    {' '}
                    <Chip tone="noir">Palier courant</Chip>
                  </>
                )}
              </td>
              <td className={TD}>{t.from === 0 ? 'Dès l’adhésion' : `${t.from} points`}</td>
              <td className={TD}>
                <ul className="flex flex-col gap-1">
                  {t.perks.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </td>
            </Row>
          ))}
        </Table>
      </Card>

      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Paliers de démonstration.</strong> Les seuils et les avantages
          ci-dessus ont été posés pour montrer le fonctionnement du programme. Ils engagent la maison vis-à-vis de ses
          clientes dès la mise en ligne : à confirmer avant.
        </p>
      </div>
    </>
  )
}
