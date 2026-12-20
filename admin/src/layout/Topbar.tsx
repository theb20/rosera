import { LogOut, Menu, Moon, Search, Sun } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { SHOP } from '../domain/config'
import { adminApi } from '../lib/api'
import { clearAdminToken } from '../lib/auth'
import { FOCUS } from '../ui/tokens'
import { useTheme } from '../ui/ThemeProvider'

/**
 * Barre supérieure noire.
 *
 * La console Google met le nom du produit à gauche, puis le projet ouvert :
 * on sait toujours dans quel outil et sur quoi l’on travaille. Même
 * principe ici — « Back-office », puis le nom de la boutique, parce qu’il
 * y en aura peut-être deux un jour.
 */
export default function Topbar({
  onMenu,
  onCommandOpen,
  query,
  onQuery,
}: {
  onMenu: () => void
  onCommandOpen: () => void
  query: string
  onQuery: (v: string) => void
}) {
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const [loggingOut, setLoggingOut] = useState(false)

  const logout = async () => {
    if (loggingOut) return
    setLoggingOut(true)
    let logoutWarning = ''
    try {
      await adminApi<{ loggedOut: boolean }>('/v1/auth/logout', { method: 'POST' })
    } catch {
      logoutWarning = 'Session locale supprimée, mais le serveur n’a pas confirmé la révocation de la session.'
    } finally {
      clearAdminToken()
      navigate('/login', { replace: true, state: { logoutWarning } })
    }
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 bg-noir px-4 text-white">
      <button
        type="button"
        onClick={onMenu}
        aria-label="Afficher les sections"
        className={`${FOCUS} grid h-10 w-10 place-items-center rounded-full transition-colors hover:bg-white/10 lg:hidden`}
      >
        <Menu size={20} />
      </button>

      <Link to="/" className={`${FOCUS} flex shrink-0 items-center gap-2.5 rounded`}>
        <span className="grid h-7 w-7 place-items-center rounded bg-white text-[14px] font-semibold text-noir">
          R
        </span>
        <span className="text-[17px] font-normal">Back-office</span>
      </Link>

      <span className="hidden shrink-0 rounded bg-white/10 px-2.5 py-1 text-[12px] md:inline">{SHOP.name}</span>

      <form className="ml-auto hidden w-full max-w-[360px] md:block" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="flex h-10 items-center gap-3 rounded bg-white/10 px-4 transition-colors focus-within:bg-white/20">
          <Search size={18} aria-hidden="true" className="shrink-0 text-white/70" />
          <span className="sr-only">Filtrer les résultats de la page actuelle</span>
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Filtrer cette page…"
            className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/60"
          />
        </label>
      </form>
      <button
        type="button"
        onClick={onCommandOpen}
        className={`${FOCUS} inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border border-white/20 px-3 text-white/90 transition-colors hover:bg-white/10`}
        aria-label="Ouvrir la recherche globale, raccourci Ctrl ou Cmd plus K"
        title="Recherche globale (Ctrl/Cmd + K)"
      >
        <Search size={17} aria-hidden="true" />
        <span className="hidden text-[12px] sm:inline">Rechercher</span>
        <kbd className="hidden rounded border border-white/20 px-1.5 py-0.5 text-[10px] text-white/70 md:inline">⌘ K</kbd>
      </button>
      <button
        type="button"
        onClick={toggleTheme}
        className={`${FOCUS} inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white`}
        aria-label={theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre'}
        title={theme === 'dark' ? 'Thème clair' : 'Thème sombre'}
      >
        {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
      </button>
      <button
        type="button"
        disabled={loggingOut}
        onClick={() => void logout()}
        className={`${FOCUS} ml-auto inline-flex shrink-0 items-center gap-2 rounded px-2 py-2 text-[12px] text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50 md:ml-0`}
        aria-label="Se déconnecter"
      >
        <LogOut size={16} aria-hidden="true" />
        <span className="hidden sm:inline">{loggingOut ? 'Déconnexion…' : 'Déconnexion'}</span>
      </button>
    </header>
  )
}
