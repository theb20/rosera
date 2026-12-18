import type { ReactNode } from 'react'
import { Plus } from 'lucide-react'

/**
 * Section repliable.
 *
 * Bâtie sur `<details>` natif : l’ouverture ne dépend d’aucun état React, le
 * clavier et les lecteurs d’écran la comprennent sans attribut ajouté, et la
 * recherche du navigateur (Ctrl+F) sait ouvrir une section fermée pour y
 * montrer le mot trouvé — ce qu’un panneau fait main ne permet pas.
 */
export default function Accordion({
  title,
  children,
  defaultOpen = false,
}: {
  title: string
  children: ReactNode
  defaultOpen?: boolean
}) {
  return (
    <details open={defaultOpen} className="group ">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[13px] uppercase tracking-[.12em] text-[#111113] marker:content-none [&::-webkit-details-marker]:hidden">
        {title}
        <Plus
          aria-hidden="true"
          size={16}
          strokeWidth={1.5}
          className="shrink-0 text-[#6b6b73] transition-transform duration-300 group-open:rotate-45"
        />
      </summary>
      <div className="pb-5 text-sm leading-relaxed text-[#2a2a2e]">{children}</div>
    </details>
  )
}
