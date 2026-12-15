import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PRODUCTS, type Product, type ProductVariant } from '../data/products'
import { CART, SHIPPING_METHODS, type CountryCode } from '../data/cartConfig'
import { track } from '../lib/analytics'

/**
 * Panier de la boutique.
 *
 * Deux états distincts, gardés séparément : les articles, et les options de
 * la commande (échantillons, cadeau, code promo, mode de livraison). Un seul
 * objet mêlerait deux cycles de vie — on vide un panier sans vouloir oublier
 * le pays d’expédition.
 *
 * Aucun calcul monétaire ici : ils vivent dans `lib/cartService`, en
 * fonctions pures et testées. Ce contexte ne fait que tenir l’état, le
 * persister et le réconcilier avec le catalogue.
 *
 * ⚠️ Le panier d’un visiteur vit dans le navigateur. La structure est prête
 * pour un compte : à la connexion, il suffira de fusionner `lines` reçues du
 * serveur avec celles d’ici (voir `mergeLines`).
 */

export interface CartLine {
  productId: string
  qty: number
  shade?: string
  /** Contenance choisie, quand le produit en propose plusieurs. */
  variantId?: string
  /** Gravure offerte, sur les parfums éligibles. */
  engraving?: string
  /**
   * Prix unitaire au moment de la mise au panier. Il ne sert qu’à signaler un
   * tarif qui a bougé depuis — sans lui, le panier ne pourrait pas le savoir,
   * et la cliente le découvrirait au paiement.
   */
  priceAtAdd?: number
}

export interface GiftOptions {
  wrap: boolean
  message: string
  hidePrices: boolean
}

export interface CartOptions {
  samples: string[]
  gift: GiftOptions
  promo: string | null
  shipping: string | null
  country: CountryCode
}

/** Une ligne résolue : l’article du catalogue et son prix effectif. */
export interface ResolvedLine extends CartLine {
  key: string
  product: Product
  variant: ProductVariant | null
  /** Prix unitaire après choix de la contenance. */
  unitPrice: number
  oldUnitPrice?: number
  /** Vrai si le prix a changé depuis la mise au panier. */
  priceChanged: boolean
  /** Stock restant, `null` quand le catalogue ne le renseigne pas. */
  stock: number | null
  outOfStock: boolean
  lineTotal: number
}

interface CartContextValue {
  lines: ResolvedLine[]
  count: number
  subtotal: number
  options: CartOptions
  hasOutOfStock: boolean
  add: (productId: string, shade?: string, extra?: { variantId?: string; qty?: number }) => void
  setQty: (key: string, qty: number) => void
  setVariant: (key: string, variantId: string) => void
  setEngraving: (key: string, engraving: string | undefined) => void
  remove: (key: string) => void
  /** Remet en place la dernière ligne retirée. Sert au « Annuler » du bandeau. */
  undoRemove: () => void
  clear: () => void
  toggleSample: (id: string) => void
  setGift: (gift: Partial<GiftOptions>) => void
  setPromo: (code: string | null) => void
  setShipping: (methodId: string | null) => void
  setCountry: (country: CountryCode) => void
}

const CartContext = createContext<CartContextValue | null>(null)
const LINES_KEY = 'rosera-cart'
const OPTIONS_KEY = 'rosera-cart-options'

const EMPTY_OPTIONS: CartOptions = {
  samples: [],
  gift: { wrap: false, message: '', hidePrices: false },
  promo: null,
  shipping: null,
  country: 'ci',
}

/** Prix affiché au moment de l’ajout, contenance comprise. */
function priceOf(productId: string, variantId?: string): number | undefined {
  const product = PRODUCTS.find((p) => p.id === productId)
  if (!product) return undefined
  return product.variants?.find((v) => v.id === variantId)?.price ?? product.price
}

/** Identité d’une ligne : un même produit en deux contenances fait deux lignes. */
export function lineKey(line: Pick<CartLine, 'productId' | 'shade' | 'variantId'>): string {
  return [line.productId, line.shade ?? '', line.variantId ?? ''].join('|')
}

