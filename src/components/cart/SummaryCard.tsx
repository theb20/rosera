import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { HelpCircle } from 'lucide-react'
import { useCart } from '../../context/CartContext'
import { SHOP, formatPrice } from '../../config'
import { PROMO_CODES } from '../../data/cartConfig'
import {
  computeTotals,
  deliveryWindow,
  findShippingMethod,
  formatDeliveryWindow,
  freeShippingProgress,
} from '../../lib/cartService'
import { blocageCommande } from '../../lib/checkoutGuards'
import { track } from '../../lib/analytics'
import PaymentMarks from './PaymentMarks'
import { CARD, FOCUS, H2, SOLID } from './tokens'
import { ROUTES } from '../../routes'

/**
 * Récapitulatif.
 *
 * Il n’additionne rien lui-même : `computeTotals` lui rend des montants
 * arrêtés, testés à part. C’est ce qui garantit que le total affiché ici est
 * celui qui partira au paiement — et que la barre du bas, sur mobile, ne
 * puisse pas en annoncer un autre.
 */
export default function SummaryCard() {
  const { lines, count, subtotal, options, hasOutOfStock, eligibleSubtotal, cartRules, samples: availableSamples } = useCart()
  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const method = findShippingMethod(options.country, options.shipping)
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice })
  const blocage = blocageCommande({ lignes: lines.length, articles: count, hasOutOfStock, totals })
  const window = method && !method.pickup ? deliveryWindow(method) : null
  const samples = availableSamples.filter((s) => options.samples.includes(s.id))

  // Première image rendue à zéro : sans elle, le navigateur regroupe les deux
  // états et n’a aucune transition à jouer.
  const target = freeShippingProgress(subtotal - totals.discount)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setWidth(target))
    return () => cancelAnimationFrame(frame)
  }, [target])

  return (
    <section aria-labelledby="recap" className={CARD}>
      <h2 id="recap" className={H2}>
        Récapitulatif
      </h2>

      <dl className="mt-6 flex flex-col gap-3 text-[15px]" aria-live="polite">
        <Row label={`Sous-total (${count} article${count > 1 ? 's' : ''})`} value={formatPrice(totals.subtotal)} />
        {totals.discount > 0 && (
          <Row
            label={
              <span>
                Remise · {promo?.code ?? ''}
                {/* Dire sur quoi porte la remise évite la soustraction
                    déçue : « −10 % » sur un panier dont une partie est
                    exclue ne retire pas 10 % du panier. */}
                {totals.eligibleSubtotal < subtotal && (
                  <span className="mt-0.5 block text-[12px] text-texte-gris">
                    sur {formatPrice(totals.eligibleSubtotal)} d’articles éligibles
                  </span>
                )}
              </span>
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
          label={
            <span className="inline-flex items-center gap-1.5">
              Livraison
              <HelpCircle
                size={14}
                strokeWidth={1.6}
                aria-hidden="true"
                className="text-texte-gris"
              />
              <span className="sr-only">
                {method ? method.detail : 'Le mode de livraison se choisit dans votre panier.'}
              </span>
            </span>
          }
          value={method ? (totals.shipping === 0 ? 'Offerte' : formatPrice(totals.shipping)) : 'À choisir'}
        />
      </dl>

      {/* Progression vers la livraison offerte, en noir sur rail gris. */}
      <div className="mt-6 rounded-[4px] bg-carte-gris p-4">
        <div className="h-[6px] w-full rounded-full bg-white">
          <div
            className="h-[6px] rounded-full bg-black transition-[width] duration-500 ease-out motion-reduce:transition-none"
            style={{ width: `${width * 100}%` }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(target * 100)}
            aria-label="Progression vers la livraison offerte"
          />
        </div>
        <p className="mt-3 text-[13px] leading-snug text-black">
          {totals.remainingForFreeShipping <= 0
            ? 'Vous bénéficiez de la livraison offerte.'
            : `Plus que ${formatPrice(totals.remainingForFreeShipping)} pour bénéficier de la livraison offerte.`}
        </p>
      </div>

      <div className="mt-6 flex items-baseline justify-between border-t border-[#e6e6e6] pt-5">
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

      <div className="mt-6">
        {/* Un lien, pas un bouton : l’étape suivante est une page. Désactivé,
            il reste un bouton — un lien qu’on ne peut pas suivre n’existe pas
            au clavier. */}
        {blocage ? (
          <button type="button" disabled className={`${SOLID} ${FOCUS}`}>
            Valider mon panier
          </button>
        ) : (
          <Link
            to={ROUTES.checkoutShipping}
            onClick={() => track('begin_checkout', { count, total: totals.total, shipping: options.shipping })}
            className={`${SOLID} ${FOCUS}`}
          >
            Valider mon panier
          </Link>
        )}
        {blocage && blocage.cle !== 'vide' && (
          <p role="alert" className="mt-3 text-[13px] leading-snug text-black">
            {blocage.message}
          </p>
        )}
      </div>

      <div className="mt-6">
        <PaymentMarks />
      </div>
    </section>
  )
}

function Row({
  label,
  value,
  muted = false,
}: {
  label: React.ReactNode
  value: string
  muted?: boolean
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-texte-gris">{label}</dt>
      <dd className={muted ? 'text-texte-gris' : 'font-medium text-black'}>{value}</dd>
    </div>
  )
}
