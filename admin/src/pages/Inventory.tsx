import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'

/** En deçà, on prévient. Seuil d’atelier, pas de science. */
const SEUIL_BAS = 5

export default function Inventory() {
  const { renseignes, inconnus, ruptures, bas } = useMemo(() => {
    const renseignes = PRODUCTS.filter((p) => p.stock !== undefined)
    return {
      renseignes,
      inconnus: PRODUCTS.filter((p) => p.stock === undefined),
      ruptures: renseignes.filter((p) => p.stock === 0),
      bas: renseignes.filter((p) => p.stock! > 0 && p.stock! <= SEUIL_BAS),
    }
  }, [])

  return (
    <>
      <PageHeader title="Stock" subtitle="Unités disponibles, et surtout ce qui n’est pas renseigné." />
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Références suivies" value={renseignes.length} hint={`sur ${PRODUCTS.length} au catalogue`} />
        <StatTile label="Stock non renseigné" value={inconnus.length} hint="Ni disponible ni en rupture : inconnu" />
        <StatTile label="En rupture" value={ruptures.length} hint="Stock déclaré à zéro" icon={<AlertTriangle size={18} />} />
        <StatTile label="Stock bas" value={bas.length} hint={`${SEUIL_BAS} unités ou moins`} />
      </div>

      {/*
        Le point important de cet écran. `stock: undefined` ne veut pas dire
        zéro : la boutique n’affirme rien là-dessus, et c’est volontaire
        faute de service de stock. Confondre les deux ferait vendre un
        produit absent, ou retirer de la vente un produit disponible.
      */}
      <div className="mt-6 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">« Non renseigné » n’est pas « zéro ».</strong> Pour{' '}
          {inconnus.length} références, la boutique ne connaît pas le stock et n’affirme donc rien : elle les vend sans
          promesse de disponibilité. Les mettre à zéro les retirerait de la vente ; les laisser ainsi fait courir le
          risque d’une commande impossible à honorer. C’est le premier service à brancher.
        </p>
      </div>

      <div className="mt-6 flex flex-col gap-4">
        <Card flush title="À surveiller" subtitle="Ruptures et stocks bas, les plus faibles d’abord.">
          <Table caption="Produits en rupture ou en stock bas" columns={['Produit', 'Stock', 'Prix', 'État']}>
            {[...ruptures, ...bas].length === 0 ? (
              <EmptyRow colSpan={4}>Aucune alerte sur les références dont le stock est renseigné.</EmptyRow>
            ) : (
              [...ruptures, ...bas]
                .sort((a, b) => a.stock! - b.stock!)
                .map((p) => (
                  <Row key={p.id}>
                    <td className={TD}>
                      <Link to={`/produits/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                        {p.name}
                      </Link>
                      <span className="block text-[12px] text-ardoise">{p.brand}</span>
                    </td>
                    <td className={TD}>{p.stock}</td>
                    <td className={TD}>{formatPrice(p.price)}</td>
                    <td className={TD}>
                      {p.stock === 0 ? <Chip tone="alerte">Rupture</Chip> : <Chip>Stock bas</Chip>}
                    </td>
                  </Row>
                ))
            )}
          </Table>
        </Card>

        <Card flush title="Stock non renseigné" subtitle="Vendus sans promesse de disponibilité.">
          <Table caption="Produits dont le stock n’est pas renseigné" columns={['Produit', 'Rayon', 'Prix', 'Contenances']}>
            {inconnus.length === 0 ? (
              <EmptyRow colSpan={4}>Tous les stocks sont renseignés.</EmptyRow>
            ) : (
              inconnus.map((p) => (
                <Row key={p.id}>
                  <td className={TD}>
                    <Link to={`/produits/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                      {p.name}
                    </Link>
                    <span className="block text-[12px] text-ardoise">{p.brand}</span>
                  </td>
                  <td className={TD}>{p.category}</td>
                  <td className={TD}>{formatPrice(p.price)}</td>
                  <td className={TD}>
                    {p.variants ? `${p.variants.length} contenances` : <span className={MUTED}>Une seule</span>}
                  </td>
                </Row>
              ))
            )}
          </Table>
        </Card>
      </div>
    </>
  )
}
