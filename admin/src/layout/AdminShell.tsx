import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { PRODUCTS } from '../domain/data/products'
import { readOrders } from '../domain/lib/orders'
import { fetchAdminReviews } from '../lib/api'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import { SearchContext } from '../lib/search'
import { adminPath, routeFor } from '../routes'
import CommandPalette from './CommandPalette'
import { useToast } from '../ui/Toast'
import { adminCanAccess, useAdminAccess } from '../lib/adminAccess'

const decodePathSegment = (part: string) => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/**
 * Charpente : barre noire en haut, navigation fixe à gauche, zone de
 * travail grise.
 *
 * La navigation est en `position: fixed` plutôt que dans le flux : sur un
 * tableau de six cents lignes, une colonne de gauche qui défile avec le
 * contenu oblige à remonter pour changer d’écran.
 *
 * Sous 1024 px elle devient un tiroir. Le fond cliquable qui le referme
 * est un `<button>`, pas un `<div>` : au clavier aussi on doit pouvoir
 * sortir, et Échap le ferme.
 */
export default function AdminShell() {
  const [tiroir, setTiroir] = useState(false)
  const [query, setQuery] = useState('')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [pendingReviews, setPendingReviews] = useState<number>()
  const { pathname } = useLocation()
  const { toast } = useToast()
  const session = useAdminAccess()
  const activeRoute = routeFor(pathname)
  const sectionAllowed = !activeRoute || adminCanAccess(session, activeRoute.path || 'dashboard')
  const closePalette = useCallback(() => setPaletteOpen(false), [])

  const navCounts = useMemo(() => {
    const orders = readOrders()
    const lowStock = PRODUCTS.filter((product) => {
      const knownStocks = [
        ...(product.stock === undefined ? [] : [product.stock]),
        ...(product.variants ?? [])
          .map((variant) => variant.stock)
          .filter((stock): stock is number => stock !== undefined),
      ]
      return knownStocks.some((stock) => stock <= 5)
    }).length
    return {
      commandes: orders.filter((order) => order.status === 'en-attente').length,
      stock: lowStock,
      ...(pendingReviews === undefined ? {} : { avis: pendingReviews }),
    }
  }, [pendingReviews, pathname])

  // Changer d’écran referme le tiroir : le laisser ouvert masquerait la
  // page que l’on vient d’appeler.
  useEffect(() => setTiroir(false), [pathname])

  useEffect(() => {
    if (!adminCanAccess(session, 'avis')) {
      setPendingReviews(undefined)
      return
    }
    let active = true
    fetchAdminReviews('pending')
      .then((response) => {
        if (active) setPendingReviews(response.counts.pending)
      })
      .catch((cause: unknown) => {
        if (active) {
          toast(
            cause instanceof Error
              ? `Le compteur des avis en attente n’a pas pu être chargé : ${cause.message}`
              : 'Le compteur des avis en attente n’a pas pu être chargé.',
            'error',
          )
        }
      })
    return () => {
      active = false
    }
  }, [session, toast])

  useEffect(() => {
    const openPalette = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
      }
    }
    window.addEventListener('keydown', openPalette)
    return () => window.removeEventListener('keydown', openPalette)
  }, [])

  useEffect(() => {
    if (!tiroir) return
    const sortie = (e: KeyboardEvent) => e.key === 'Escape' && setTiroir(false)
    window.addEventListener('keydown', sortie)
    return () => window.removeEventListener('keydown', sortie)
  }, [tiroir])

  const activePath = activeRoute ? adminPath(activeRoute.path) : ''
  const detailSegments =
    activePath && pathname.startsWith(`${activePath}/`)
      ? pathname.slice(activePath.length + 1).split('/').filter(Boolean).map(decodePathSegment)
      : []
  const detailLabel =
    activeRoute?.path === 'commandes' && detailSegments[0]
      ? `Commande ${detailSegments[0]}`
      : activeRoute?.path === 'produits' && detailSegments[0] === 'nouveau'
        ? 'Nouveau produit'
        : detailSegments.length
          ? 'Détail'
          : ''

  return (
    <SearchContext value={{ query, setQuery }}>
      <div className="flex h-dvh flex-col">
        <Topbar
          onMenu={() => setTiroir(true)}
          onCommandOpen={() => setPaletteOpen(true)}
          query={query}
          onQuery={setQuery}
        />

        <div className="relative flex min-h-0 flex-1">
          {/* Navigation permanente, à partir de 1024 px. */}
          <div className="hidden w-[260px] shrink-0 border-r border-filet-clair lg:block">
            <Sidebar counts={navCounts} />
          </div>

          {/* Tiroir, en dessous. */}
          {tiroir && (
            <>
              <button
                type="button"
                aria-label="Fermer les sections"
                onClick={() => setTiroir(false)}
                className="fixed inset-0 z-40 bg-black/40 lg:hidden"
              />
              <div className="fixed inset-y-0 left-0 z-50 w-[280px] bg-surface shadow-xl lg:hidden">
                <Sidebar onNavigate={() => setTiroir(false)} counts={navCounts} />
              </div>
            </>
          )}

          <main className="min-w-0 flex-1 overflow-y-auto px-6 py-6 max-md:px-4">
            <div className="mx-auto max-w-[1280px]">
              {activeRoute && (
                <nav aria-label="Fil d’Ariane" className="mb-5">
                  <ol className="flex flex-wrap items-center gap-1.5 text-[11px] text-ardoise">
                    <li>
                      <Link to="/" className="rounded underline-offset-4 hover:text-encre hover:underline">
                        Accueil
                      </Link>
                    </li>
                    <li aria-hidden="true"><ChevronRight size={13} /></li>
                    <li>
                      {detailLabel ? (
                        <Link to={activePath} className="rounded underline-offset-4 hover:text-encre hover:underline">
                          {activeRoute.label}
                        </Link>
                      ) : (
                        <span aria-current="page" className="font-medium text-encre">{activeRoute.label}</span>
                      )}
                    </li>
                    {detailLabel && (
                      <>
                        <li aria-hidden="true"><ChevronRight size={13} /></li>
                        <li aria-current="page" className="font-medium text-encre">{detailLabel}</li>
                      </>
                    )}
                  </ol>
                </nav>
              )}
              {sectionAllowed ? (
                <Outlet />
              ) : (
                <section role="alert" className="rounded-lg border border-filet bg-surface p-6">
                  <h1 className="text-[18px] font-semibold text-encre">Accès limité</h1>
                  <p className="mt-2 text-[13px] leading-relaxed text-ardoise">
                    Votre compte n’a pas accès à « {activeRoute?.label} ». Demandez à une propriétaire de modifier vos sections dans Utilisateurs & rôles.
                  </p>
                </section>
              )}
            </div>
          </main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={closePalette} />
    </SearchContext>
  )
}
