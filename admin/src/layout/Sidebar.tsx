import { NavLink } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { GROUPES, adminPath } from '../routes'
import { FOCUS } from '../ui/tokens'
import { BOUTIQUE_URL } from '../lib/boutique'

/**
 * Navigation de gauche : pastilles arrondies à droite, entrée courante en
 * plein — la forme de la console Google.
 *
 * `end` sur le tableau de bord seulement : son chemin étant le préfixe de
 * tous les autres, il resterait actif partout sans cela.
 */
export default function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex h-full flex-col overflow-y-auto bg-white pb-4" aria-label="Sections du back-office">
      {GROUPES.map((groupe, i) => (
        <div key={groupe.titre ?? i} className={i === 0 ? 'pt-4' : 'pt-5'}>
          {groupe.titre && (
            <p className="px-6 pb-2 text-[11px] font-medium uppercase tracking-[.08em] text-[#80868b]">
              {groupe.titre}
            </p>
          )}
          <ul>
            {groupe.items.map(({ path, label, icon: Icone }) => (
              <li key={path}>
                <NavLink
                  to={adminPath(path)}
                  end={path === ''}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `${FOCUS} flex h-10 items-center gap-4 rounded-r-full pl-6 pr-4 text-[14px] transition-colors ${
                      isActive ? 'bg-noir font-medium text-white' : 'text-[#3c4043] hover:bg-fond'
                    }`
                  }
                >
                  <Icone size={18} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {/* La boutique tourne sur un autre port : lien externe, pas une route. */}
      <a
        href={BOUTIQUE_URL}
        className={`${FOCUS} mx-4 mt-auto flex items-center gap-3 rounded px-3 py-2.5 text-[13px] text-ardoise transition-colors hover:bg-fond`}
      >
        <ExternalLink size={16} aria-hidden="true" />
        Voir la boutique
      </a>
    </nav>
  )
}
