import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Star } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { CATEGORIES, PRODUCTS, getSubcategory } from '../domain/data/products'
import { readOrders } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_TEXT, MUTED, TD } from '../ui/tokens'
import { dateCourte } from '../lib/stats'

function Ligne({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2">
      <dt className="w-[150px] shrink-0 text-[13px] text-ardoise">{label}</dt>
      <dd className="min-w-0 text-[13px] text-encre">{children}</dd>
    </div>
  )
}

export default function ProductDetail() {
  const { id = '' } = useParams()
  const product = PRODUCTS.find((p) => p.id === id)
  const orders = useMemo(() => readOrders(), [])

  const lignes = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'annulee')
        .flatMap((o) => o.items.filter((l) => l.productId === id).map((l) => ({ order: o, line: l }))),
    [orders, id],
  )

  if (!product) {
    return (
      <>
        <PageHeader title="Produit introuvable" subtitle={`Aucun produit ne porte l’identifiant « ${id} ».`} />
        <Card>
          <Link to="/produits" className={BTN}>
            Revenir au catalogue
          </Link>
        </Card>
      </>
    )
  }

  const rayon = CATEGORIES.find((c) => c.id === product.category)
  const sousRayon = getSubcategory(product.category, product.subcategory)
  const vendus = lignes.reduce((n, l) => n + l.line.qty, 0)
  const revenu = lignes.reduce((s, l) => s + l.line.unitPrice * l.line.qty, 0)

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader title={product.name} subtitle={`${product.brand} · ${product.id}`} />
      <SourceNotice source="code" fichier="src/data/products.ts" />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Prix" value={formatPrice(product.price)} hint={product.oldPrice ? `Barré : ${formatPrice(product.oldPrice)}` : undefined} />
        <StatTile label="Note" value={product.rating.toFixed(1)} hint={`${product.reviews} avis`} icon={<Star size={18} />} />
        <StatTile label="Unités vendues" value={vendus} hint="Commandes de ce poste, annulations exclues" />
        <StatTile label="Chiffre généré" value={formatPrice(revenu)} />
      </div>

      <div className="mt-6 grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <div className="col-span-2 flex flex-col gap-4 max-xl:col-span-1">
          <Card title="Fiche">
            <dl className="flex flex-col divide-y divide-filet-clair">
              <Ligne label="Rayon">
                {rayon?.label ?? product.category}
                {sousRayon && ` · ${sousRayon.label}`}
              </Ligne>
              <Ligne label="Type">{product.type}</Ligne>
              <Ligne label="Contenance">{product.volume ?? <span className={MUTED}>Non renseignée</span>}</Ligne>
              <Ligne label="Description">{product.description}</Ligne>
              {product.highlights && (
                <Ligne label="Points forts">
                  <div className="flex flex-wrap gap-1.5">
                    {product.highlights.map((h) => (
                      <Chip key={h}>{h}</Chip>
                    ))}
                  </div>
                </Ligne>
              )}
              {product.ingredients && <Ligne label="Composition">{product.ingredients}</Ligne>}
              {product.usage && <Ligne label="Mode d’emploi">{product.usage}</Ligne>}
              <Ligne label="Signes">
                <div className="flex flex-wrap gap-1.5">
                  {product.isNew && <Chip>Nouveau</Chip>}
                  {product.isBestSeller && <Chip>Best-seller</Chip>}
                  {product.engravable && <Chip>Gravure offerte</Chip>}
                  {product.noPromo && <Chip tone="alerte">Exclu des promotions</Chip>}
                  {!product.isNew && !product.isBestSeller && !product.engravable && !product.noPromo && (
                    <span className={MUTED}>Aucun</span>
                  )}
                </div>
              </Ligne>
            </dl>
          </Card>

          {product.variants && (
            <Card flush title="Contenances" subtitle="C’est la contenance qui est mise au panier, pas le produit seul.">
              <Table caption="Contenances du produit" columns={['Libellé', 'Prix', 'Stock']}>
                {product.variants.map((v) => (
                  <Row key={v.id}>
                    <td className={TD}>{v.label}</td>
                    <td className={TD}>{formatPrice(v.price)}</td>
                    <td className={TD}>
                      {v.stock === undefined ? <span className={MUTED}>Non renseigné</span> : v.stock}
                    </td>
                  </Row>
                ))}
              </Table>
            </Card>
          )}

          <Card flush title="Commandes contenant ce produit">
            <Table caption="Commandes contenant ce produit" columns={['Commande', 'Date', 'Quantité', 'Prix payé']}>
              {lignes.length === 0 ? (
                <EmptyRow colSpan={4}>Ce produit n’a encore été commandé depuis ce navigateur.</EmptyRow>
              ) : (
                lignes.map(({ order, line }, i) => (
                  <Row key={`${order.number}-${i}`}>
                    <td className={TD}>
                      <Link to={`/commandes/${order.number}`} className="font-medium underline-offset-4 hover:underline">
                        {order.number}
                      </Link>
                    </td>
                    <td className={TD}>{dateCourte(order.placedAt)}</td>
                    <td className={TD}>{line.qty}</td>
                    <td className={TD}>{formatPrice(line.unitPrice)}</td>
                  </Row>
                ))
              )}
            </Table>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Visuel">
            <div
              className="aspect-square w-full rounded"
              style={{ background: `linear-gradient(135deg, ${product.tint[0]}, ${product.tint[1]})` }}
              aria-hidden="true"
            />
            <p className={`${MUTED} mt-3`}>
              {product.images?.length
                ? `${product.images.length} photo${product.images.length === 1 ? '' : 's'} déclarée${product.images.length === 1 ? '' : 's'}.`
                : 'Aucune photo : la boutique affiche un dégradé composé des deux teintes du produit.'}
            </p>
          </Card>

          {product.shades && (
            <Card title={`Teintes (${product.shades.length})`}>
              <ul className="flex flex-wrap gap-2">
                {product.shades.map((t) => (
                  <li key={t} className="flex items-center gap-2 rounded bg-fond px-2 py-1 text-[12px]">
                    <span className="h-4 w-4 rounded-full" style={{ background: t }} aria-hidden="true" />
                    {t}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title="Lien client">
            <a
              href={`http://localhost:5173/produit/${product.id}`}
              className="text-[13px] underline underline-offset-4"
            >
              Voir la fiche sur la boutique
            </a>
          </Card>
        </div>
      </div>
    </>
  )
}
