import { useCart } from '../../context/CartContext'
import { formatPrice } from '../../config'
import { deliveryWindow, formatDeliveryWindow, shippingCost, shippingMethodsFor } from '../../lib/cartService'
import { FOCUS, LABEL, RADIO } from './tokens'

/**
 * Choix du mode de livraison.
 *
 * Une ligne par mode, séparée d’un filet, le délai en gris et le prix à
 * droite. Le prix affiché est celui qui sera facturé — gratuité comprise
 * quand le seuil est franchi — et non le tarif catalogue, qui laisserait
 * découvrir un supplément au paiement.
 */
export default function ShippingMethodSelector({
  payable,
  /** Masque l’intitulé quand la carte qui l’entoure le porte déjà. */
  hideLegend = false,
}: {
  payable: number
  hideLegend?: boolean
}) {
  const { options, setShipping } = useCart()
  const methods = shippingMethodsFor(options.country)

  return (
    <fieldset>
      <legend className={hideLegend ? 'sr-only' : LABEL}>Livraison</legend>
      <div className="mt-4">
        {methods.map((method) => {
          const cost = shippingCost(method, payable)
          const window = method.pickup ? null : deliveryWindow(method)
          const id = `livraison-${method.id}`
          return (
            <label
              key={method.id}
              htmlFor={id}
              className={`flex min-h-[56px] cursor-pointer items-center gap-3 py-3 ${FOCUS}`}
            >
              <input
                id={id}
                type="radio"
                name="livraison"
                value={method.id}
                checked={options.shipping === method.id}
                onChange={() => setShipping(method.id)}
                className={RADIO}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] uppercase tracking-grotesk text-black">{method.label}</span>
                <span className="mt-0.5 block text-[11px] text-texte-gris">
                  {method.detail}
                  {window && ` · ${formatDeliveryWindow(window)}`}
                </span>
              </span>
              <span className="shrink-0 text-[12px] uppercase tracking-grotesk text-black">
                {cost === 0 ? 'Offerte' : formatPrice(method.price)}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
