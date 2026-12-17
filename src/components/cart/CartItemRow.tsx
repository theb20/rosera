import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Heart } from 'lucide-react'
import type { ResolvedLine } from '../../context/CartContext'
import { useCart } from '../../context/CartContext'
import { CART } from '../../data/cartConfig'
import { formatPrice } from '../../config'
import { toggleFavorite, useFavorites } from '../../lib/favorites'
import { productPath } from '../../routes'
import ProductThumb from './ProductThumb'
import { BOX, FIELD, FOCUS, LINK, MUTED } from './tokens'

/** Seuil d’alerte : en dessous, le stock restant est annoncé. */
const LOW_STOCK = 5

/**
 * Une ligne d’article.
 *
 * Vignette à gauche, identité au centre, prix à droite : l’œil descend une
 * colonne de prix alignés, ce qu’une grille d’images ne permet pas. Tout ce
 * qui se décide article par article — contenance, quantité, gravure, mise en
 * favoris — tient sous cette ligne.
 */
export default function CartItemRow({ line, onRemoved }: { line: ResolvedLine; onRemoved: () => void }) {
  const { setQty, setVariant, setEngraving, remove } = useCart()
  const favorites = useFavorites()
  const [engravingOpen, setEngravingOpen] = useState(Boolean(line.engraving))

  // Le plafond vient du panier, qui l’a déjà appliqué à la quantité : deux
  // calculs du même maximum finiraient par diverger.
  const max = line.maxQty
  const discount = line.oldUnitPrice ? Math.round((1 - line.unitPrice / line.oldUnitPrice) * 100) : 0
  const favorite = favorites.includes(line.product.id)
  const volume = line.variant?.label ?? line.product.volume
  const perHundred = pricePerHundredMl(line.unitPrice, volume)

  return (
    <li className={`relative border-b border-[#e6e6e6] py-7 last:border-b-0 ${line.outOfStock ? 'opacity-60' : ''}`}>
      <div className="flex gap-5">
        <Link to={productPath(line.product.id)} className={`w-[110px] shrink-0 ${FOCUS}`} aria-hidden="true" tabIndex={-1}>
          <ProductThumb product={line.product} />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[13px] font-bold uppercase tracking-grotesk text-black">{line.product.brand}</p>
              <Link
                to={productPath(line.product.id)}
                className={`mt-1 block text-[15px] leading-snug text-texte-gris transition-opacity duration-150 hover:text-black ${FOCUS}`}
              >
                {line.product.name}
              </Link>
              {volume && <p className="mt-1 text-[13px] text-texte-gris">{volume}</p>}

              {line.shade && (
                <p className="mt-2 flex items-center gap-2 text-[13px] text-texte-gris">
                  Teinte
                  <span className="inline-block h-3 w-3 rounded-full border border-black/15" style={{ background: line.shade }} />
                </p>
              )}

              {line.product.noPromo && (
                <p className="mt-3 inline-block rounded-[3px] bg-carte-gris px-2.5 py-1 text-[12px] text-texte-gris">
                  Produit non éligible aux promotions
                </p>
              )}

              <StockStatus stock={line.stock} />

              {/* La quantité a été ramenée au stock : le dire, sinon le
                  total change tout seul et la cliente croit à une erreur. */}
              {line.qtyCapped && (
                <p role="status" className="mt-2 text-[13px] text-black">
                  Quantité ramenée à {line.qty}, c’est tout ce qu’il reste.
                </p>
              )}
            </div>

            {/* Cœur : la ligne passe aux favoris sans quitter le panier. */}
            <button
              type="button"
              onClick={() => toggleFavorite(line.product.id)}
              aria-pressed={favorite}
              aria-label={favorite ? `Retirer ${line.product.name} des favoris` : `Ajouter ${line.product.name} aux favoris`}
              className={`grid h-11 w-11 shrink-0 place-items-center text-black transition-opacity duration-150 hover:opacity-60 ${FOCUS}`}
            >
              <Heart size={18} strokeWidth={1.5} fill={favorite ? 'currentColor' : 'none'} />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div className="flex flex-wrap items-center gap-5">
              {/* Quantité : un champ bordé, son chevron en accent. */}
              <div className="relative">
                <label htmlFor={`qte-${line.key}`} className="sr-only">
                  Quantité de {line.product.name}
                </label>
                <select
                  id={`qte-${line.key}`}
                  value={line.qty}
                  disabled={line.outOfStock}
                  onChange={(event) => setQty(line.key, Number(event.target.value))}
                  className={`h-11 w-[72px] cursor-pointer appearance-none rounded-[4px] border border-[#d6d6d6] bg-white pl-3.5 pr-7 text-[14px] text-black outline-none focus:border-black disabled:opacity-40 ${FOCUS}`}
                >
                  {Array.from({ length: Math.max(1, max) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={15}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-accent"
                />
              </div>

              <button
                type="button"
                onClick={() => { remove(line.key); onRemoved() }}
                className={`min-h-[44px] ${LINK} ${FOCUS}`}
                aria-label={`Supprimer ${line.product.name} du panier`}
              >
                Supprimer
              </button>
            </div>

            <div className="text-right">
              <p className="text-[17px] font-bold text-black">{formatPrice(line.lineTotal)}</p>
              {line.oldUnitPrice && line.oldUnitPrice > line.unitPrice && (
                <p className="mt-0.5 text-[13px] text-texte-gris">
                  <span className="line-through">{formatPrice(line.oldUnitPrice * line.qty)}</span>
                  <span className="ml-2">−{discount} %</span>
                </p>
              )}
              {perHundred && <p className="mt-0.5 text-[12px] text-texte-gris">{perHundred}</p>}
              {line.qty > 1 && <p className="mt-0.5 text-[12px] text-texte-gris">{formatPrice(line.unitPrice)} l’unité</p>}
            </div>
          </div>

          {/* Contenance, quand le produit en propose plusieurs. */}
          {line.product.variants && line.product.variants.length > 1 && (
            <div className="mt-4">
              <label htmlFor={`taille-${line.key}`} className={`mb-1.5 block ${MUTED}`}>
                Contenance
              </label>
              <select
                id={`taille-${line.key}`}
                value={line.variantId ?? line.product.variants[0].id}
                onChange={(event) => setVariant(line.key, event.target.value)}
                className={`${FIELD} ${FOCUS} h-11 w-[220px] cursor-pointer bg-white border-[#d6d6d6]`}
              >
                {line.product.variants.map((variant) => (
                  <option key={variant.id} value={variant.id}>
                    {variant.label} — {formatPrice(variant.price)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Gravure, sur les articles éligibles. */}
          {line.product.engravable && !line.outOfStock && (
            <div className="mt-4">
              <label className={`flex min-h-[44px] cursor-pointer items-center gap-3 text-[14px] text-black ${FOCUS}`}>
                <input
                  type="checkbox"
                  checked={engravingOpen}
                  onChange={(event) => {
                    setEngravingOpen(event.target.checked)
                    if (!event.target.checked) setEngraving(line.key, undefined)
                  }}
                  className={BOX}
                />
                Ajouter une gravure <span className="text-texte-gris">— offerte</span>
              </label>

              {engravingOpen && (
                <div className="mt-2 flex flex-wrap items-end gap-4">
                  <div>
                    <label htmlFor={`gravure-${line.key}`} className={`mb-1.5 block ${MUTED}`}>
                      Texte gravé · {(line.engraving ?? '').length}/{CART.engravingMaxLength}
                    </label>
                    <input
                      id={`gravure-${line.key}`}
                      type="text"
                      value={line.engraving ?? ''}
                      maxLength={CART.engravingMaxLength}
                      onChange={(event) => setEngraving(line.key, event.target.value)}
                      placeholder="Prénom, initiales…"
                      className={`${FIELD} ${FOCUS} w-[220px]`}
                    />
                  </div>
                  <p className="min-w-[150px] rounded-[4px] border border-dashed border-[#d6d6d6] px-4 py-2.5 text-center">
                    <span className={`block ${MUTED} text-[11px] uppercase tracking-grotesk`}>Aperçu</span>
                    <span className="zeyada mt-0.5 block text-[24px] leading-tight text-black">
                      {line.engraving?.trim() || 'Votre texte'}
                    </span>
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

/** Stock : rien quand il n’est pas connu, rien non plus quand il est confortable. */
function StockStatus({ stock }: { stock: number | null }) {
  if (stock === null) return null
  if (stock <= 0) return <p className="mt-3 text-[13px] text-black">Rupture de stock</p>
  if (stock <= LOW_STOCK) return <p className="mt-3 text-[13px] text-black">Plus que {stock} en stock</p>
  return null
}

/**
 * Prix ramené à 100 ml, quand la contenance est lisible.
 *
 * C’est la comparaison que fait la cliente entre deux formats ; la calculer
 * pour elle évite qu’un grand flacon paraisse cher parce qu’il l’est en
 * valeur absolue.
 */
function pricePerHundredMl(price: number, volume?: string): string | null {
  if (!volume) return null
  const match = volume.match(/(\d+(?:[.,]\d+)?)\s*(ml|g)/i)
  if (!match) return null
  const quantity = Number(match[1].replace(',', '.'))
  if (!quantity) return null
  return `${formatPrice((price / quantity) * 100)} / 100 ${match[2].toLowerCase()}`
}
