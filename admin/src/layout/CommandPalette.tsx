import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Command,
  Package,
  Search,
  ShoppingBag,
  UserRound,
  X,
} from 'lucide-react'
import { formatPrice } from '../domain/config'
import type { Order } from '../domain/lib/orders'
import type { Product } from '../domain/data/products'
import { fetchAdminCustomers, fetchAdminProducts, type AdminCustomer } from '../lib/api'
import { fetchOrders } from '../lib/ordersAdmin'
import { matches } from '../lib/search'
import { FOCUS } from '../ui/tokens'
import EmptyState from '../ui/EmptyState'
import { adminCanAccess, useAdminAccess } from '../lib/adminAccess'

type ResultKind = 'action' | 'product' | 'order' | 'customer'

interface PaletteResult {
  id: string
  kind: ResultKind
  label: string
  detail: string
  keywords: string
  to: string
  Icon: typeof Package
}

const QUICK_ACTIONS: PaletteResult[] = [
  {
    id: 'action-create-product',
    kind: 'action',
    label: 'Créer un produit',
    detail: 'Ouvrir le formulaire produit',
    keywords: 'ajouter nouveau catalogue',
    to: '/produits/nouveau',
    Icon: Package,
  },
  {
    id: 'action-pending-orders',
    kind: 'action',
    label: 'Voir les commandes à confirmer',
    detail: 'Filtrer les commandes en attente',
    keywords: 'confirmer commandes en attente',
    to: '/commandes?statut=en-attente',
    Icon: ShoppingBag,
  },
]

const CATEGORY_LABELS: Record<ResultKind, string> = {
  action: 'Actions rapides',
  product: 'Produits',
  order: 'Commandes',
  customer: 'Clients',
}
const CATEGORY_ORDER: ResultKind[] = ['action', 'product', 'order', 'customer']
const MAX_RESULTS = 5

function productResult(product: { id: string; name: string; brand: string; price: number }): PaletteResult {
  return {
    id: `product-${product.id}`,
    kind: 'product',
    label: product.name,
    detail: `${product.brand} · ${formatPrice(product.price)}`,
    keywords: `${product.id} ${product.brand}`,
    to: `/produits/${encodeURIComponent(product.id)}`,
    Icon: Package,
  }
}

function orderResult(order: Order): PaletteResult {
  return {
    id: `order-${order.id}`,
    kind: 'order',
    label: order.number,
    detail: `${order.contact.firstName} ${order.contact.lastName} · ${formatPrice(order.totals.total)}`.trim(),
    keywords: `${order.contact.firstName} ${order.contact.lastName} ${order.contact.email}`,
    to: `/commandes/${encodeURIComponent(order.number)}`,
    Icon: ShoppingBag,
  }
}

function customerResult(customer: AdminCustomer): PaletteResult {
  return {
    id: `customer-${customer.id}`,
    kind: 'customer',
    label: `${customer.firstName} ${customer.lastName}`.trim() || customer.email,
    detail: `${customer.email} · ${customer.orders} commande${customer.orders === 1 ? '' : 's'}`,
    keywords: `${customer.id} ${customer.email} ${customer.phone}`,
    to: `/clients/${encodeURIComponent(customer.id)}`,
    Icon: UserRound,
  }
}

