/**
 * Mention obligatoire non encore renseignée.
 *
 * Elle s’affiche en clair plutôt que de disparaître. La tentation serait de
 * masquer la ligne vide pour que la page paraisse finie : la page serait
 * alors fausse, et un lecteur n’aurait aucun moyen de savoir que
 * l’information manque. Dite franchement, l’absence se corrige ; cachée,
 * elle se découvre en justice.
 */
export default function ToFill({ what }: { what: string }) {
  return (
    <span className="text-[#9a9388]">
      [{what} — à publier]
    </span>
  )
}
