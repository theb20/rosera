import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import ProductThumb from '../cart/ProductThumb'
import PaymentMarks from '../cart/PaymentMarks'
import { CARD, FOCUS, H2 } from '../cart/tokens'
import { SHOP, formatPrice } from '../../config'
import { useCart } from '../../context/CartContext'
import { PROMO_CODES } from '../../data/cartConfig'
import {
  computeTotals,
  deliveryWindow,
  findShippingMethod,
  formatDeliveryWindow,
} from '../../lib/cartService'

/**
 * Récapitulatif des deux dernières étapes.
 *
 * Il ne se modifie plus : à ce stade, changer une quantité se fait en
 * revenant au panier. La liste des articles est dépliée par défaut pour
 * garder les visuels des produits visibles, et peut être repliée si besoin.
 *
 * Les montants viennent du même `computeTotals` que le panier : le total
 * affiché ici ne peut pas différer de celui annoncé à l’étape précédente.
 */
export default function OrderRecap({
  fee = 0,
  feeLabel,
  action,
  openByDefault = true,
}: {
  fee?: number
  feeLabel?: string
  /** Bouton de validation de l’étape, posé sous les totaux. */
  action?: ReactNode
  openByDefault?: boolean
}) {
  const { lines, count, subtotal, options, eligibleSubtotal, cartRules, samples: availableSamples } = useCart()
  const [open, setOpen] = useState(openByDefault)

  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const method = findShippingMethod(options.country, options.shipping)
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice, fee })
  const window = method && !method.pickup ? deliveryWindow(method) : null
  const samples = availableSamples.filter((s) => options.samples.includes(s.id))

  return (
    <section aria-labelledby="recap-commande" className={CARD}>
      <h2 id="recap-commande" className={H2}>
        Votre commande
      </h2>

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`mt-4 flex min-h-[44px] w-full items-center justify-between gap-4 text-left text-[13px] text-texte-gris underline-offset-4 transition-colors duration-150 hover:text-black ${FOCUS}`}
      >
        <span>
          {count} article{count > 1 ? 's' : ''}
          {samples.length > 0 && ` · ${samples.length} échantillon${samples.length > 1 ? 's' : ''}`}
        </span>
        <span className="flex items-center gap-1.5">
          {open ? 'Masquer' : 'Voir le détail'}
          <ChevronDown
            size={15}
            strokeWidth={1.8}
            aria-hidden="true"
            className={`transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {open && (
        <ul className="mt-4 flex flex-col gap-4 border-t border-[#f5f5f6] pt-4">
          {lines.map((line) => (
            <li key={line.key} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-start gap-3 max-[420px]:grid-cols-[56px_minmax(0,1fr)]">
              <ProductThumb product={line.product} className="h-[84px] w-[64px] shrink-0 max-[420px]:h-[74px] max-[420px]:w-[56px]" />
              <div className="min-w-0">
                <p className="text-[12px] uppercase tracking-grotesk text-black">{line.product.brand}</p>
                <p className="mt-0.5 text-[13px] leading-snug text-texte-gris">{line.product.name}</p>
                <p className="mt-1 text-[12px] text-texte-gris">
                  {line.variant ? `${line.variant.label} · ` : ''}Quantité {line.qty}
                  {line.engraving ? ` · Gravure « ${line.engraving} »` : ''}
                </p>
              </div>
              <p className="shrink-0 text-right text-[13px] font-medium text-black max-[420px]:col-start-2">{formatPrice(line.lineTotal)}</p>
            </li>
          ))}
          {samples.map((sample) => (
            <li key={sample.id} className="flex items-baseline justify-between gap-4 text-[13px] text-texte-gris">
              <span>Échantillon · {sample.name}</span>
              <span>Offert</span>
            </li>
          ))}
        </ul>
      )}

      <dl className="mt-6 flex flex-col gap-3 border-t border-[#f5f5f6] pt-5 text-[15px]" aria-live="polite">
        <Row label="Sous-total" value={formatPrice(totals.subtotal)} />
        {totals.discount > 0 && (
          <Row label={`Remise · ${promo?.code ?? ''}`} value={`− ${formatPrice(totals.discount)}`} />
        )}
        {options.gift.wrap && (
          <Row label="Emballage cadeau" value={totals.giftWrap === 0 ? 'Offert' : formatPrice(totals.giftWrap)} />
        )}
        <Row
          label={method ? `Livraison · ${method.label}` : 'Livraison'}
          value={method ? (totals.shipping === 0 ? 'Offerte' : formatPrice(totals.shipping)) : 'À choisir'}
        />
        {fee > 0 && <Row label={feeLabel ?? 'Frais de paiement'} value={formatPrice(fee)} />}
      </dl>

      <div className="mt-5 flex items-baseline justify-between border-t border-[#f5f5f6] pt-5">
        <p className="text-[17px] font-bold text-black">Total</p>
        <p className="text-right">
          <span className="block text-[24px] font-bold leading-none text-black">{formatPrice(totals.total)}</span>
          <span className="mt-1 block text-[12px] text-texte-gris">
            {totals.vat > 0 ? `dont ${formatPrice(totals.vat)} de ${SHOP.vat.label}` : 'TVA incluse'}
          </span>
        </p>
      </div>

      {window && (
        <p className="mt-3 text-[13px] text-texte-gris">Livraison estimée : {formatDeliveryWindow(window)}</p>
      )}
      {method?.pickup && (
        <p className="mt-3 text-[13px] text-texte-gris">Retrait en boutique : {method.detail}</p>
      )}

      {action && <div className="mt-6">{action}</div>}

      <div className="mt-6">
        <PaymentMarks />
      </div>
    </section>
  )
}

function Row({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="min-w-0 text-texte-gris">{label}</dt>
      <dd className="shrink-0 font-medium text-black">{value}</dd>
    </div>
  )
}