function loadLines(): CartLine[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LINES_KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((l): l is CartLine => Boolean(l) && typeof l === 'object' && typeof (l as CartLine).productId === 'string')
      .map((l) => ({ ...l, qty: Math.max(1, Math.min(CART.maxQtyPerLine, Number(l.qty) || 1)) }))
  } catch {
    return []
  }
}

function loadOptions(): CartOptions {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}')
    if (!raw || typeof raw !== 'object') return EMPTY_OPTIONS
    const saved = raw as Partial<CartOptions>
    return {
      samples: Array.isArray(saved.samples) ? saved.samples.filter((s): s is string => typeof s === 'string').slice(0, CART.samplesMax) : [],
      gift: {
        wrap: saved.gift?.wrap === true,
        message: typeof saved.gift?.message === 'string' ? saved.gift.message.slice(0, CART.giftMessageMaxLength) : '',
        hidePrices: saved.gift?.hidePrices === true,
      },
      promo: typeof saved.promo === 'string' ? saved.promo : null,
      shipping: typeof saved.shipping === 'string' ? saved.shipping : null,
      country: saved.country === 'fr' ? 'fr' : 'ci',
    }
  } catch {
    return EMPTY_OPTIONS
  }
}

/**
 * Fusionne deux paniers : celui du compte et celui de la visite en cours.
 *
 * Exporté sans être encore appelé : c’est le point d’entrée prévu pour la
 * connexion, quand un service de comptes existera. La quantité la plus haute
 * l’emporte — on ne retire jamais silencieusement un article que la cliente
 * a mis dans son panier.
 */
