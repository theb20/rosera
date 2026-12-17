import { formatPrice } from '../../config'
import { paymentMethodsFor, type PaymentMethod } from '../../data/paymentMethods'
import type { CountryCode } from '../../data/cartConfig'
import { FOCUS, RADIO } from '../cart/tokens'

/**
 * Choix du moyen de paiement.
 *
 * Chaque mode dit ce qui se passera après la validation — demande sur le
 * téléphone, redirection, règlement au livreur. C’est l’information qui
 * manque le plus souvent à cette étape, et celle qui décide : personne ne
 * clique sur « Payer » sans savoir où il atterrit.
 *
 * Aucun champ bancaire ici, par construction : les coordonnées de carte se
 * saisissent chez le prestataire, sur sa page, jamais sur la nôtre.
 */
export default function PaymentPicker({
  country,
  shippingId,
  value,
  onChange,
  error,
}: {
  country: CountryCode
  shippingId: string | null
  value: string | null
  onChange: (id: string) => void
  error?: string
}) {
  const methods: PaymentMethod[] = paymentMethodsFor(country, shippingId)

  return (
    <fieldset>
      <legend className="sr-only">Moyen de paiement</legend>
      <div className="mt-2 flex flex-col">
        {methods.length === 0 ? (
          <p role="status" className="border-t border-[#e6e6e6] py-4 text-[13px] leading-relaxed text-texte-gris">
            Les moyens de paiement sont actuellement disponibles uniquement pour les commandes en Côte d’Ivoire.
            Revenez à l’étape Livraison pour modifier le pays.
          </p>
        ) : methods.map((method) => {
          const id = `paiement-${method.id}`
          const active = value === method.id
          return (
            <label
              key={method.id}
              htmlFor={id}
              className={`flex cursor-pointer items-start gap-3 border-t border-[#e6e6e6] py-4 first:border-t-0 ${FOCUS}`}
            >
              <input
                id={id}
                type="radio"
                name="paiement"
                value={method.id}
                checked={active}
                onChange={() => onChange(method.id)}
                className={`${RADIO} mt-0.5`}
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="text-[14px] font-medium text-black">{method.label}</span>
                  {method.fee > 0 && (
                    <span className="text-[13px] text-texte-gris">+ {formatPrice(method.fee)} de frais</span>
                  )}
                </span>
                <span className="mt-1 block text-[13px] leading-snug text-texte-gris">{method.detail}</span>
              </span>
            </label>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-black">
          {error}
        </p>
      )}
    </fieldset>
  )
}
