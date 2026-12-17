import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { CATEGORIES, catalogVersion, getCatalogProducts, subscribeCatalog } from '../data/products'
import type { Product } from '../data/products'
import { formatPrice } from '../config'
import { ROUTES, productPath } from '../routes'
import { slugify } from '../lib/slug'

const MAX_PRODUCTS = 6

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
        className="h-11 w-11 shrink-0 bg-[#f4f2f0] object-cover object-center"
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className="h-11 w-11 shrink-0 bg-[#f4f2f0]"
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
  const navigate = useNavigate()
  const location = useLocation()
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const catalogRevision = useSyncExternalStore(subscribeCatalog, catalogVersion, catalogVersion)

  const term = normalize(query.trim())
  const products = useMemo(() => getCatalogProducts(), [catalogRevision])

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
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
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
      inputRef.current?.blur()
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
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          goToSearch()
        }}
        className={`flex h-8 items-center transition-all ${
          open ? 'gap-2 border-b border-[#777]' : ''
        }`}
      >
        <button
          type="button"
          aria-label={open ? 'Fermer la recherche' : 'Rechercher'}
          onClick={() => {
            const next = !open
            setOpen(next)
            // Le focus suit l’ouverture : sans lui, il faudrait un second clic
            // pour taper, et au clavier le champ serait inatteignable.
            if (next) window.setTimeout(() => inputRef.current?.focus(), 0)
          }}
          className="grid h-8 w-7 place-items-center"
        >
          <Search size={19} strokeWidth={1.6} />
        </button>

        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(-1)
            if (!open) setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          type="search"
          placeholder="Rechercher un produit, une marque…"
          aria-label="Rechercher un produit ou une marque"
          role="combobox"
          aria-expanded={hasPanel}
          aria-controls="recherche-suggestions"
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `suggestion-${active}` : undefined}
          className={`bg-transparent text-sm outline-none transition-all ${
            open ? 'w-44 opacity-100 max-lg:w-32' : 'sr-only w-0 opacity-0'
          }`}
        />

        {open && query && (
          <button
            type="button"
            aria-label="Effacer la recherche"
            onClick={() => {
              setQuery('')
              setActive(-1)
              inputRef.current?.focus()
            }}
            className="grid h-8 w-6 shrink-0 place-items-center text-[#9a9aa2] hover:text-[#1b1b1f]"
          >
            <X size={14} />
          </button>
        )}
      </form>

      {hasPanel && (
        <div
          id="recherche-suggestions"
          className="absolute right-0 top-full z-50 mt-3 w-[380px] border border-[#e6e4e2] bg-white shadow-[0_18px_50px_rgba(0,0,0,.12)] max-md:fixed max-md:inset-x-3 max-md:w-auto"
        >
          {suggestions.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-[#8a8a92]">
              Aucun produit pour « {query.trim()} ».
            </p>
          ) : (
            <>
              <ul role="listbox" aria-label="Suggestions">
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
                      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                        index === active ? 'bg-[#f6f4f2]' : ''
                      }`}
                    >
                      <SuggestionImage product={product} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[10px] lowercasews text-[#9a9aa2]">
                          {product.brand}
                        </span>
                        <span className="block text-[13px] text-[#2a2a30]">
                          {product.name}
                        </span>
                      </span>
                      <span className="text-xs text-[#63646c]">
                        {formatPrice(product.price)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              {categoryHits.length > 0 && (
                <div className="flex flex-wrap gap-2 border-t border-[#f0eeec] px-4 py-3">
                  {categoryHits.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => {
                        navigate(`${ROUTES.catalog}?cat=${category.id}`)
                        setOpen(false)
                      }}
                      className="border border-[#e6e4e2] px-3 py-1 text-[11px] text-[#63646c] hover:border-[#1b1b1f] hover:text-[#1b1b1f]"
                    >
                      {category.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={goToSearch}
                className="block w-full px-4 py-3 text-center text-[11px] text-[#1b1b1f] hover:bg-[#f6f4f2]"
              >
                Voir les {total} résultats
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
