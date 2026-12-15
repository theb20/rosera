import { useEffect, useState } from 'react'
import { FOCUS } from './tokens'

/**
 * Bandeau « article supprimé — annuler ».
 *
 * Cinq secondes pour revenir en arrière : c’est ce qui permet de supprimer
 * d’un geste, sans boîte de dialogue à confirmer chaque fois. Noir sur blanc,
 * filet d’un pixel, posé juste au-dessus de la barre de commande.
 */
export default function UndoToast({
  token,
  onUndo,
}: {
  /** Change à chaque suppression : c’est ce qui rouvre le bandeau. */
  token: number
  onUndo: () => void
}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (token === 0) return
    setVisible(true)
    const timer = setTimeout(() => setVisible(false), 5000)
    return () => clearTimeout(timer)
  }, [token])

  if (!visible) return null

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-[96px] z-50 mx-auto flex w-[calc(100%-2.5rem)] max-w-[420px] items-center justify-between gap-5 border border-black bg-white px-5 py-3 md:bottom-[104px]"
    >
      <span className="text-[11px] uppercase tracking-grotesk text-black">Article supprimé</span>
      <button
        type="button"
        onClick={() => { onUndo(); setVisible(false) }}
        className={`text-[11px] uppercase tracking-grotesk text-black underline underline-offset-4 transition-opacity duration-150 hover:opacity-60 ${FOCUS}`}
      >
        Annuler
      </button>
    </div>
  )
}