export function mergeLines(serverLines: CartLine[], localLines: CartLine[]): CartLine[] {
  const merged = new Map<string, CartLine>()
  for (const line of [...serverLines, ...localLines]) {
    const key = lineKey(line)
    const existing = merged.get(key)
    merged.set(key, existing ? { ...existing, qty: Math.max(existing.qty, line.qty) } : { ...line })
  }
  return [...merged.values()]
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [raw, setRaw] = useState<CartLine[]>(loadLines)
  const [options, setOptions] = useState<CartOptions>(loadOptions)
  /** Dernière ligne retirée, pour l’annulation. */
  const lastRemoved = useRef<{ line: CartLine; index: number } | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(LINES_KEY, JSON.stringify(raw))
    } catch {
      /* stockage indisponible : panier en mémoire seulement */
    }
  }, [raw])

  useEffect(() => {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(options))
    } catch {
      /* idem */
    }
  }, [options])

  /**
   * Un mode de livraison est toujours choisi.
   *
   * Sans lui, le total annoncé ignore le transport : moins cher que la
   * réalité, et la différence se découvre au paiement. La règle vit ici et
   * non dans la page panier, pour valoir aussi quand on ouvre une étape du
   * tunnel directement — un rechargement, un lien repris dans l’historique.
   */
  useEffect(() => {
    if (options.shipping !== null) return
    const first = SHIPPING_METHODS[options.country][0]
    if (first) setOptions((prev) => (prev.shipping === null ? { ...prev, shipping: first.id } : prev))
  }, [options.shipping, options.country])

  const update = useCallback((key: string, change: (line: CartLine) => CartLine | null) => {
    setRaw((prev) =>
      prev.flatMap((line) => {
        if (lineKey(line) !== key) return [line]
        const next = change(line)
        return next ? [next] : []
      }),
    )
  }, [])

  const value = useMemo<CartContextValue>(() => {
    const lines: ResolvedLine[] = raw
      .map((line): ResolvedLine | null => {
        const product = PRODUCTS.find((p) => p.id === line.productId)
        if (!product) return null
        const variant = product.variants?.find((v) => v.id === line.variantId) ?? null
        const unitPrice = variant?.price ?? product.price
        const stock = typeof product.stock === 'number' ? product.stock : null
        const outOfStock = stock !== null && stock <= 0
        return {
          ...line,
          key: lineKey(line),
          product,
          variant,
          unitPrice,
          oldUnitPrice: variant ? variant.oldPrice : product.oldPrice,
          priceChanged: typeof line.priceAtAdd === 'number' && line.priceAtAdd !== unitPrice,
          stock,
          outOfStock,
          lineTotal: unitPrice * line.qty,
        }
      })
      .filter((l): l is ResolvedLine => l !== null)

    return {
      lines,
      count: lines.reduce((n, l) => n + l.qty, 0),
      subtotal: lines.reduce((s, l) => s + l.lineTotal, 0),
      options,
      hasOutOfStock: lines.some((l) => l.outOfStock),

      add: (productId, shade, extra) => {
        const qty = Math.max(1, extra?.qty ?? 1)
        const key = lineKey({ productId, shade, variantId: extra?.variantId })
        setRaw((prev) =>
          prev.some((l) => lineKey(l) === key)
            ? prev.map((l) =>
                lineKey(l) === key ? { ...l, qty: Math.min(CART.maxQtyPerLine, l.qty + qty) } : l,
              )
            : [
                ...prev,
                {
                  productId,
                  shade,
                  variantId: extra?.variantId,
                  qty: Math.min(CART.maxQtyPerLine, qty),
                  priceAtAdd: priceOf(productId, extra?.variantId),
                },
              ],
        )
        track('add_to_cart', { productId, shade, variantId: extra?.variantId, qty })
      },

      setQty: (key, qty) => {
        update(key, (line) => (qty <= 0 ? null : { ...line, qty: Math.min(CART.maxQtyPerLine, qty) }))
        track('update_quantity', { key, qty })
      },

      setVariant: (key, variantId) => {
        // Changer de contenance change l’identité de la ligne : si la nouvelle
        // existe déjà, les deux se rejoignent au lieu de se dédoubler.
        setRaw((prev) => {
          const current = prev.find((l) => lineKey(l) === key)
          if (!current) return prev
          const nextKey = lineKey({ ...current, variantId })
          const twin = prev.find((l) => lineKey(l) === nextKey)
          if (twin && nextKey !== key) {
            return prev
              .filter((l) => lineKey(l) !== key)
              .map((l) => (lineKey(l) === nextKey ? { ...l, qty: Math.min(CART.maxQtyPerLine, l.qty + current.qty) } : l))
          }
          return prev.map((l) => (lineKey(l) === key ? { ...l, variantId } : l))
        })
      },

      setEngraving: (key, engraving) => {
        update(key, (line) => ({ ...line, engraving: engraving?.slice(0, CART.engravingMaxLength) || undefined }))
      },

      remove: (key) => {
        setRaw((prev) => {
          const index = prev.findIndex((l) => lineKey(l) === key)
          if (index === -1) return prev
          lastRemoved.current = { line: prev[index], index }
          track('remove_from_cart', { key })
          return prev.filter((_, i) => i !== index)
        })
      },

      undoRemove: () => {
        const saved = lastRemoved.current
        if (!saved) return
        lastRemoved.current = null
        setRaw((prev) => {
          if (prev.some((l) => lineKey(l) === lineKey(saved.line))) return prev
          const next = [...prev]
          next.splice(Math.min(saved.index, next.length), 0, saved.line)
          return next
        })
        track('undo_remove_from_cart', { productId: saved.line.productId })
      },

      clear: () => setRaw([]),

      toggleSample: (id) => {
        setOptions((prev) => {
          const chosen = prev.samples.includes(id)
          if (chosen) return { ...prev, samples: prev.samples.filter((s) => s !== id) }
          if (prev.samples.length >= CART.samplesMax) return prev
          track('select_sample', { id })
          return { ...prev, samples: [...prev.samples, id] }
        })
      },

      setGift: (gift) => {
        setOptions((prev) => ({ ...prev, gift: { ...prev.gift, ...gift } }))
        track('add_gift_options', gift)
      },

      setPromo: (code) => {
        setOptions((prev) => ({ ...prev, promo: code }))
        track(code ? 'apply_coupon' : 'remove_coupon', { code })
      },

      setShipping: (methodId) => {
        setOptions((prev) => ({ ...prev, shipping: methodId }))
        track('select_shipping', { methodId })
      },

      setCountry: (country) => setOptions((prev) => ({ ...prev, country, shipping: null })),
    }
  }, [raw, options, update])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart doit être utilisé dans <CartProvider>')
  return ctx
}
