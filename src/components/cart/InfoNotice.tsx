import type { ReactNode } from 'react'
import { Info } from 'lucide-react'

/**
 * Bandeau d’information.
 *
 * Fond gris, jamais de rouge : un prix qui bouge ou un article indisponible
 * sont des faits à connaître, pas des fautes à signaler. L’icône cerclée
 * suffit à marquer le registre.
 */
export default function InfoNotice({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-3 rounded-[4px] bg-carte-gris px-4 py-3.5 text-[14px] leading-[1.5] text-black">
      <Info size={17} strokeWidth={1.6} aria-hidden="true" className="mt-0.5 shrink-0 text-texte-gris" />
      <span>{children}</span>
    </p>
  )
}
