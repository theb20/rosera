import { Menu, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SHOP } from '../domain/config'
import { FOCUS } from '../ui/tokens'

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
  query,
  onQuery,
}: {
  onMenu: () => void
  query: string
  onQuery: (v: string) => void
}) {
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

      <form className="ml-auto hidden w-full max-w-[520px] md:block" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="flex h-10 items-center gap-3 rounded bg-white/10 px-4 transition-colors focus-within:bg-white/20">
          <Search size={18} aria-hidden="true" className="shrink-0 text-white/70" />
          <span className="sr-only">Rechercher un produit ou une commande</span>
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Rechercher un produit, une commande…"
            className="w-full bg-transparent text-[14px] text-white outline-none placeholder:text-white/60"
          />
        </label>
      </form>
    </header>
  )
}
