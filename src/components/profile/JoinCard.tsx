import { TIERS } from '../../data/loyalty'
import type { ProfileData } from '../../lib/profile'

/**
 * Invitation à rejoindre le programme.
 *
 * Un aplat noir posé au-dessus de la navigation : c’est le seul bloc plein
 * de la page, et il porte la seule action qu’on y propose. Une invitation
 * traitée comme le reste ne se voit pas, et une invitation criarde se ferme
 * — le noir tranche sans élever la voix.
 *
 * Il disparaît dès l’adhésion. Une proposition qu’on a déjà acceptée et qui
 * continue de s’afficher donne l’impression que le clic n’a rien fait.
 */
export default function JoinCard({
  profile,
  onJoin,
  className = '',
}: {
  profile: ProfileData
  onJoin: () => void
  className?: string
}) {
  if (profile.member) return null

  const name = profile.firstName.trim()
  // Le premier avantage du palier d’entrée, plutôt qu’une promesse écrite
  // ici : ce que le programme offre se décide dans `data/loyalty`, et nulle
  // part ailleurs.
  const perk = TIERS[0].perks[0].toLowerCase()

  return (
    <div className={`bg-[#1b1b1f] p-6 text-white ${className}`}>
      {name && <p className="text-[17px] font-medium leading-tight">{name}</p>}
      <p className={`text-[15px] leading-[1.6] text-white/80 ${name ? 'mt-2' : ''}`}>
        Rejoignez Les Amis de la Rosera : {perk}, et des avantages qui s’ouvrent à chaque palier.
      </p>
      <button
        type="button"
        onClick={onJoin}
        className="mt-6 flex min-h-[48px] w-full items-center justify-center rounded-[2px] bg-white px-4 text-center text-[12px] font-medium text-[#1b1b1f] transition-colors hover:bg-white/85 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        Rejoindre le programme
      </button>
    </div>
  )
}
