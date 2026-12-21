import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Pencil } from 'lucide-react'
import Seo from '../components/Seo'
import CheckoutShell from '../components/checkout/CheckoutShell'
import OrderRecap from '../components/checkout/OrderRecap'
import PaymentPicker from '../components/checkout/PaymentPicker'
import TurnstileWidget from '../components/TurnstileWidget'
import { BOX, CARD, FOCUS, H2, LABEL, SOLID } from '../components/cart/tokens'
import { useCart } from '../context/CartContext'
import { PROMO_CODES } from '../data/cartConfig'
import { findPaymentMethod, paymentMethodsFor } from '../data/paymentMethods'
import { computeTotals, deliveryWindow, findShippingMethod } from '../lib/cartService'
import { blocageCommande } from '../lib/checkoutGuards'
import {
  billingOf,
  fullName,
  hasErrors,
  initialCheckout,
  validatePaymentStep,
  validateShippingStep,
  writeCheckout,
  type CheckoutAddress,
  type CheckoutData,
} from '../lib/checkout'
import { placeOrder } from '../lib/orders'
import { useTurnstile } from '../lib/useTurnstile'
import { track } from '../lib/analytics'
import { ROUTES } from '../routes'

/**
 * Étape 3 : relire et envoyer une demande de commande.
 *
 * Ce qui a été saisi à l’étape précédente est rappelé en clair, avec un lien
 * pour le corriger : une adresse fausse se repère ici ou jamais. Le moyen de
 * paiement demandé vient ensuite; l’encaissement n’est pas encore configuré.
 */
