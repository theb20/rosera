import { useState } from 'react'
import { Gift, Sparkles, Star } from 'lucide-react'
import { SHOP, formatPrice } from '../../config'
import { CART } from '../../data/cartConfig'
import { BOX, CARD, FOCUS, MUTED } from './tokens'

/**
 * Programme de fidélité.
 *
 * Le nombre de points annoncé est calculé sur le total réel de la commande,
 * pas écrit en dur : c’est la même règle que celle du récapitulatif. Les
 * paliers, eux, sont des valeurs de configuration — à confirmer par la
 * maison avant la mise en ligne.
 *
 * Aucun compte n’existe encore : la case à cocher prépare l’adhésion, elle
 * ne l’enregistre pas, et le texte ne prétend pas le contraire.
 */
export default function LoyaltyCard({ points, firstName }: { points: number; firstName?: string }) {
  const [accepted, setAccepted] = useState(false)

  const benefits = [
    {
      icon: Star,
      badge: `+${points} points`,
      text: 'avec cet achat',
    },
    {
      icon: Gift,
      badge: null,
      text: 'Un cadeau de bienvenue dès votre adhésion',
    },
    {
      icon: Sparkles,
      badge: null,
      text: `Tous les ${CART.pointsPerGift} points, choisissez votre cadeau`,
    },
  ]

  return (
    <section aria-labelledby="fidelite" className={CARD}>
      <p id="fidelite" className="text-[15px] kaushan font-bold  tracking-grotesk text-black">
        <span className="text-fidelite">My</span> {SHOP.name}
      </p>
      <p className="mt-1 text-[11px] uppercase tracking-grotesk text-texte-gris">Le programme de fidélité</p>

      {/* Contour en dégradé : un fond dégradé et un calque blanc à l’intérieur,
          faute de pouvoir dégrader une bordure directement. */}
      <div className="mt-5 rounded-[5px]  p-px">
        <div className="rounded-[4px] bg-white p-5">
          <p className="text-[15px] font-bold leading-snug text-black">
            {firstName ? `${firstName}, rejoignez` : 'Rejoignez'} notre programme de fidélité et obtenez :
          </p>

          <ul className="mt-5 flex flex-col gap-4">
            {benefits.map(({ icon: Icon, badge, text }) => (
              <li key={text} className="flex items-center gap-3.5">
                
                <span className="text-[14px] leading-snug text-black">
                  {badge && (
                    <span className="mr-2 inline-block rounded-[3px] bg-gain px-2 py-0.5 text-[13px] font-medium text-[#1e7a4b]">
                      {badge}
                    </span>
                  )}
                  {text}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p className={`mt-4 text-[12px] leading-[1.6] text-texte-gris`}>
        1 point par {formatPrice(CART.pointsPerUnit)} dépensés. Les points sont crédités à l’expédition de la
        commande.
      </p>

      <label className={`mt-4 flex cursor-pointer items-start gap-3 text-[13px] leading-snug text-black ${FOCUS}`}>
        <input
          type="checkbox"
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
          className={`${BOX} mt-0.5`}
        />
        <span>
          J’accepte les{' '}
          <a href="/conditions-generales" className="underline underline-offset-2">
            conditions générales
          </a>{' '}
          du programme de fidélité.
        </span>
      </label>
      {accepted && (
        <p role="status" className={`mt-3 ${MUTED}`}>
          Votre adhésion sera enregistrée à la création de votre compte.
        </p>
      )}
    </section>
  )
}
