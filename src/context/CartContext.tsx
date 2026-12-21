import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { PRODUCTS, catalogVersion, subscribeCatalog, type Product, type ProductVariant } from '../data/products'
import { CART, SHIPPING_METHODS, type CountryCode } from '../data/cartConfig'
import type { Sample } from '../data/samples'
import { track } from '../lib/analytics'
import { apiRequest } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'
import { syncCartSnapshot } from '../lib/cartTracking'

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
 * Le panier complet et ses options restent dans le navigateur. Un instantané
 * minimal des lignes est synchronisé au serveur pour repérer les paniers
 * inactifs; il ne contient ni coordonnées ni prix.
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

export interface CartRules {
  giftWrapEnabled: boolean
  giftWrapPrice: number
  giftMessageEnabled: boolean
  giftMessageMaxLength: number
  samplesMax: number
}

const DEFAULT_CART_RULES: CartRules = {
  giftWrapEnabled: false,
  giftWrapPrice: CART.giftWrapPrice,
  giftMessageEnabled: false,
  giftMessageMaxLength: CART.giftMessageMaxLength,
  samplesMax: 0,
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
  /**
   * Quantité maximale commandable sur cette ligne : le plafond par ligne,
   * ramené au stock connu. On ne laisse pas mettre dix flacons au panier
   * quand il en reste trois — le refus arriverait au moment du paiement,
   * après la saisie de l’adresse.
   */
  maxQty: number
  /** La quantité demandée a été ramenée au stock disponible. */
  qtyCapped: boolean
  /** Article exclu des codes promotionnels. */
  noPromo: boolean
  lineTotal: number
}

