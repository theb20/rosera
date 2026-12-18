import { useState } from 'react'
import { ChevronUp } from 'lucide-react'
import type { ProfileData } from '../../lib/profile'

/**
 * Suppression du compte.
 *
 * Repliée par défaut, et c’est volontaire : une action irréversible n’a pas à
 * s’offrir au regard de qui vient changer une adresse. Dépliée, elle dit
 * d’abord ce qui sera perdu — nommément, pas « vos données » — puis demande
 * une confirmation distincte du premier clic.
 *
 * Ce qui est annoncé correspond exactement à ce qui est effacé : la liste
 * est écrite à partir de ce que l’application garde réellement. Une mention
 * de plus serait une promesse non tenue, une de moins une mauvaise surprise.
 *
 * ⚠️ La suppression porte sur ce qui est gardé dans ce navigateur. Le jour où
 * un service de comptes existera, c’est `onDelete` qui l’appellera, et le
 * délai annoncé plus bas devra être revu : il n’y a aujourd’hui aucun
 * système d’où retirer quoi que ce soit.
 */
export default function DeleteAccount({
  profile,
  onDelete,
}: {
  profile: ProfileData
  onDelete: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [done, setDone] = useState(false)

  const perdu = [
    'Votre historique de commandes',
    'Vos articles mis en favoris',
    'Les fiches que vous avez consultées',
    'Vos coordonnées de livraison et vos préférences',
  ]

  return (
    <details
      className="group pt-7"
      onToggle={() => {
        setConfirming(false)
        setDone(false)
      }}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-6 [&::-webkit-details-marker]:hidden">
        <span className="text-[17px] text-[#111113]">Suppression de compte</span>
        <ChevronUp
          size={18}
          strokeWidth={1.6}
          aria-hidden="true"
          className="shrink-0 rotate-180 text-[#6b6b73] transition-transform duration-300 group-open:rotate-0 motion-reduce:transition-none"
        />
      </summary>

      {/* 0fr → 1fr : la seule façon d’animer vers une hauteur inconnue sans
          la mesurer en JavaScript. */}
      <div className="grid grid-rows-[0fr] transition-[grid-template-rows] duration-300 ease-out group-open:grid-rows-[1fr] motion-reduce:transition-none">
        <div className="overflow-hidden">
          <div className="pt-6">
            <p className="max-w-[620px] text-sm leading-[1.8] text-[#2a2a2e]">
              En supprimant votre compte, vous perdez l’accès aux informations qui y sont rattachées :
            </p>
            <ul className="mt-4 flex max-w-[620px] list-disc flex-col gap-1.5 pl-5 text-sm leading-[1.8] text-[#2a2a2e]">
              {perdu.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>

            {profile.member && (
              <p className="mt-4 max-w-[620px] text-sm leading-[1.8] text-[#2a2a2e]">
                Vous quittez également Les Amis de la Rosera : vos points acquis et les avantages de votre palier
                sont perdus.
              </p>
            )}

            {done ? (
              <p role="status" className="mt-7 text-sm text-[#111113]">
                Votre compte a été supprimé.
              </p>
            ) : confirming ? (
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => {
                    onDelete()
                    setConfirming(false)
                    setDone(true)
                  }}
                  className="inline-flex min-h-[48px] items-center justify-center bg-[#b11c47] px-8 text-[10px] uppercase tracking-[.2em] text-white transition-colors hover:bg-[#b11c47] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#111113]"
                >
                  Confirmer la suppression
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="min-h-[48px] text-[13px] text-[#6b6b73] underline-offset-4 transition-colors hover:text-[#111113] hover:underline"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="mt-7 inline-flex min-h-[48px] items-center justify-center bg-[#f7f5f3] px-7 text-[13px] text-[#111113] transition-colors hover:bg-[#f7f5f3] hover:text-[#b11c47] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#111113]"
              >
                Demander la suppression de mon compte
              </button>
            )}

            <p className="mt-7 max-w-[620px] text-[13px] leading-[1.8] text-[#6b6b73]">
              La suppression est immédiate et définitive : rien de ce qui précède ne peut être rétabli. Votre
              panier en cours, lui, n’est pas touché.
            </p>
            <p className="mt-3 max-w-[620px] text-[13px] leading-[1.8] text-[#6b6b73]">
              Une commande en cours de préparation suit son cours : nous en gardons le nécessaire le temps de vous
              livrer, puis le temps imposé par les obligations comptables.
            </p>
          </div>
        </div>
      </div>
    </details>
  )
}
