import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Seo from '../components/Seo'
import CheckoutShell from '../components/checkout/CheckoutShell'
import Field from '../components/checkout/Field'
import OrderRecap from '../components/checkout/OrderRecap'
import ShippingMethodSelector from '../components/cart/ShippingMethodSelector'
import { BOX, CARD, FOCUS, H2, LABEL, SOLID } from '../components/cart/tokens'
import { useCart } from '../context/CartContext'
import { computeTotals, findShippingMethod, shippingMethodsFor } from '../lib/cartService'
import { PROMO_CODES } from '../data/cartConfig'
import {
  hasErrors,
  initialCheckout,
  validateShippingStep,
  writeCheckout,
  type CheckoutAddress,
  type CheckoutData,
  type FieldErrors,
} from '../lib/checkout'
import { readProfile, writeProfile } from '../lib/profile'
import { track } from '../lib/analytics'
import { ROUTES } from '../routes'

/**
 * Étape 2 : à qui, et comment.
 *
 * Un seul écran plutôt qu’une cascade de pages : coordonnées, adresse, mode
 * de livraison. Rien n’est vérifié avant la validation — annoncer une erreur
 * dans un champ qu’on est en train de remplir est le meilleur moyen de faire
 * abandonner. Une fois la validation tentée, en revanche, chaque correction
 * est reprise à la volée.
 */
