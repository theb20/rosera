import { formatPrice } from '../domain/config'
import { CART, PROMO_CODES } from '../domain/data/cartConfig'
import { SAMPLES } from '../domain/data/samples'
import { PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { TD } from '../ui/tokens'

/** Un code est-il encore valable aujourd’hui ? */
const expire = (iso?: string) => Boolean(iso) && new Date(iso!) < new Date()

export default function Promotions() {
  const soldes = PRODUCTS.filter((p) => p.oldPrice)
  const exclus = PRODUCTS.filter((p) => p.noPromo)

  return (
    <>
      <PageHeader title="Promotions" subtitle="Codes de réduction, articles en baisse et échantillons offerts." />
      <SourceNotice source="code" fichier="src/data/cartConfig.ts · src/data/samples.ts" />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Codes actifs" value={PROMO_CODES.filter((c) => !expire(c.expiresAt)).length} hint={`${PROMO_CODES.length} au total`} />
        <StatTile label="Articles en baisse" value={soldes.length} hint="Avec un prix barré" />
        <StatTile label="Exclus des promotions" value={exclus.length} hint="Le panier le signale sur la ligne" />
        <StatTile label="Échantillons" value={SAMPLES.length} hint={`${CART.samplesMax} au choix par commande`} />
      </div>

      <div className="mt-6 flex flex-col gap-4">
        <Card flush title="Codes de réduction">
          <Table caption="Codes de réduction" columns={['Code', 'Remise', 'Minimum d’achat', 'Expiration', 'État']}>
            {PROMO_CODES.length === 0 ? (
              <EmptyRow colSpan={5}>Aucun code n’est déclaré.</EmptyRow>
            ) : (
              PROMO_CODES.map((c) => (
                <Row key={c.code}>
                  <td className={TD}>
                    <code className="rounded bg-fond px-2 py-1 font-medium">{c.code}</code>
                  </td>
                  <td className={TD}>{c.kind === 'percent' ? `${c.value} %` : formatPrice(c.value)}</td>
                  <td className={TD}>{c.minSubtotal ? formatPrice(c.minSubtotal) : '—'}</td>
                  <td className={TD}>
                    {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString('fr-FR') : 'Sans limite'}
                  </td>
                  <td className={TD}>
                    {expire(c.expiresAt) ? <Chip tone="alerte">Expiré</Chip> : <Chip tone="noir">Actif</Chip>}
                  </td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card flush title="Articles en baisse" subtitle="Les produits dont le prix barré est renseigné.">
          <Table caption="Articles en baisse" columns={['Produit', 'Prix barré', 'Prix actuel', 'Remise']}>
            {soldes.length === 0 ? (
              <EmptyRow colSpan={4}>Aucun article n’est en baisse.</EmptyRow>
            ) : (
              soldes.map((p) => (
                <Row key={p.id}>
                  <td className={TD}>
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-[12px] text-ardoise">{p.brand}</span>
                  </td>
                  <td className={TD}>
                    <s className="text-ardoise">{formatPrice(p.oldPrice!)}</s>
                  </td>
                  <td className={TD}>{formatPrice(p.price)}</td>
                  <td className={TD}>−{Math.round((1 - p.price / p.oldPrice!) * 100)} %</td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card flush title="Échantillons" subtitle={`La cliente en choisit ${CART.samplesMax} par commande.`}>
          <Table caption="Échantillons offerts" columns={['Échantillon', 'Maison', 'Note']}>
            {SAMPLES.map((s) => (
              <Row key={s.id}>
                <td className={TD}>{s.name}</td>
                <td className={TD}>{s.brand}</td>
                <td className={TD}>{s.note}</td>
              </Row>
            ))}
          </Table>
        </Card>
      </div>
    </>
  )
}
