import { ChevronDown, ExternalLink, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { SHOP } from '../domain/config'
import { BOUTIQUE_URL } from '../lib/boutique'
import { adminPath, GROUPES, ROUTES_ADMIN, routeFor } from '../routes'
import { FOCUS } from '../ui/tokens'
import { adminCanAccess, useAdminAccess } from '../lib/adminAccess'

const FAVORITES_KEY = 'rosera-admin-favorites'
const COLLAPSED_KEY = 'rosera-admin-collapsed-groups'

function readList(key: string): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : []
  } catch (error) {
    console.warn(`La préférence « ${key} » n’a pas pu être lue.`, error)
    return []
  }
}

function storeList(key: string, value: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch (error) {
    console.warn(`La préférence « ${key} » n’a pas pu être enregistrée.`, error)
  }
}

export default function Sidebar({
  onNavigate,
  counts = {},
}: {
  onNavigate?: () => void
  counts?: Record<string, number>
}) {
  const [favorites, setFavorites] = useState<string[]>(() => readList(FAVORITES_KEY))
  const [collapsed, setCollapsed] = useState<string[]>(() => readList(COLLAPSED_KEY))
  const { pathname } = useLocation()
  const session = useAdminAccess()
  const visibleRoutes = ROUTES_ADMIN.filter((route) =>
    adminCanAccess(session, route.path || 'dashboard'),
  )
  const activeRoute = routeFor(pathname)
  const activeGroup = GROUPES.find((group) =>
    group.items.some((route) => route.path === activeRoute?.path),
  )

  useEffect(() => storeList(FAVORITES_KEY, favorites), [favorites])
  useEffect(() => storeList(COLLAPSED_KEY, collapsed), [collapsed])
  useEffect(() => {
    if (activeGroup?.titre) {
      setCollapsed((current) => current.filter((title) => title !== activeGroup.titre))
    }
  }, [activeGroup?.titre])

  const toggleFavorite = (path: string) => {
    setFavorites((current) =>
      current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path],
    )
  }

  const toggleGroup = (title: string) => {
    setCollapsed((current) =>
      current.includes(title) ? current.filter((entry) => entry !== title) : [...current, title],
    )
  }

  const renderLink = (path: string, label: string, Icon: (typeof ROUTES_ADMIN)[number]['icon']) => {
    const count = counts[path]
    const isFavorite = favorites.includes(path)

    return (
      <div key={path} className="group/link flex items-center gap-1">
        <NavLink
          to={adminPath(path)}
          onClick={onNavigate}
          className={({ isActive }) =>
            `${FOCUS} flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors ${
              isActive
                ? 'bg-accent-soft font-semibold text-accent'
                  : 'text-encre hover:bg-surface-muted'
            }`
          }
        >
          <Icon size={17} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {(count ?? 0) > 0 && (
            <span className="min-w-5 rounded-full bg-surface-muted px-1.5 py-0.5 text-center text-[10px] font-semibold tabular-nums text-encre">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </NavLink>
        <button
          type="button"
          onClick={() => toggleFavorite(path)}
          className={`${FOCUS} grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ardoise opacity-60 transition-colors hover:bg-surface-muted hover:text-accent focus-visible:opacity-100 group-hover/link:opacity-100`}
          aria-label={`${isFavorite ? 'Retirer des favoris' : 'Épingler'} : ${label}`}
          aria-pressed={isFavorite}
          title={isFavorite ? 'Retirer des favoris' : 'Épingler dans les favoris'}
        >
          <Star size={15} aria-hidden="true" fill={isFavorite ? 'currentColor' : 'none'} />
        </button>
      </div>
    )
  }

  const favoriteRoutes = visibleRoutes.filter((route) => favorites.includes(route.path))

  return (
    <aside className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-filet-clair px-4 py-4">
        <span className="text-[11px] font-semibold uppercase tracking-[.12em] text-ardoise">Navigation</span>
        <span className="text-[11px] tabular-nums text-ardoise">{visibleRoutes.length} sections</span>
      </div>

      <nav aria-label="Navigation principale" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {favoriteRoutes.length > 0 && (
          <section aria-label="Favoris" className="mb-4">
            <h2 className="mb-1 px-3 py-1 text-[10px] font-semibold uppercase tracking-[.12em] text-ardoise">
              Favoris
            </h2>
            <ul className="space-y-0.5">
              {favoriteRoutes.map((route) => (
                <li key={route.path}>{renderLink(route.path, route.label, route.icon)}</li>
              ))}
            </ul>
          </section>
        )}

        <div className="space-y-3">
          {GROUPES.map((group) => {
            const items = group.items.filter((route) =>
              adminCanAccess(session, route.path || 'dashboard'),
            )
            if (items.length === 0) return null
            const title = group.titre ?? 'Vue d’ensemble'
            const isOpen = !collapsed.includes(title)
            return (
              <section key={title}>
                <button
                  type="button"
                  onClick={() => toggleGroup(title)}
                  aria-expanded={isOpen}
                  className={`${FOCUS} mb-1 flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[.12em] text-ardoise transition-colors hover:bg-surface-muted`}
                >
                  <span>{title}</span>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className={`transition-transform ${isOpen ? '' : '-rotate-90'}`}
                  />
                </button>
                {isOpen && (
                  <ul className="space-y-0.5">
                    {items.map((route) => (
                      <li key={route.path}>{renderLink(route.path, route.label, route.icon)}</li>
                    ))}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      </nav>

      <div className="border-t border-filet-clair p-4">
        <a
          href={BOUTIQUE_URL}
          target="_blank"
          rel="noreferrer"
          className={`${FOCUS} flex items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-ardoise transition-colors hover:bg-surface-muted hover:text-encre`}
        >
          <ExternalLink size={15} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Voir la boutique</span>
        </a>
        <p className="mt-2 px-3 text-[10px] leading-relaxed text-ardoise">Connecté à {SHOP.name}</p>
      </div>
    </aside>
  )
}
