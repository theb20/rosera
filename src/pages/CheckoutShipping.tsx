import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Seo from '../components/Seo'
import CheckoutShell from '../components/checkout/CheckoutShell'
import Field from '../components/checkout/Field'
import OrderRecap from '../components/checkout/OrderRecap'
import ShippingMethodSelector from '../components/cart/ShippingMethodSelector'
import { BOX, CARD, FOCUS, H2, LABEL, SOLID } from '../components/cart/tokens'
import { useAccount } from '../context/AccountContext'
import { useCart } from '../context/CartContext'
import { computeTotals, findShippingMethod, shippingMethodsFor } from '../lib/cartService'
import { blocageCommande } from '../lib/checkoutGuards'
import { PROMO_CODES } from '../data/cartConfig'
import {
  completerContact,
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
  const { account, etat } = useAccount()
  const { lines, count, subtotal, options, hasOutOfStock, eligibleSubtotal, cartRules } = useCart()
  const [data, setData] = useState<CheckoutData>(initialCheckout)
  /** Les erreurs ne s’affichent qu’après une tentative de validation. */
  const [submitted, setSubmitted] = useState(false)
  const errorSummary = useRef<HTMLDivElement>(null)

  useEffect(() => {
    writeCheckout(data)
  }, [data])

  // Ce que le compte sait déjà remplit les champs encore vides.
  //
  // Seulement les champs vides : la cliente peut vouloir se faire livrer au
  // nom d'une autre personne, ou donner le numéro de celle qui recevra le
  // colis. Écraser sa saisie parce que le serveur a fini par répondre serait
  // la contredire à retardement.
  //
  // L'effet attend `account` plutôt que de lire au premier rendu : la session
  // est vérifiée auprès du serveur, et au premier rendu la réponse n'est pas
  // là. C'est précisément ce décalage qui laissait un formulaire vide devant
  // une cliente connectée.
  useEffect(() => {
    if (!account) return
    setData((prev) => {
      const contact = completerContact(prev.contact, account)
      // `completerContact` rend l'objet reçu tel quel quand rien ne change :
      // sans cette comparaison, chaque passage relancerait l'écriture dans le
      // stockage et le rendu.
      return contact === prev.contact ? prev : { ...prev, contact }
    })
  }, [account])

  // Un panier vide n’a pas d’étape de livraison : on ne laisse pas la cliente
  // remplir une adresse pour une commande qui n’existe pas.
  useEffect(() => {
    if (lines.length === 0) navigate(ROUTES.cart, { replace: true })
  }, [lines.length, navigate])

  const method = findShippingMethod(options.country, options.shipping)
  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice })
  const blocage = blocageCommande({ lignes: lines.length, articles: count, hasOutOfStock, totals })

  const errors = useMemo<FieldErrors>(
    () => validateShippingStep(data, options.country, options.shipping, method?.pickup),
    [data, options.country, options.shipping, method?.pickup],
  )
  const shown: FieldErrors = submitted ? errors : {}
  const stepHasError = submitted && (hasErrors(errors) || Boolean(blocage))

  const setContact = (patch: Partial<CheckoutData['contact']>) =>
    setData((prev) => ({ ...prev, contact: { ...prev.contact, ...patch } }))
  const setShippingAddress = (patch: Partial<CheckoutAddress>) =>
    setData((prev) => ({ ...prev, shippingAddress: { ...prev.shippingAddress, ...patch } }))
  const setBillingAddress = (patch: Partial<CheckoutAddress>) =>
    setData((prev) => ({ ...prev, billingAddress: { ...prev.billingAddress, ...patch } }))

  function submit() {
    setSubmitted(true)
    if (hasErrors(errors) || blocage) {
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
    <CheckoutShell step={2} errorStep={stepHasError ? 2 : undefined} back={ROUTES.cart} backLabel="Retour au panier">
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
            {/* Proposer de se connecter à quelqu'un qui l'est déjà donne le
                sentiment de n'avoir pas été reconnue. Tant que le serveur n'a
                pas répondu (`inconnu`), on n'affiche ni l'une ni l'autre
                phrase : elle changerait sous les yeux de la cliente. */}
            {etat === 'deconnectee' && (
              <p className="mt-2 text-[14px] leading-relaxed text-texte-gris">
                Déjà cliente ?{' '}
                <Link to={ROUTES.login} className={`text-black underline underline-offset-4 ${FOCUS}`}>
                  Connectez-vous
                </Link>{' '}
                pour retrouver vos informations.
              </p>
            )}
            {etat === 'connectee' && account && (
              <p className="mt-2 text-[14px] leading-relaxed text-texte-gris">
                Connectée en tant que <span className="text-black">{account.email}</span>. Vous pouvez modifier ces
                informations pour cette commande.
              </p>
            )}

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
                  label="Ville ou commune"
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
                <div className="mt-5 border-t border-[#f5f5f6] pt-6">
                  <p className={LABEL}>Adresse de facturation</p>
                  <div className="mt-4 grid gap-5 sm:grid-cols-2">
                    <Field
                      label="Adresse"
                      wide
                      value={data.billingAddress.address}
                      onChange={(e) => setBillingAddress({ address: e.target.value })}
                    />
                    <Field
                      label="Ville ou commune"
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
            <div className="mt-5">
              <p className={LABEL}>Pays de livraison</p>
              <p className="mt-3 text-[13px] text-black">Côte d’Ivoire</p>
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
                <button type="button" onClick={submit} disabled={blocage !== null} className={`${SOLID} ${FOCUS}`}>
                  Continuer vers le paiement
                </button>
                {blocage && (
                  <p role="alert" className="mt-3 text-[13px] leading-snug text-black">
                    {blocage.message}{' '}
                    <Link to={ROUTES.cart} className="underline underline-offset-4">
                      Revenir au panier
                    </Link>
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

