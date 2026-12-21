import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { useLenis } from '../motion'
import { CATEGORIES, catalogVersion, getCatalogProducts, subscribeCatalog } from '../data/products'
import type { Product } from '../data/products'
import { formatPrice } from '../config'
import { ROUTES, productPath } from '../routes'
import { slugify } from '../lib/slug'
import { fetchAllProducts } from '../lib/api'
import { queryKeys } from '../lib/queryKeys'

const MAX_PRODUCTS = 8

function SuggestionImage({ product }: { product: Product }) {
  const images = useMemo(
    () => product.images?.filter((image) => image && !image.includes('/flyers/')) ?? [],
    [product.images],
  )
  const [imageIndex, setImageIndex] = useState(0)

  useEffect(() => setImageIndex(0), [images])

  const image = images[imageIndex]
  if (image) {
    return (
      <img
        src={image}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        onError={() => setImageIndex((index) => index + 1)}
        className="h-11 w-11 shrink-0 bg-[#f7f5f3] object-cover object-center"
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className="h-11 w-11 shrink-0 bg-[#f7f5f3]"
      style={{ backgroundImage: `linear-gradient(135deg, ${product.tint[0]}, ${product.tint[1]})` }}
    />
  )
}

/**
 * Compare sans tenir compte des accents ni de la casse : « creme » doit
 * trouver « Crème », sinon la recherche punit l’orthographe exacte.
 */
const normalize = (value: string) => slugify(value).replace(/-/g, ' ')

interface Suggestion {
  product: Product
  /** 0 = le mot commence l’intitulé, 1 = il est à l’intérieur. Sert au tri. */
  rank: number
}

export default function SearchBar() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [mounted, setMounted] = useState(false)
  const [shown, setShown] = useState(false)
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const fullCatalogQuery = useQuery({
    queryKey: queryKeys.catalogProducts,
    queryFn: fetchAllProducts,
    enabled: open,
    staleTime: 60_000,
  })
  const lenis = useLenis()
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const catalogRevision = useSyncExternalStore(subscribeCatalog, catalogVersion, catalogVersion)

  const term = normalize(query.trim())
  const products = useMemo(
    () => open ? fullCatalogQuery.data ?? [] : getCatalogProducts(),
    [catalogRevision, fullCatalogQuery.data, open],
  )
  const catalogError = fullCatalogQuery.failureReason ?? fullCatalogQuery.error

  // Le catalogue tient en mémoire : le filtre tourne à chaque frappe sans
  // réseau ni temporisation, et la liste suit la saisie sans décalage.
  const suggestions = useMemo<Suggestion[]>(() => {
    if (term.length < 2) return []
    return products.map((product) => {
      const name = normalize(product.name)
      const brand = normalize(product.brand)
      const haystack = `${name} ${brand} ${normalize(product.category)}`
      if (!haystack.includes(term)) return null
      return { product, rank: name.startsWith(term) || brand.startsWith(term) ? 0 : 1 }
    })
      .filter((entry): entry is Suggestion => entry !== null)
      .sort((a, b) => a.rank - b.rank || b.product.rating - a.product.rating)
      .slice(0, MAX_PRODUCTS)
  }, [products, term])

  const categoryHits = useMemo(
    () =>
      term.length < 2
        ? []
        : CATEGORIES.filter((category) => normalize(category.label).includes(term)).slice(0, 3),
    [term],
  )

  const total = useMemo(
    () =>
      term.length < 2
        ? 0
        : products.filter((product) =>
            `${normalize(product.name)} ${normalize(product.brand)} ${normalize(product.category)}`.includes(term),
          ).length,
    [products, term],
  )

  const hasPanel = open && term.length >= 2

  // Un changement d’URL veut dire qu’on a quitté : le panneau ne doit pas
  // survivre à la page qui l’a ouvert.
  useEffect(() => {
    setOpen(false)
    setActive(-1)
  }, [location.pathname, location.search])

  useEffect(() => {
    if (!open) return
    lenis?.stop()
    return () => lenis?.start()
  }, [open, lenis])

  useEffect(() => {
    if (open) {
      const header = triggerRef.current?.closest('header')
      if (header) setPortalTarget(header)
      setMounted(true)
      const frame = window.requestAnimationFrame(() => setShown(true))
      return () => window.cancelAnimationFrame(frame)
    }

    setShown(false)
    if (!mounted) return
    const timeout = window.setTimeout(() => {
      setMounted(false)
      setPortalTarget(null)
    }, 240)
    return () => window.clearTimeout(timeout)
  }, [open, mounted])

  useEffect(() => {
    if (open && mounted && portalTarget) inputRef.current?.focus()
  }, [open, mounted, portalTarget])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const goToSearch = () => {
    const value = query.trim()
    if (!value) return
    navigate(`${ROUTES.catalog}?q=${encodeURIComponent(value)}`)
    setOpen(false)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setOpen(false)
      setActive(-1)
      triggerRef.current?.focus()
      return
    }
    if (!hasPanel || suggestions.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => (index + 1) % suggestions.length)
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => (index <= 0 ? suggestions.length - 1 : index - 1))
    }
    if (event.key === 'Enter' && active >= 0) {
      event.preventDefault()
      navigate(productPath(suggestions[active].product.id))
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={open ? 'Fermer la recherche' : 'Rechercher'}
        aria-expanded={open}
        aria-controls="recherche-panel"
        onClick={() => setOpen((value) => !value)}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#66002C] transition-colors hover:bg-[#66002C]/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#66002C]"
      >
        {open ? <X size={19} strokeWidth={1.6} /> : <Search size={20} strokeWidth={1.6} />}
      </button>

      {mounted && portalTarget && createPortal(
        <div
          ref={panelRef}
          id="recherche-panel"
          role="region"
          aria-label="Recherche ROSERA"
          aria-hidden={!open}
          inert={!open}
          onKeyDown={onKeyDown}
          className={`absolute inset-x-0 top-full z-[55] max-h-[calc(100dvh-var(--header-h,64px))] overflow-y-auto bg-white sm:border-y sm:border-[#f1e7eb] sm:bg-white sm:bg-none sm:shadow-[0_20px_40px_rgba(17,17,19,.14)] transition-[opacity,transform] duration-200 ease-out ${
            shown ? 'translate-y-0 opacity-100' : '-translate-y-3 pointer-events-none opacity-0'
          }`}
        >
          <div className="mx-auto max-w-[980px] px-4 py-4 sm:px-6 sm:py-5">
            <form
              role="search"
              onSubmit={(event) => {
                event.preventDefault()
                goToSearch()
              }}
              className="w-full"
            >
              <div className="flex h-12 items-center gap-3 rounded-full border border-[#e5d7dc] bg-white/70 px-4 backdrop-blur-sm transition-colors focus-within:border-[#66002C] sm:h-14 sm:bg-[#faf8f8] sm:px-5 sm:backdrop-blur-none">
                <Search size={19} className="shrink-0 text-[#66002C]" strokeWidth={1.7} />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setActive(-1)
                    if (!open) setOpen(true)
                  }}
                  type="search"
                  placeholder="Produit, marque ou parfum…"
                  aria-label="Rechercher un produit ou une marque"
                  role="combobox"
                  aria-expanded={hasPanel && suggestions.length > 0}
                  aria-controls={hasPanel && suggestions.length > 0 ? 'recherche-suggestions' : undefined}
                  aria-autocomplete="list"
                  aria-activedescendant={active >= 0 ? `suggestion-${active}` : undefined}
                  className="min-w-0 flex-1 bg-transparent text-sm text-[#111113] outline-none placeholder:text-[#8b8588] sm:text-base"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Effacer la recherche"
                    onClick={() => {
                      setQuery('')
                      setActive(-1)
                      inputRef.current?.focus()
                    }}
                    className="hidden h-8 w-8 shrink-0 place-items-center rounded-full text-[#6b6b73] transition-colors hover:bg-[#f1e7eb] hover:text-[#111113] sm:grid"
                  >
                    <X size={15} />
                  </button>
                )}
                <button
                  type="submit"
                  aria-label="Lancer la recherche"
                  disabled={!query.trim()}
                  className="hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-[#66002C] text-white transition-colors hover:bg-[#4d0021] disabled:cursor-not-allowed disabled:opacity-40 sm:grid sm:h-10 sm:w-10"
                >
                  <Search size={17} />
                </button>
              </div>
            </form>

            <div className="pt-4">
              {term.length < 2 ? (
                <div className="hidden sm:block">
                  <p className="mb-3 text-[10px] font-semibold  text-[#6b6b73]">
                    Explorer les univers
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {CATEGORIES.slice(0, 6).map((category) => (
                      <button
                        key={category.id}
                        type="button"
                        onClick={() => {
                          navigate(`${ROUTES.catalog}?cat=${category.id}`)
                          setOpen(false)
                        }}
                        className=" px-3.5 py-2 text-xs text-[#4c4146] transition-colors hover:border-[#66002C] hover:text-[#66002C]"
                      >
                        {category.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-h-[min(42dvh,360px)] overflow-y-auto overscroll-contain">
                  <p className="mb-2 text-[10px] font-semibold text-[#6b6b73]">
                    {suggestions.length ? `${total} résultat${total === 1 ? '' : 's'}` : 'Aucun produit trouvé'}
                  </p>
                  {suggestions.length > 0 && (
                    <ul id="recherche-suggestions" role="listbox" aria-label="Suggestions" className="divide-y divide-[#f1e7eb]">
                      {suggestions.map(({ product }, index) => (
                        <li key={product.id}>
                          <button
                            type="button"
                            id={`suggestion-${index}`}
                            role="option"
                            aria-selected={index === active}
                            onMouseEnter={() => setActive(index)}
                            onClick={() => {
                              navigate(productPath(product.id))
                              setOpen(false)
                            }}
                            className={`flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors sm:gap-4 sm:px-3 ${
                              index === active ? 'bg-[#f7f5f3]' : 'hover:bg-[#faf8f8]'
                            }`}
                          >
                            <SuggestionImage product={product} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[10px] uppercase tracking-[.08em] text-[#6b6b73]">
                                {product.brand}
                              </span>
                              <span className="block truncate text-[13px] font-medium text-[#111113] sm:text-sm">
                                {product.name}
                              </span>
                            </span>
                            <span className="shrink-0 text-xs font-medium text-[#2a2a2e]">
                              {formatPrice(product.price)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {suggestions.length === 0 && (
                    <p
                      role={fullCatalogQuery.isPending ? 'status' : catalogError ? 'alert' : undefined}
                      className="g-[#faf8f8] px-4 py-5 text-center text-sm text-[#6b6b73]"
                    >
                      {fullCatalogQuery.isPending
                        ? 'Chargement du catalogue…'
                        : catalogError
                          ? 'La recherche est temporairement indisponible.'
                          : `Aucun produit pour « ${query.trim()} ».`}
                    </p>
                  )}

                  {categoryHits.length > 0 && (
                    <div className=" pt-4 sm:block">
                      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[.16em] text-[#6b6b73]">Univers correspondants</p>
                      <div className="flex flex-wrap gap-2">
                        {categoryHits.map((category) => (
                          <button
                            key={category.id}
                            type="button"
                            onClick={() => {
                              navigate(`${ROUTES.catalog}?cat=${category.id}`)
                              setOpen(false)
                            }}
                            className=" px-3.5 py-2 text-xs text-[#4c4146] transition-colors hover:border-[#66002C] hover:text-[#66002C]"
                          >
                            {category.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={goToSearch}
                    className="mt-4 hidden w-full rounded-full bg-[#66002C] px-4 py-3 text-center text-xs font-semibold uppercase tracking-[.1em] text-white transition-colors hover:bg-[#4d0021] sm:block"
                  >
                    Voir tous les {total} résultats
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>,
        portalTarget,
      )}
    </div>
  )
}