export default function CommandPalette({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const navigate = useNavigate()
  const session = useAdminAccess()
  const peutProduits = adminCanAccess(session, 'produits')
  const peutCommandes = adminCanAccess(session, 'commandes')
  const peutClients = adminCanAccess(session, 'clients')
  const actionsDisponibles = useMemo(
    () => QUICK_ACTIONS.filter((item) =>
      item.id === 'action-create-product' ? peutProduits : peutCommandes,
    ),
    [peutProduits, peutCommandes],
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const productsRequest = useRef<Promise<Product[]> | null>(null)
  const ordersRequest = useRef<Promise<Order[]> | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PaletteResult[]>(actionsDisponibles)
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuery('')
    setResults(actionsDisponibles)
    setSearchError('')
    setActiveIndex(0)
    productsRequest.current = null
    ordersRequest.current = null
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    const handleDialogKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.offsetParent !== null)
      if (!focusable.length) {
        event.preventDefault()
        inputRef.current?.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleDialogKeyDown)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('keydown', handleDialogKeyDown)
      previousFocus?.focus()
    }
  }, [open, onClose, actionsDisponibles])

  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setLoading(false)
      setSearchError('')
      setResults(
        trimmed
          ? actionsDisponibles.filter((item) => matches(`${item.label} ${item.keywords}`, trimmed))
            : actionsDisponibles,
      )
      setActiveIndex(0)
      return
    }

    let active = true
    const loadProducts = () => {
      productsRequest.current ??= fetchAdminProducts().then((response) => response.items)
      return productsRequest.current
    }
    const loadOrders = () => {
      ordersRequest.current ??= fetchOrders()
      return ordersRequest.current
    }
    const timer = window.setTimeout(() => {
      setLoading(true)
      setSearchError('')
      Promise.allSettled([
        peutProduits ? loadProducts() : Promise.resolve([] as Product[]),
        peutCommandes ? loadOrders() : Promise.resolve([] as Order[]),
        peutClients
          ? fetchAdminCustomers({ search: trimmed, limit: 6, offset: 0 })
          : Promise.resolve({ items: [] as AdminCustomer[] }),
      ]).then(([productsResult, ordersResult, customersResult]) => {
        if (!active) return
        const failures: string[] = []
        const products =
          !peutProduits
            ? []
            : productsResult.status === 'fulfilled'
            ? productsResult.value
                .filter((product) => matches(`${product.name} ${product.brand} ${product.id}`, trimmed))
                .slice(0, MAX_RESULTS)
                .map(productResult)
            : (failures.push('produits'), [])
        const orders =
          !peutCommandes
            ? []
            : ordersResult.status === 'fulfilled'
            ? ordersResult.value
                .filter((order) =>
                  matches(
                    `${order.number} ${order.contact.firstName} ${order.contact.lastName} ${order.contact.email}`,
                    trimmed,
                  ),
                )
                .slice(0, MAX_RESULTS)
                .map(orderResult)
            : (failures.push('commandes'), [])
        const customers =
          !peutClients
            ? []
            : customersResult.status === 'fulfilled'
            ? customersResult.value.items.slice(0, MAX_RESULTS).map(customerResult)
            : (failures.push('clients'), [])
        const actions = actionsDisponibles.filter((item) => matches(`${item.label} ${item.keywords}`, trimmed))
        setResults([...actions, ...products, ...orders, ...customers])
        setSearchError(failures.length ? `Recherche indisponible pour : ${failures.join(', ')}.` : '')
        setActiveIndex(0)
        setLoading(false)
      }).catch((cause: unknown) => {
        if (!active) return
        setResults([])
        setSearchError(cause instanceof Error ? cause.message : 'La recherche n’a pas pu aboutir.')
        setLoading(false)
      })
    }, 180)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [open, query, actionsDisponibles, peutProduits, peutCommandes, peutClients])

  const groupedResults = useMemo(
    () =>
      CATEGORY_ORDER.map((kind) => ({
        kind,
        items: results.filter((result) => result.kind === kind),
      })).filter((group) => group.items.length > 0),
    [results],
  )

  const selectResult = (result: PaletteResult) => {
    onClose()
    navigate(result.to)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % Math.max(results.length, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index - 1 + Math.max(results.length, 1)) % Math.max(results.length, 1))
    } else if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault()
      selectResult(results[activeIndex])
    }
  }

  if (!open) return null

  let visibleIndex = -1
  const content = (
    <div
      className="fixed inset-0 z-[110] flex items-start justify-center bg-black/50 px-4 pt-[12vh] backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        className="w-full max-w-[640px] overflow-hidden rounded-2xl border border-filet bg-surface shadow-2xl"
      >
        <h2 id="command-palette-title" className="sr-only">Recherche globale et actions rapides</h2>
        <label className="flex items-center gap-3 border-b border-filet-clair px-5">
          <Search size={19} aria-hidden="true" className="shrink-0 text-ardoise" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Rechercher des produits, commandes ou clients"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={results[activeIndex] ? `palette-option-${results[activeIndex].id}` : undefined}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Produits, commandes, clients ou actions…"
            className="h-[64px] min-w-0 flex-1 bg-transparent text-[15px] text-encre outline-none placeholder:text-ardoise"
          />
          <button
            type="button"
            onClick={onClose}
            className={`${FOCUS} grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ardoise hover:bg-surface-muted hover:text-encre`}
            aria-label="Fermer la recherche"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </label>

        <div id="command-palette-results" role="listbox" aria-label="Résultats de recherche" className="max-h-[min(60vh,520px)] overflow-y-auto p-3">
          {loading && <p role="status" className="px-3 py-3 text-[13px] text-ardoise">Recherche en cours…</p>}
          {!loading && query.trim().length === 1 && (
            <p role="status" className="px-3 py-3 text-[12px] text-ardoise">Saisissez au moins deux caractères pour lancer la recherche.</p>
          )}
          {searchError && <p role="status" className="px-3 pb-2 text-[12px] text-status-warning-text">{searchError}</p>}
          {!loading && results.length === 0 && (
            <div className="py-2">
              <EmptyState
                title="Aucun résultat"
                description="Essayez un autre nom, numéro de commande ou e-mail."
              />
            </div>
          )}
          {groupedResults.map((group) => (
            <section key={group.kind} aria-label={CATEGORY_LABELS[group.kind]} className="mb-2 last:mb-0">
              <h3 className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[.12em] text-ardoise">
                {CATEGORY_LABELS[group.kind]}
              </h3>
              <ul>
                {group.items.map((result) => {
                  visibleIndex += 1
                  const index = visibleIndex
                  const Icon = result.Icon
                  return (
                    <li key={result.id}>
                      <button
                        id={`palette-option-${result.id}`}
                        type="button"
                        role="option"
                        aria-selected={activeIndex === index}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => selectResult(result)}
                        className={`${FOCUS} flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                          activeIndex === index ? 'bg-accent-soft' : 'hover:bg-surface-muted'
                        }`}
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-accent">
                          <Icon size={17} aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-encre">{result.label}</span>
                          <span className="block truncate text-[11px] text-ardoise">{result.detail}</span>
                        </span>
                        {result.kind === 'action' ? (
                          <ArrowRight size={15} aria-hidden="true" className="shrink-0 text-ardoise" />
                        ) : (
                          <span className="sr-only">Ouvrir</span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-filet-clair px-5 py-3 text-[10px] text-ardoise">
          <span>Flèches pour naviguer · Entrée pour ouvrir · Échap pour fermer</span>
          <span className="inline-flex items-center gap-1">
            <Command size={12} aria-hidden="true" /> Ctrl/Cmd + K
          </span>
        </footer>
      </section>
    </div>
  )

  return createPortal(content, document.body)
}