interface CartContextValue {
  lines: ResolvedLine[]
  count: number
  subtotal: number
  /** Part du sous-total ouverte aux promotions, articles exclus retirés. */
  eligibleSubtotal: number
  options: CartOptions
  cartRules: CartRules
  samples: Sample[]
  configurationError: string
  hasOutOfStock: boolean
  /** Au moins une ligne a été ramenée au stock disponible. */
  hasCappedQty: boolean
  /** Le panier dépasse le nombre d’articles acceptés en une commande. */
  tooManyItems: boolean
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

/**
 * Quantité maximale commandable pour un article.
 *
 * Le plafond par ligne, ramené au stock quand le catalogue le connaît. Le
 * stock inconnu (`undefined`) n’est pas un stock nul : la boutique ne peut
 * pas l’affirmer, elle s’en tient donc au plafond ordinaire.
 */
function maxQtyFor(productId: string, variantId?: string): number {
  const product = PRODUCTS.find((p) => p.id === productId)
  if (!product) return CART.maxQtyPerLine
  const variant = product.variants?.find((v) => v.id === variantId)
  const stock = typeof variant?.stock === 'number' ? variant.stock : product.stock
  if (typeof stock !== 'number') return CART.maxQtyPerLine
  return Math.min(CART.maxQtyPerLine, Math.max(stock, 0))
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
      samples: Array.isArray(saved.samples) ? saved.samples.filter((s): s is string => typeof s === 'string') : [],
      gift: {
        wrap: saved.gift?.wrap === true,
        message: typeof saved.gift?.message === 'string' ? saved.gift.message.slice(0, CART.giftMessageMaxLength) : '',
        hidePrices: saved.gift?.hidePrices === true,
      },
      promo: null,
      shipping: (raw as { country?: unknown }).country === 'fr'
        ? null
        : typeof saved.shipping === 'string' ? saved.shipping : null,
      country: 'ci',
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
  const [cartRules, setCartRules] = useState<CartRules>(DEFAULT_CART_RULES)
  const [samples, setSamples] = useState<Sample[]>([])
  const [configurationError, setConfigurationError] = useState('')
  /** Dernière ligne retirée, pour l’annulation. */
  const lastRemoved = useRef<{ line: CartLine; index: number } | null>(null)
  const cartWasPopulated = useRef(raw.length > 0)
  /**
   * Le catalogue arrive du serveur après le premier rendu. Sans cette
   * souscription, les lignes du panier resteraient résolues contre un
   * catalogue vide : le panier s’afficherait vide alors qu’il ne l’est pas.
   */
  const version = useSyncExternalStore(subscribeCatalog, catalogVersion, catalogVersion)
  const samplesQuery = useQuery({
    queryKey: queryKeys.adminConfig('samples'),
    queryFn: () => apiRequest<{ value: unknown }>('/v1/catalog/admin-config/samples'),
    staleTime: 5 * 60_000,
  })
  const storeSettingsQuery = useQuery({
    queryKey: queryKeys.adminConfig('store-settings'),
    queryFn: () => apiRequest<{ value: unknown }>('/v1/catalog/admin-config/store-settings'),
    staleTime: 5 * 60_000,
  })

  useEffect(() => {
    const reportError = (key: string, cause: unknown) => {
      const detail = cause instanceof Error ? cause.message : 'configuration indisponible'
      const message = `${key} : ${detail}`
      setConfigurationError((current) => {
        const errors = current ? current.split(' · ') : []
        return errors.includes(message) ? current : [...errors, message].join(' · ')
      })
      console.error(`Impossible de charger la configuration ${key}.`, cause)
    }

    const clearSamples = () => {
      setSamples([])
      setOptions((current) => ({ ...current, samples: [] }))
    }

    if (!samplesQuery.isPending) {
      if (samplesQuery.isError) {
        clearSamples()
        reportError('échantillons', samplesQuery.error)
      } else {
        const value = samplesQuery.data?.value
        if (value === null || value === undefined) {
          clearSamples()
        } else if (!Array.isArray(value) || !value.every(isSample)) {
          clearSamples()
          reportError('échantillons', new Error('La liste des échantillons est invalide.'))
        } else {
          setSamples(value)
          const ids = new Set(value.map((sample) => sample.id))
          setOptions((current) => ({ ...current, samples: current.samples.filter((id) => ids.has(id)) }))
        }
      }
    }

    if (!storeSettingsQuery.isPending) {
      const resetGiftOptions = () => {
        setOptions((current) => ({
          ...current,
          samples: [],
          gift: { wrap: false, message: '', hidePrices: false },
        }))
      }
      if (storeSettingsQuery.isError) {
        resetGiftOptions()
        reportError('réglages du panier', storeSettingsQuery.error)
      } else {
        const value = storeSettingsQuery.data?.value
        if (value === null || typeof value !== 'object' || !('cart' in value)) {
          resetGiftOptions()
        } else {
          try {
            const stored = value.cart
            if (!stored || typeof stored !== 'object') {
              throw new Error('Les règles du panier sont invalides.')
            }
            const cart = stored as Record<string, unknown>
            const next: CartRules = {
              giftWrapEnabled: cart.giftWrapEnabled === true,
              giftWrapPrice: validRule(cart.giftWrapPrice, DEFAULT_CART_RULES.giftWrapPrice),
              giftMessageEnabled: cart.giftMessageEnabled === true,
              giftMessageMaxLength: validRule(cart.giftMessageMaxLength, DEFAULT_CART_RULES.giftMessageMaxLength),
              samplesMax: validRule(cart.samplesMax, DEFAULT_CART_RULES.samplesMax),
            }
            setCartRules(next)
            setOptions((current) => ({
              ...current,
              samples: current.samples.slice(0, next.samplesMax),
              gift: {
                ...current.gift,
                wrap: next.giftWrapEnabled && current.gift.wrap,
                message: next.giftMessageEnabled ? current.gift.message.slice(0, next.giftMessageMaxLength) : '',
              },
            }))
          } catch (cause: unknown) {
            resetGiftOptions()
            reportError('réglages du panier', cause)
          }
        }
      }
    }
  }, [
    samplesQuery.data,
    samplesQuery.error,
    samplesQuery.isError,
    samplesQuery.isPending,
    storeSettingsQuery.data,
    storeSettingsQuery.error,
    storeSettingsQuery.isError,
    storeSettingsQuery.isPending,
  ])

  useEffect(() => {
    try {
      localStorage.setItem(LINES_KEY, JSON.stringify(raw))
    } catch {
      /* stockage indisponible : panier en mémoire seulement */
    }
  }, [raw])

  useEffect(() => {
    if (raw.length > 0) cartWasPopulated.current = true
    if (raw.length === 0 && !cartWasPopulated.current) return
    const timer = window.setTimeout(() => {
      void syncCartSnapshot(raw.map(({ productId, variantId, shade, qty }) => ({
        productId,
        variantId,
        shade,
        qty,
      }))).catch((error: unknown) => {
        console.error('Impossible de synchroniser le panier avec le serveur.', error)
      })
    }, 500)
    return () => window.clearTimeout(timer)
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
    void version // dépendance explicite : le catalogue a pu être remplacé.
    const lines: ResolvedLine[] = raw
      .map((line): ResolvedLine | null => {
        const product = PRODUCTS.find((p) => p.id === line.productId)
        if (!product) return null
        const variant = product.variants?.find((v) => v.id === line.variantId) ?? null
        const unitPrice = variant?.price ?? product.price
        const stock = typeof variant?.stock === 'number'
          ? variant.stock
          : typeof product.stock === 'number'
            ? product.stock
            : null
        const outOfStock = stock !== null && stock <= 0
        const maxQty = stock === null ? CART.maxQtyPerLine : Math.min(CART.maxQtyPerLine, Math.max(stock, 0))
        // La quantité affichée ne dépasse jamais le stock : une ligne
        // enregistrée avant un réassort à la baisse se corrige d’elle-même,
        // et le prix de la ligne suit la quantité réellement commandable.
        const qty = Math.min(line.qty, Math.max(maxQty, outOfStock ? line.qty : 1))
        return {
          ...line,
          qty,
          key: lineKey(line),
          product,
          variant,
          unitPrice,
          oldUnitPrice: variant ? variant.oldPrice : product.oldPrice,
          priceChanged: typeof line.priceAtAdd === 'number' && line.priceAtAdd !== unitPrice,
          stock,
          outOfStock,
          maxQty,
          qtyCapped: qty < line.qty,
          noPromo: product.noPromo === true,
          lineTotal: unitPrice * qty,
        }
      })
      .filter((l): l is ResolvedLine => l !== null)

    const count = lines.reduce((n, l) => n + l.qty, 0)

    return {
      lines,
      count,
      subtotal: lines.reduce((s, l) => s + l.lineTotal, 0),
      eligibleSubtotal: lines.reduce((s, l) => s + (l.noPromo ? 0 : l.lineTotal), 0),
      options,
      cartRules,
      samples,
      configurationError,
      hasOutOfStock: lines.some((l) => l.outOfStock),
      hasCappedQty: lines.some((l) => l.qtyCapped),
      tooManyItems: count > CART.maxItemsPerOrder,

      add: (productId, shade, extra) => {
        const qty = Math.max(1, extra?.qty ?? 1)
        const key = lineKey({ productId, shade, variantId: extra?.variantId })
        const plafond = maxQtyFor(productId, extra?.variantId)
        setRaw((prev) =>
          prev.some((l) => lineKey(l) === key)
            ? prev.map((l) => (lineKey(l) === key ? { ...l, qty: Math.min(plafond, l.qty + qty) } : l))
            : [
                ...prev,
                {
                  productId,
                  shade,
                  variantId: extra?.variantId,
                  qty: Math.min(plafond, qty),
                  priceAtAdd: priceOf(productId, extra?.variantId),
                },
              ],
        )
        track('add_to_cart', { productId, shade, variantId: extra?.variantId, qty })
      },

      setQty: (key, qty) => {
        update(key, (line) =>
          qty <= 0 ? null : { ...line, qty: Math.min(maxQtyFor(line.productId, line.variantId), qty) },
        )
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
            const plafond = maxQtyFor(current.productId, variantId)
            return prev
              .filter((l) => lineKey(l) !== key)
              .map((l) => (lineKey(l) === nextKey ? { ...l, qty: Math.min(plafond, l.qty + current.qty) } : l))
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
          if (prev.samples.length >= cartRules.samplesMax) return prev
          track('select_sample', { id })
          return { ...prev, samples: [...prev.samples, id] }
        })
      },

      setGift: (gift) => {
        setOptions((prev) => ({
          ...prev,
          gift: {
            ...prev.gift,
            ...gift,
            message: (gift.message ?? prev.gift.message).slice(0, cartRules.giftMessageMaxLength),
            wrap: cartRules.giftWrapEnabled && (gift.wrap ?? prev.gift.wrap),
          },
        }))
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

    }
  }, [raw, options, update, version, cartRules, samples, configurationError])

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

function validRule(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback
}

function isSample(value: unknown): value is Sample {
  if (!value || typeof value !== 'object') return false
  const sample = value as Record<string, unknown>
  return typeof sample.id === 'string' && typeof sample.brand === 'string' &&
    typeof sample.name === 'string' && typeof sample.note === 'string' &&
    (sample.image === undefined || typeof sample.image === 'string')
}

export function useCart() {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart doit être utilisé dans <CartProvider>')
  return ctx
}
