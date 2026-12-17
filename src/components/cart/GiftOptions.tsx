import { useCart } from '../../context/CartContext'
import { formatPrice } from '../../config'
import { BOX, FIELD, FOCUS, LABEL, MUTED } from './tokens'

/**
 * Options cadeau.
 *
 * Une case carrée, un mot, et le choix de masquer les prix sur le bon de
 * livraison — détail qui compte quand le colis part directement chez la
 * personne à qui il est offert.
 */
export default function GiftOptions() {
  const { options, setGift, cartRules } = useCart()
  const { gift } = options
  const price = cartRules.giftWrapPrice

  if (!cartRules.giftWrapEnabled) return null

  return (
    <section aria-labelledby="cadeau">
      <h2 id="cadeau" className={LABEL}>
        C’est pour offrir ?
      </h2>

      <label className={`mt-4 flex min-h-[44px] cursor-pointer items-center gap-3 text-[12px] uppercase tracking-grotesk text-black ${FOCUS}`}>
        <input
          type="checkbox"
          checked={gift.wrap}
          onChange={(event) => setGift({ wrap: event.target.checked })}
          className={BOX}
        />
        Emballage cadeau ROSERA — {price === 0 ? 'offert' : formatPrice(price)}
      </label>

      {gift.wrap && (
        <div className="mt-3 pl-[27px]">
          {cartRules.giftMessageEnabled && (
            <label className="block">
              <span className={`mb-2 block ${MUTED}`}>
                Message · {gift.message.length}/{cartRules.giftMessageMaxLength}
              </span>
              <textarea
                value={gift.message}
                maxLength={cartRules.giftMessageMaxLength}
                onChange={(event) => setGift({ message: event.target.value })}
                rows={3}
                placeholder="Le mot qui accompagnera le colis."
                className={`${FIELD} ${FOCUS} h-auto resize-none py-3`}
              />
            </label>
          )}

          <label className={`mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 text-[12px] uppercase tracking-grotesk text-black ${FOCUS}`}>
            <input
              type="checkbox"
              checked={gift.hidePrices}
              onChange={(event) => setGift({ hidePrices: event.target.checked })}
              className={BOX}
            />
            Masquer les prix sur le bon de livraison
          </label>
        </div>
      )}
    </section>
  )
}