export default function CheckoutPayment() {
  const navigate = useNavigate()
  const { lines, count, subtotal, options, hasOutOfStock, clear, eligibleSubtotal, cartRules } = useCart()
  const [data, setData] = useState<CheckoutData>(initialCheckout)
  const [submitted, setSubmitted] = useState(false)
  const [sending, setSending] = useState(false)
  const [orderError, setOrderError] = useState('')
  const turnstile = useTurnstile()
  /**
   * Commande déjà enregistrée. Vider le panier fait repasser cette page par
   * un rendu où il est vide : sans ce drapeau, la garde ci-dessous renverrait
   * au panier au lieu de laisser la confirmation s’afficher.
   */
  const placed = useRef(false)

  useEffect(() => {
    writeCheckout(data)
  }, [data])

  const method = findShippingMethod(options.country, options.shipping)
  const payment = findPaymentMethod(options.country, data.payment)
  const paymentAvailable = paymentMethodsFor(options.country, options.shipping).length > 0
  const fee = payment?.fee ?? 0

  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice, fee })
  const blocage = blocageCommande({ lignes: lines.length, articles: count, hasOutOfStock, totals })

  /** Ce qui manquait à l’étape précédente : on n’encaisse pas sans adresse. */
  const shippingErrors = useMemo(
    () => validateShippingStep(data, options.country, options.shipping, method?.pickup),
    [data, options.country, options.shipping, method?.pickup],
  )

  useEffect(() => {
    if (placed.current) return
    if (lines.length === 0) {
      navigate(ROUTES.cart, { replace: true })
      return
    }
    if (hasErrors(shippingErrors)) navigate(ROUTES.checkoutShipping, { replace: true })
  }, [lines.length, shippingErrors, navigate])

  const errors = validatePaymentStep(data, paymentAvailable, Boolean(payment))
  const shown = submitted ? errors : {}
  const stepHasError = Boolean(orderError) || (submitted && (hasErrors(errors) || Boolean(blocage)))

  async function submit() {
    setSubmitted(true)
    if (hasErrors(errors) || blocage) return
    if (options.promo) {
      setOrderError('Les codes promotionnels ne sont pas encore configurés côté serveur. Retirez le code dans le panier pour envoyer votre demande.')
      return
    }
    if (!turnstile.token) {
      setOrderError('Veuillez effectuer la vérification anti-bot.')
      return
    }

    setSending(true)
    setOrderError('')
    const window = method && !method.pickup ? deliveryWindow(method) : null
    try {
      const result = await placeOrder(turnstile.token, {
        contact: data.contact,
        shippingAddress: method?.pickup ? null : data.shippingAddress,
        shippingMethod: method ? { id: method.id, label: method.label } : null,
        paymentMethod: payment ? { id: payment.id, label: payment.label } : null,
        items: lines.map((line) => ({
          productId: line.productId,
          qty: line.qty,
          shade: line.shade,
          variantId: line.variantId,
          engraving: line.engraving,
          name: line.product.name,
          brand: line.product.brand,
          unitPrice: line.unitPrice,
          variantLabel: line.variant?.label,
        })),
        samples: options.samples,
        gift: options.gift,
        promo: options.promo,
        totals: {
          subtotal: totals.subtotal,
          discount: totals.discount,
          giftWrap: totals.giftWrap,
          shipping: totals.shipping,
          fee: totals.fee,
          total: totals.total,
          vat: totals.vat,
          points: totals.points,
        },
        deliveryWindow: window ? [window[0].toISOString(), window[1].toISOString()] : null,
      })
      placed.current = true
      track('add_payment_info', { payment: data.payment, total: result.order.totals.total })
      clear()
      navigate(`${ROUTES.orderConfirmation}?commande=${result.order.number}`, {
        replace: true,
        state: { order: result.order, accessToken: result.accessToken, storageWarning: result.storageWarning },
      })
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'La demande de commande n’a pas pu être enregistrée.')
    } finally {
      setSending(false)
      turnstile.reset()
    }
  }

  const billing = billingOf(data)

  return (
    <CheckoutShell step={3} errorStep={stepHasError ? 3 : undefined} back={ROUTES.checkoutShipping} backLabel="Retour à la livraison">
      <Seo
        title="Paiement"
        description="Vérifiez votre commande et choisissez votre moyen de paiement."
        path={ROUTES.checkoutPayment}
        noindex
      />

      <div className="gap-[50px] lg:grid lg:grid-cols-[1fr_440px] lg:items-start">
        {/* ───────────────────────────────── colonne gauche */}
        <div className="min-w-0">
          <section aria-labelledby="verification" className={CARD}>
            <h1 id="verification" className={H2}>
              Vérifiez vos informations
            </h1>

            <div className="mt-6 grid gap-6 sm:grid-cols-2">
              <Recap title="Contact" to={ROUTES.checkoutShipping}>
                <p className="text-[14px] text-black">{fullName(data.contact)}</p>
                <p className="mt-1 break-words text-[13px] text-texte-gris">{data.contact.email}</p>
                <p className="text-[13px] text-texte-gris">{data.contact.phone}</p>
              </Recap>

              <Recap title={method?.pickup ? 'Retrait' : 'Livraison'} to={ROUTES.checkoutShipping}>
                {method?.pickup ? (
                  <p className="text-[14px] text-black">{method.label}</p>
                ) : (
                  <AddressLines address={data.shippingAddress} />
                )}
                {method && <p className="mt-2 text-[13px] text-texte-gris">{method.label}</p>}
              </Recap>

              {!data.billingSame && (
                <Recap title="Facturation" to={ROUTES.checkoutShipping}>
                  <AddressLines address={billing} />
                </Recap>
              )}

              {options.gift.message.trim() !== '' && (
                <Recap title="Message cadeau" to={ROUTES.cart}>
                  <p className="text-[13px] italic leading-relaxed text-texte-gris">
                    « {options.gift.message.trim()} »
                  </p>
                </Recap>
              )}
            </div>
          </section>

          <section aria-labelledby="paiement" className={`${CARD} mt-5`}>
            <h2 id="paiement" className={H2}>
              Moyen de paiement
            </h2>
            <PaymentPicker
              country={options.country}
              shippingId={options.shipping}
              value={data.payment}
              onChange={(id) => setData((prev) => ({ ...prev, payment: id }))}
              error={shown.payment}
            />

            <p className="mt-5 border-t border-[#f5f5f6] pt-5 text-[13px] leading-relaxed text-texte-gris">
              Cette étape enregistre une demande de commande, pas un paiement. Le serveur vérifie les prix des produits;
              le total final et les frais de livraison restent à confirmer par ROSERA. Aucun paiement ni courriel
              automatique n’est configuré.
            </p>
          </section>

          <section aria-labelledby="conditions" className={`${CARD} mt-5`}>
            <h2 id="conditions" className="sr-only">
              Conditions
            </h2>
            <label className={`flex cursor-pointer items-start gap-3 ${FOCUS}`}>
              <input
                type="checkbox"
                checked={data.terms}
                onChange={(e) => setData((prev) => ({ ...prev, terms: e.target.checked }))}
                aria-invalid={shown.terms ? true : undefined}
                className={`${BOX} mt-1`}
              />
              <span className="text-[14px] leading-relaxed text-black">
                J’ai lu et j’accepte les{' '}
                <Link to="/conditions-generales" className={`underline underline-offset-4 ${FOCUS}`}>
                  conditions générales de vente
                </Link>{' '}
                et la{' '}
                <Link to="/confidentialite" className={`underline underline-offset-4 ${FOCUS}`}>
                  politique de confidentialité
                </Link>
                .
              </span>
            </label>
            {shown.terms && (
              <p role="alert" className="mt-3 text-[13px] text-black">
                {shown.terms}
              </p>
            )}
          </section>
        </div>

        {/* ───────────────────────────────── colonne droite */}
        <aside className="mt-5 lg:sticky lg:top-6 lg:mt-0">
          <OrderRecap
            fee={fee}
            feeLabel={payment ? `Frais · ${payment.label}` : 'Frais de paiement'}
            action={
              <div className="grid gap-3">
                <TurnstileWidget action="checkout" onToken={turnstile.setToken} resetKey={turnstile.resetKey} />
                <button
                  type="button"
                  onClick={submit}
                  disabled={blocage !== null || sending || !turnstile.token}
                  className={`${SOLID} ${FOCUS}`}
                >
                  {sending ? 'Enregistrement…' : 'Envoyer la demande'}
                </button>
              </div>
            }
          />
          {blocage && (
            <p role="alert" className="mt-3 rounded border border-[#e8a9bb] bg-[#fbeef2] px-4 py-3 text-[13px] text-[#b11c47]">
              {blocage.message}
            </p>
          )}
          {orderError && (
            <p role="alert" className="mt-3 rounded border border-[#e8a9bb] bg-[#fbeef2] px-4 py-3 text-[13px] text-[#b11c47]">
              La demande n’a pas été enregistrée : {orderError}
            </p>
          )}
        </aside>
      </div>
    </CheckoutShell>
  )
}

/** Un bloc d’information déjà saisie, avec son lien de correction. */
function Recap({ title, to, children }: { title: string; to: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className={LABEL}>{title}</p>
        <Link
          to={to}
          className={`inline-flex items-center gap-1 text-[12px] text-texte-gris underline-offset-4 transition-colors duration-150 hover:text-black hover:underline ${FOCUS}`}
        >
          <Pencil size={12} strokeWidth={1.8} aria-hidden="true" />
          Modifier
          <span className="sr-only"> {title.toLowerCase()}</span>
        </Link>
      </div>
      <div className="mt-2">{children}</div>
    </div>
  )
}

function AddressLines({ address }: { address: CheckoutAddress }) {
  return (
    <>
      <p className="text-[14px] leading-snug text-black">{address.address}</p>
      <p className="mt-1 text-[13px] text-texte-gris">{address.city}</p>
      {address.landmark.trim() !== '' && (
        <p className="text-[13px] text-texte-gris">Repère : {address.landmark}</p>
      )}
      {address.notes.trim() !== '' && <p className="mt-1 text-[13px] text-texte-gris">{address.notes}</p>}
    </>
  )
}
