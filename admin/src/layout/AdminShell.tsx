import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import { SearchContext } from '../lib/search'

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
  const { pathname } = useLocation()

  // Changer d’écran referme le tiroir : le laisser ouvert masquerait la
  // page que l’on vient d’appeler.
  useEffect(() => setTiroir(false), [pathname])

  useEffect(() => {
    if (!tiroir) return
    const sortie = (e: KeyboardEvent) => e.key === 'Escape' && setTiroir(false)
    window.addEventListener('keydown', sortie)
    return () => window.removeEventListener('keydown', sortie)
  }, [tiroir])

  return (
    <SearchContext value={{ query, setQuery }}>
      <div className="flex h-dvh flex-col">
        <Topbar onMenu={() => setTiroir(true)} query={query} onQuery={setQuery} />

        <div className="relative flex min-h-0 flex-1">
          {/* Navigation permanente, à partir de 1024 px. */}
          <div className="hidden w-[260px] shrink-0 border-r border-filet-clair lg:block">
            <Sidebar />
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
              <div className="fixed inset-y-0 left-0 z-50 w-[280px] bg-white shadow-xl lg:hidden">
                <Sidebar onNavigate={() => setTiroir(false)} />
              </div>
            </>
          )}

          <main className="min-w-0 flex-1 overflow-y-auto px-6 py-6 max-md:px-4">
            <div className="mx-auto max-w-[1280px]">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </SearchContext>
  )
}
