import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Archive, ArrowLeft, Copy, Link2, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { formatPrice } from '../domain/config'
import {
  CATEGORIES,
  PRODUCTS,
  getSubcategory,
  replaceProducts,
  type Product,
} from '../domain/data/products'
import { readOrders } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED, TD } from '../ui/tokens'
import { dateCourte, encaissees } from '../lib/stats'
import { adminApi } from '../lib/api'
import { lienBoutique } from '../lib/boutique'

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
  const navigate = useNavigate()
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [products, setProducts] = useState(PRODUCTS)
  const [selectedProductId, setSelectedProductId] = useState('')
  const [shadeLabel, setShadeLabel] = useState('')
  const [shadeColor, setShadeColor] = useState('#d9a987')
  const [attaching, setAttaching] = useState(false)
  const [attachError, setAttachError] = useState('')
  const [attachNotice, setAttachNotice] = useState('')
  const product = products.find((p) => p.id === id)
  const orders = useMemo(() => readOrders(), [])

  const lignes = useMemo(
    () =>
      encaissees(orders)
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
  const parentProduct = product.parentProductId
    ? products.find((entry) => entry.id === product.parentProductId)
    : undefined
  const shadeGroupId = product.parentProductId || product.id
  const shadeProducts = products.filter(
    (entry) =>
      entry.parentProductId === shadeGroupId &&
      entry.shadeLabel?.trim() &&
      entry.shadeColor,
  )
  const parentIds = new Set(products.map((entry) => entry.parentProductId).filter(Boolean))
  const unattachedProducts = products.filter(
    (entry) => !entry.parentProductId && entry.id !== product.id && !parentIds.has(entry.id),
  )
  const selectedProduct = unattachedProducts.find((entry) => entry.id === selectedProductId)
  const vendus = lignes.reduce((n, l) => n + l.line.qty, 0)
  const revenu = lignes.reduce((s, l) => s + l.line.unitPrice * l.line.qty, 0)
  const encaissementNonConfigure = orders.some((order) => order.paymentStatus === 'not_configured')
  const archiver = async () => {
    if (!window.confirm(`Archiver « ${product.name} » ? Le produit ne sera plus visible dans la boutique.`)) return
    setArchiving(true)
    setArchiveError('')
    try {
      await adminApi<void>(`/v1/catalog/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' })
      replaceProducts(PRODUCTS.map((entry) => (entry.id === product.id ? { ...entry, active: false } : entry)))
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : 'Le produit n’a pas pu être archivé.')
    } finally {
      setArchiving(false)
    }
  }

  const supprimer = async () => {
    if (!window.confirm(
      `Supprimer définitivement « ${product.name} » ?\n\nSes variantes, coûts d’achat, mouvements de stock et lignes dans les paniers actifs seront supprimés. Les fiches de teinte rattachées doivent aussi être supprimées ou déplacées. Les commandes historiques sont conservées; si une vente existe, la suppression sera refusée.`,
    )) return
    setDeleting(true)
    setDeleteError('')
    try {
      await adminApi<{ deleted: number }>('/v1/catalog/products/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: [product.id] }),
      })
      replaceProducts(PRODUCTS.filter((entry) => entry.id !== product.id))
      navigate('/produits', { replace: true })
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Le produit n’a pas pu être supprimé.')
    } finally {
      setDeleting(false)
    }
  }

  const rattacherFiche = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedProduct || !shadeLabel.trim() || !/^#[0-9a-f]{6}$/i.test(shadeColor)) return

    setAttaching(true)
    setAttachError('')
    setAttachNotice('')
    try {
      const saved = await adminApi<Product>(
        `/v1/catalog/products/${encodeURIComponent(selectedProduct.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            ...selectedProduct,
            parentProductId: product.id,
            shadeLabel: shadeLabel.trim(),
            shadeColor,
          }),
        },
      )
      const updatedProducts = products.map((entry) => (entry.id === saved.id ? saved : entry))
      replaceProducts(updatedProducts)
      setProducts(updatedProducts)
      setSelectedProductId('')
      setShadeLabel('')
      setShadeColor('#d9a987')
      setAttachNotice(`${saved.name} est maintenant rattaché à cette fiche.`)
    } catch (error) {
      setAttachError(error instanceof Error ? error.message : 'La fiche n’a pas pu être rattachée.')
    } finally {
      setAttaching(false)
    }
  }

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader
        title={product.name}
        subtitle={`${product.brand} · ${product.id} · ${product.active === false ? 'Archivé' : 'Publié'}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              to={`/produits/nouveau?duplicateFrom=${encodeURIComponent(product.id)}`}
              className={BTN_GHOST}
            >
              <Copy size={15} aria-hidden="true" />
              Dupliquer
            </Link>
            <Link to={`/produits/${encodeURIComponent(product.id)}/modifier`} className={BTN_GHOST}>
              <Pencil size={15} aria-hidden="true" />
              Modifier
            </Link>
            {product.active !== false && (
              <button type="button" onClick={archiver} disabled={archiving} className={BTN}>
                <Archive size={15} aria-hidden="true" />
                {archiving ? 'Archivage…' : 'Archiver'}
              </button>
            )}
            <button
              type="button"
              onClick={() => void supprimer()}
              disabled={deleting || archiving}
              className={`${BTN_GHOST} border-[#f3b4b1] text-[#c5221f] disabled:opacity-50`}
            >
              <Trash2 size={15} aria-hidden="true" />
              {deleting ? 'Suppression…' : 'Supprimer définitivement'}
            </button>
          </div>
        }
      />
      <SourceNotice source="serveur" fichier="API /v1/catalog/products · SQLite" />
      {archiveError && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Archivage impossible : {archiveError}
        </p>
      )}
      {deleteError && (
        <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Suppression impossible : {deleteError}
        </p>
      )}
      {product.active === false && (
        <p role="status" className="mb-4 rounded border border-filet bg-fond px-4 py-3 text-[13px] text-encre">
          Ce produit est archivé et n’est plus visible dans la boutique. Vous pouvez le réactiver depuis sa modification.
        </p>
      )}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Prix" value={formatPrice(product.price)} hint={product.oldPrice ? `Barré : ${formatPrice(product.oldPrice)}` : undefined} />
        <StatTile label="Note" value={product.rating.toFixed(1)} hint={`${product.reviews} avis`} icon={<Star size={18} />} />
        <StatTile label="Unités vendues" value={vendus} hint="Commandes payées, annulations exclues" />
        <StatTile
          label="Chiffre encaissé"
          value={encaissementNonConfigure ? '—' : formatPrice(revenu)}
          hint={encaissementNonConfigure ? 'Paiement non configuré' : undefined}
        />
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
              {product.parentProductId && (
                <Ligne label="Fiche parente">
                  {parentProduct ? (
                    <Link to={`/produits/${encodeURIComponent(parentProduct.id)}`} className="underline underline-offset-2">
                      {parentProduct.name} · {parentProduct.id}
                    </Link>
                  ) : (
                    product.parentProductId
                  )}
                  {product.shadeLabel && ` · Teinte ${product.shadeLabel}`}
                </Ligne>
              )}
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
                <EmptyRow colSpan={4}>Aucune vente encaissée de ce produit n’est enregistrée.</EmptyRow>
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

          {(shadeProducts.length > 0 || !product.parentProductId) && (
            <Card title={`Fiches de teintes (${shadeProducts.length})`}>
              {shadeProducts.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {shadeProducts.map((shadeProduct) => (
                    <li key={shadeProduct.id} className="flex items-center gap-2 rounded bg-fond px-2 py-1 text-[12px]">
                      <span
                        className="h-4 w-4 rounded-full"
                        style={{ background: shadeProduct.shadeColor }}
                        aria-hidden="true"
                      />
                      <Link to={`/produits/${encodeURIComponent(shadeProduct.id)}`} className="underline underline-offset-2">
                        {shadeProduct.shadeLabel} · {shadeProduct.id}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={MUTED}>Aucune fiche n’est encore rattachée à ce parent.</p>
              )}

              {!product.parentProductId && (
                <form onSubmit={rattacherFiche} className="mt-5 border-t border-filet-clair pt-4">
                  <p className="text-[13px] font-medium text-encre">Rattacher une fiche existante</p>
                  <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(130px,180px)] gap-3 max-sm:grid-cols-1">
                    <label className="text-[12px] text-ardoise">
                      Fiche produit
                      <select
                        value={selectedProductId}
                        onChange={(event) => {
                          const nextId = event.target.value
                          const nextProduct = unattachedProducts.find((entry) => entry.id === nextId)
                          setSelectedProductId(nextId)
                          setShadeLabel(
                            nextProduct?.name.split(/\s+-\s+/).at(-1)?.trim().slice(0, 80) ?? '',
                          )
                          setShadeColor(nextProduct?.shadeColor ?? '#d9a987')
                        }}
                        className={`${INPUT} mt-1`}
                        required
                      >
                        <option value="">Choisir un produit à rattacher</option>
                        {unattachedProducts.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name} · {entry.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[12px] text-ardoise">
                      Couleur de la teinte
                      <input
                        type="color"
                        value={shadeColor}
                        onChange={(event) => setShadeColor(event.target.value)}
                        className="mt-1 h-9 w-full rounded border border-filet bg-white p-1"
                        required
                      />
                    </label>
                  </div>
                  {unattachedProducts.length === 0 && (
                    <p className={`${MUTED} mt-2`}>Aucune fiche libre à rattacher pour le moment.</p>
                  )}
                  {selectedProduct && (
                    <label className="mt-3 block text-[12px] text-ardoise">
                      Nom de la teinte
                      <input
                        value={shadeLabel}
                        onChange={(event) => setShadeLabel(event.target.value)}
                        className={`${INPUT} mt-1`}
                        maxLength={80}
                        required
                      />
                    </label>
                  )}
                  {attachError && <p role="alert" className="mt-3 text-[12px] text-[#c5221f]">{attachError}</p>}
                  {attachNotice && <p role="status" className="mt-3 text-[12px] text-[#137333]">{attachNotice}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={attaching || !selectedProduct || !shadeLabel.trim()}
                      className={BTN}
                    >
                      <Link2 size={14} aria-hidden="true" />
                      {attaching ? 'Rattachement…' : 'Rattacher'}
                    </button>
                    <Link
                      to={`/produits/nouveau?parentProductId=${encodeURIComponent(product.id)}`}
                      className={BTN_GHOST}
                    >
                      <Plus size={14} aria-hidden="true" />
                      Créer une nouvelle teinte
                    </Link>
                  </div>
                </form>
              )}
            </Card>
          )}
          {product.shades && product.shades.length > 0 && (
            <Card title={`Ancien nuancier (${product.shades.length})`}>
              <p className={`${MUTED} mb-2`}>Ces couleurs ne sont pas encore des fiches produit séparées.</p>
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
              href={lienBoutique(`/produit/${product.id}`)}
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