export default function CheckoutShipping() {
  const navigate = useNavigate()
  const { lines, count, subtotal, options, hasOutOfStock } = useCart()
  const [data, setData] = useState<CheckoutData>(initialCheckout)
  /** Les erreurs ne s’affichent qu’après une tentative de validation. */
  const [submitted, setSubmitted] = useState(false)
  const errorSummary = useRef<HTMLDivElement>(null)

  useEffect(() => {
    writeCheckout(data)
  }, [data])

  // Un panier vide n’a pas d’étape de livraison : on ne laisse pas la cliente
  // remplir une adresse pour une commande qui n’existe pas.
  useEffect(() => {
    if (lines.length === 0) navigate(ROUTES.cart, { replace: true })
  }, [lines.length, navigate])

  const method = findShippingMethod(options.country, options.shipping)
  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const totals = computeTotals({ subtotal, promo, method, giftWrap: options.gift.wrap })

  const errors = useMemo<FieldErrors>(
    () => validateShippingStep(data, options.country, options.shipping, method?.pickup),
    [data, options.country, options.shipping, method?.pickup],
  )
  const shown: FieldErrors = submitted ? errors : {}

  const setContact = (patch: Partial<CheckoutData['contact']>) =>
    setData((prev) => ({ ...prev, contact: { ...prev.contact, ...patch } }))
  const setShippingAddress = (patch: Partial<CheckoutAddress>) =>
    setData((prev) => ({ ...prev, shippingAddress: { ...prev.shippingAddress, ...patch } }))
  const setBillingAddress = (patch: Partial<CheckoutAddress>) =>
    setData((prev) => ({ ...prev, billingAddress: { ...prev.billingAddress, ...patch } }))

  function submit() {
    setSubmitted(true)
    if (hasErrors(errors) || hasOutOfStock) {
      // Au clavier comme au lecteur d’écran, le récapitulatif des manques
      // doit recevoir le focus : sans cela, la validation semble sans effet.
      requestAnimationFrame(() => errorSummary.current?.focus())
      return
    }

    // La fiche de profil se met à jour avec ce qui vient d’être saisi, pour
    // que la prochaine commande parte déjà remplie.
    if (data.save) {
      const profile = readProfile()
      writeProfile({
        ...profile,
        firstName: data.contact.firstName,
        lastName: data.contact.lastName,
        email: data.contact.email,
        phone: data.contact.phone,
        address: data.shippingAddress.address,
        city: data.shippingAddress.city,
        landmark: data.shippingAddress.landmark,
      })
    }

    track('add_shipping_info', { shipping: options.shipping, total: totals.total, count })
    navigate(ROUTES.checkoutPayment)
  }

  const pickup = method?.pickup === true
  const missing = submitted ? Object.values(errors) : []

  return (
    <CheckoutShell step={2} back={ROUTES.cart} backLabel="Retour au panier">
      <Seo
        title="Livraison"
        description="Vos coordonnées et votre mode de livraison."
        path={ROUTES.checkoutShipping}
        noindex
      />

      <div className="gap-[50px] lg:grid lg:grid-cols-[1fr_440px] lg:items-start">
        {/* ───────────────────────────────── colonne gauche */}
        <div className="min-w-0">
          {missing.length > 0 && (
            <div
              ref={errorSummary}
              tabIndex={-1}
              role="alert"
              className={`${CARD} mb-5 border-l-[3px] border-black outline-none`}
            >
              <p className="text-[15px] font-bold text-black">
                Il manque {missing.length === 1 ? 'une information' : `${missing.length} informations`} pour continuer.
              </p>
              <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-[14px] leading-snug text-texte-gris">
                {missing.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          )}

          <section aria-labelledby="coordonnees" className={CARD}>
            <h1 id="coordonnees" className={H2}>
              Vos coordonnées
            </h1>
            <p className="mt-2 text-[14px] leading-relaxed text-texte-gris">
              Déjà cliente ?{' '}
              <Link to={ROUTES.login} className={`text-black underline underline-offset-4 ${FOCUS}`}>
                Connectez-vous
              </Link>{' '}
              pour retrouver vos informations.
            </p>

            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <Field
                label="Prénom"
                required
                autoComplete="given-name"
                value={data.contact.firstName}
                onChange={(e) => setContact({ firstName: e.target.value })}
                error={shown.firstName}
              />
              <Field
                label="Nom"
                required
                autoComplete="family-name"
                value={data.contact.lastName}
                onChange={(e) => setContact({ lastName: e.target.value })}
                error={shown.lastName}
              />
              <Field
                label="E-mail"
                required
                type="email"
                inputMode="email"
                autoComplete="email"
                hint="Pour recevoir la confirmation et le suivi."
                value={data.contact.email}
                onChange={(e) => setContact({ email: e.target.value })}
                error={shown.email}
              />
              <Field
                label="Téléphone"
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                hint="Le livreur vous appellera avant de passer."
                placeholder="07 00 00 00 00"
                value={data.contact.phone}
                onChange={(e) => setContact({ phone: e.target.value })}
                error={shown.phone}
              />
            </div>
          </section>

          {/* L’adresse disparaît en retrait boutique : il n’y a rien à livrer. */}
          {!pickup && (
            <section aria-labelledby="adresse" className={`${CARD} mt-5`}>
              <h2 id="adresse" className={H2}>
                Adresse de livraison
              </h2>
              <div className="mt-6 grid gap-5 sm:grid-cols-2">
                <Field
                  label="Adresse"
                  required
                  wide
                  autoComplete="street-address"
                  hint="Quartier, rue, numéro de porte."
                  value={data.shippingAddress.address}
                  onChange={(e) => setShippingAddress({ address: e.target.value })}
                  error={shown.address}
                />
                <Field
                  label={options.country === 'fr' ? 'Ville' : 'Ville ou commune'}
                  required
                  autoComplete="address-level2"
                  value={data.shippingAddress.city}
                  onChange={(e) => setShippingAddress({ city: e.target.value })}
                  error={shown.city}
                />
                <Field
                  label="Repère"
                  required={options.country === 'ci'}
                  hint="Un commerce, une école, un carrefour connu."
                  value={data.shippingAddress.landmark}
                  onChange={(e) => setShippingAddress({ landmark: e.target.value })}
                  error={shown.landmark}
                />
                <Field
                  label="Consigne de livraison"
                  wide
                  hint="Étage, interphone, horaires où vous êtes joignable."
                  value={data.shippingAddress.notes}
                  onChange={(e) => setShippingAddress({ notes: e.target.value })}
                />
              </div>

              <label className={`mt-6 flex min-h-[44px] cursor-pointer items-center gap-3 ${FOCUS}`}>
                <input
                  type="checkbox"
                  checked={data.billingSame}
                  onChange={(e) => setData((prev) => ({ ...prev, billingSame: e.target.checked }))}
                  className={BOX}
                />
                <span className="text-[14px] text-black">Facturer à cette adresse</span>
              </label>

              {!data.billingSame && (
                <div className="mt-5 border-t border-[#e6e6e6] pt-6">
                  <p className={LABEL}>Adresse de facturation</p>
                  <div className="mt-4 grid gap-5 sm:grid-cols-2">
                    <Field
                      label="Adresse"
                      wide
                      value={data.billingAddress.address}
                      onChange={(e) => setBillingAddress({ address: e.target.value })}
                    />
                    <Field
                      label={options.country === 'fr' ? 'Ville' : 'Ville ou commune'}
                      value={data.billingAddress.city}
                      onChange={(e) => setBillingAddress({ city: e.target.value })}
                    />
                    <Field
                      label="Repère"
                      value={data.billingAddress.landmark}
                      onChange={(e) => setBillingAddress({ landmark: e.target.value })}
                    />
                  </div>
                </div>
              )}
            </section>
          )}

          <section aria-labelledby="mode-livraison" className={`${CARD} mt-5`}>
            <h2 id="mode-livraison" className={H2}>
              Mode de livraison
            </h2>
            {/* Le pays commande les modes proposés et le format de l’adresse. */}
            <div className="mt-5">
              <CountryPicker />
            </div>
            <div className="mt-2">
              <ShippingMethodSelector payable={subtotal - totals.discount} hideLegend />
            </div>
            {shown.shipping && (
              <p role="alert" className="mt-3 text-[13px] text-black">
                {shown.shipping}
              </p>
            )}
          </section>

          <label className={`mt-5 flex min-h-[44px] cursor-pointer items-center gap-3 px-1 ${FOCUS}`}>
            <input
              type="checkbox"
              checked={data.save}
              onChange={(e) => setData((prev) => ({ ...prev, save: e.target.checked }))}
              className={BOX}
            />
            <span className="text-[14px] text-texte-gris">
              Garder ces informations pour mes prochaines commandes
            </span>
          </label>
        </div>

        {/* ───────────────────────────────── colonne droite */}
        <aside className="mt-5 lg:sticky lg:top-6 lg:mt-0">
          <OrderRecap
            action={
              <>
                <button type="button" onClick={submit} disabled={hasOutOfStock} className={`${SOLID} ${FOCUS}`}>
                  Continuer vers le paiement
                </button>
                {hasOutOfStock && (
                  <p role="alert" className="mt-3 text-[13px] leading-snug text-black">
                    Un article est indisponible.{' '}
                    <Link to={ROUTES.cart} className="underline underline-offset-4">
                      Retirez-le du panier
                    </Link>{' '}
                    pour poursuivre.
                  </p>
                )}
              </>
            }
          />
        </aside>
      </div>
    </CheckoutShell>
  )
}

/**
 * Pays d’expédition.
 *
 * Deux destinations seulement : la boutique est à Abidjan et expédie en
 * France. Un sélecteur de deux cents pays promettrait des livraisons qui
 * n’existent pas.
 */
function CountryPicker() {
  const { options, setCountry } = useCart()
  const countries = [
    { id: 'ci' as const, label: 'Côte d’Ivoire' },
    { id: 'fr' as const, label: 'France' },
  ]

  return (
    <fieldset>
      <legend className={LABEL}>Pays de livraison</legend>
      <div className="mt-3 flex flex-wrap gap-2">
        {countries.map((country) => {
          const active = options.country === country.id
          return (
            <label
              key={country.id}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[4px] border px-4 text-[13px] transition-colors duration-150 ${
                active ? 'border-black bg-black text-white' : 'border-[#d6d6d6] bg-white text-black hover:border-black'
              } ${FOCUS}`}
            >
              <input
                type="radio"
                name="pays"
                value={country.id}
                checked={active}
                onChange={() => setCountry(country.id)}
                className="sr-only"
              />
              {country.label}
            </label>
          )
        })}
      </div>
      <p className="mt-2 text-[12px] text-texte-gris">
        Changer de pays remet le mode de livraison à choisir.
      </p>
    </fieldset>
  )
}
