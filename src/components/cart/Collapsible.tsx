import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { FOCUS } from './tokens'

/**
 * Bloc repliable bâti sur `<details>`.
 *
 * L’élément natif apporte le clavier, les lecteurs d’écran et la recherche
 * dans la page sans une ligne de script. Seul le marqueur par défaut est
 * remplacé, par un chevron qui pivote.
 */
export default function Collapsible({ label, children, open = false }: { label: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="group" open={open}>
      <summary
        className={`flex min-h-[44px] cursor-pointer list-none items-center justify-between text-[17px] font-bold text-black transition-opacity duration-150 hover:opacity-70 ${FOCUS}`}
      >
        {label}
        <ChevronDown
          size={18}
          strokeWidth={1.8}
          aria-hidden="true"
          className="text-black transition-transform duration-150 group-open:rotate-180"
        />
      </summary>
      <div className="pt-5">{children}</div>
    </details>
  )
}
