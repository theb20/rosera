import { useCart } from '../../context/CartContext'
import { SHOP, formatPrice } from '../../config'
import { computeTotals, findShippingMethod } from '../../lib/cartService'
import PaymentMarks from './PaymentMarks'
import { LABEL } from './tokens'

/**
 * Détail de la commande, déplié depuis la barre du bas.
 *
 * Il n’additionne rien lui-même : `computeTotals` lui rend des montants
 * arrêtés, et ce composant les met en ligne. C’est ce qui garantit que le
 * total de la barre et celui du détail ne peuvent pas diverger.
 */
export default function OrderSummary() {
  const { subtotal, options, eligibleSubtotal, cartRules, samples: availableSamples } = useCart()
  const method = findShippingMethod(options.country, options.shipping)
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo: null, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice })
  const samples = availableSamples.filter((s) => options.samples.includes(s.id))

  return (
    <div>
      {/* aria-live : un changement de quantité ou de code doit s’entendre,
          pas seulement se voir. */}
      <dl className="mt-6 flex flex-col gap-2.5" aria-live="polite">
        <Row label="Sous-total" value={formatPrice(totals.subtotal)} />
        {totals.discount > 0 && (
          <Row
            label={
              totals.eligibleSubtotal < subtotal
                ? 'Remise (articles éligibles)'
                : 'Remise'
            }
            value={`− ${formatPrice(totals.discount)}`}
          />
        )}
        {options.gift.wrap && (
          <Row label="Emballage cadeau" value={totals.giftWrap === 0 ? 'Offert' : formatPrice(totals.giftWrap)} />
        )}
        {samples.map((sample) => (
          <Row key={sample.id} label={`Échantillon · ${sample.name}`} value="Offert" muted />
        ))}
        <Row
          label="Livraison"
          value={method ? (totals.shipping === 0 ? 'Offerte' : formatPrice(totals.shipping)) : 'Calculée à l’étape suivante'}
        />
        <div className="mt-2 flex items-baseline justify-between border-t border-black pt-3">
          <dt className={LABEL}>Total TTC</dt>
          <dd className="text-[14px] text-black">{formatPrice(totals.total)}</dd>
        </div>
        {/* Part de taxe donnée pour mémoire : elle est déjà dans le total,
            elle ne s’y ajoute pas. */}
        {totals.vat > 0 && (
          <div className="flex items-baseline justify-between">
            <dt className="text-[12px] text-texte-gris">dont {SHOP.vat.label}</dt>
            <dd className="text-[12px] text-texte-gris">{formatPrice(totals.vat)}</dd>
          </div>
        )}
      </dl>

      <div className="mt-5">
        <PaymentMarks />
      </div>
    </div>
  )
}

function Row({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-[12px]">
      <dt className={muted ? 'text-gris-neutre' : 'text-gris-neutre'}>{label}</dt>
      <dd className={muted ? 'text-gris-neutre' : 'text-black'}>{value}</dd>
    </div>
  )
}
