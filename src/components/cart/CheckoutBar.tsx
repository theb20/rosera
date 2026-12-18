import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCart } from '../../context/CartContext'
import { formatPrice } from '../../config'
import { PROMO_CODES } from '../../data/cartConfig'
import { computeTotals, deliveryWindow, findShippingMethod, formatDeliveryWindow } from '../../lib/cartService'
import { blocageCommande } from '../../lib/checkoutGuards'
import { track } from '../../lib/analytics'
import OrderSummary from './OrderSummary'
import { FOCUS, SOLID } from './tokens'
import { ROUTES } from '../../routes'

/**
 * Barre de commande, fixée en bas de l’écran.
 *
 * Le total et le bouton ne quittent jamais le champ de vision : c’est le
 * seul élément de la page qui ne défile pas. Le détail — remise, livraison,
 * points, moyens de paiement — se déplie au-dessus, pour laisser la barre
 * elle-même à deux informations : combien, et après.
 */
export default function CheckoutBar() {
  const { count, subtotal, options, hasOutOfStock, lines, eligibleSubtotal, cartRules } = useCart()
  const [open, setOpen] = useState(false)

  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const method = findShippingMethod(options.country, options.shipping)
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice })
  const window = method && !method.pickup ? deliveryWindow(method) : null
  const blocage = blocageCommande({ lignes: lines.length, articles: count, hasOutOfStock, totals })

  const notes = [
    'TVA incluse',
    method ? (totals.shipping === 0 ? 'Livraison offerte' : `Livraison ${formatPrice(totals.shipping)}`) : 'Livraison à choisir',
    window ? `Estimée ${formatDeliveryWindow(window)}` : null,
  ].filter(Boolean)

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-white lg:hidden">
      {/* Panneau de détail : replié, il ne coûte qu’une ligne de hauteur. */}
      {open && (
        <div className="max-h-[60vh] overflow-y-auto border-t border-[#d9d9de] bg-white px-5 py-6 md:px-8">
          <div className="mx-auto w-full max-w-[1440px] md:max-w-[560px] md:ml-auto md:mr-[max(2rem,calc((100vw-1440px)/2+2rem))]">
            <OrderSummary />
          </div>
        </div>
      )}

      <div className="border-t border-[#d9d9de]">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between md:px-8">
          <div className="min-w-0">
            <p className="flex items-baseline gap-3 text-[13px] uppercase tracking-grotesk text-black">
              Total
              <span>{formatPrice(totals.total)}</span>
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className={`text-[11px] uppercase tracking-grotesk text-texte-gris underline underline-offset-4 transition-opacity duration-150 hover:text-black ${FOCUS}`}
              >
                {open ? 'Masquer le détail' : 'Voir le détail'}
              </button>
            </p>
            <p className="mt-1 truncate text-[11px] text-texte-gris">{notes.join(' · ')}</p>
          </div>

          {blocage ? (
            <button type="button" disabled className={`${SOLID} ${FOCUS}`}>
              Continuer
            </button>
          ) : (
            <Link
              to={ROUTES.checkoutShipping}
              onClick={() => track('begin_checkout', { count, total: totals.total, shipping: options.shipping })}
              className={`${SOLID} ${FOCUS}`}
            >
              Continuer
            </Link>
          )}
        </div>

        {blocage && blocage.cle !== 'vide' && (
          <p role="alert" className="px-5 pb-3 text-[11px] leading-snug text-black md:px-8">
            {blocage.message}
          </p>
        )}
      </div>
    </div>
  )
}
