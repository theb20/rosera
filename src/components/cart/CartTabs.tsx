import { FOCUS } from './tokens'

/**
 * Onglets PANIER / FAVORIS.
 *
 * Deux listes qui se regardent : ce qu’on emporte, ce qu’on garde de côté.
 * L’onglet actif est souligné, l’autre passe en gris — aucune autre
 * différence, pas de fond ni de bordure.
 */
export default function CartTabs({
  active,
  counts,
  onChange,
}: {
  active: 'panier' | 'favoris'
  counts: { panier: number; favoris: number }
  onChange: (tab: 'panier' | 'favoris') => void
}) {
  const tabs = [
    { id: 'panier' as const, label: `Panier (${counts.panier})` },
    { id: 'favoris' as const, label: `Favoris${counts.favoris > 0 ? ` (${counts.favoris})` : ''}` },
  ]

  return (
    <nav aria-label="Panier et favoris" className="flex gap-8">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onChange(tab.id)}
          aria-current={active === tab.id ? 'page' : undefined}
          className={`min-h-[44px] text-[13px] tracking-grotesk transition-opacity duration-150 ${FOCUS} ${
            active === tab.id ? 'text-black ' : 'text-gris-neutre hover:opacity-60'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  )
}
