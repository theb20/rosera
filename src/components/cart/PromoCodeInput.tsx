import { useState, type FormEvent } from 'react'
import { useCart } from '../../context/CartContext'
import { validatePromo } from '../../lib/cartService'
import { promoContext } from '../../lib/orders'
import { PROMO_CODES } from '../../data/cartConfig'
import { FIELD, FOCUS, LINK } from './tokens'

/**
 * Saisie d’un code promotionnel.
 *
 * La validation vient du service de calcul : c’est la même fonction qui
 * accepte le code ici et qui applique la remise au total, donc aucun écart
 * possible entre ce que l’écran annonce et ce qui sera facturé. Les refus
 * sont dits précisément — inconnu, expiré, montant minimum — car un « code
 * invalide » laisse la cliente sans rien à faire.
 *
 * `subtotal` est le sous-total des articles **éligibles** : un panier qui
 * ne contient que des coffrets exclus se voit refuser le code tout de
 * suite, au lieu de l’accepter et de retirer zéro franc.
 */
export default function PromoCodeInput({ subtotal }: { subtotal: number }) {
  const { options, setPromo } = useCart()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')

  const applied = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const result = validatePromo(draft, subtotal, new Date(), promoContext())
    if (!result.ok || !result.promo) {
      setError(result.message ?? 'Ce code n’est pas reconnu.')
      return
    }
    setError('')
    setDraft('')
    setPromo(result.promo.code)
  }

  if (applied) {
    return (
      <div className="flex items-start justify-between gap-4">
        <p className="text-[14px] text-black">
          <span className="font-medium uppercase tracking-grotesk">{applied.code}</span>
          <span className="mt-1 block text-[13px] text-texte-gris">{applied.label}</span>
        </p>
        <button type="button" onClick={() => setPromo(null)} className={`min-h-[44px] ${LINK} ${FOCUS}`}>
          Retirer
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor="code-promo" className="mb-2 block text-[13px] text-texte-gris">
        Code promotionnel
      </label>
      <div className="flex gap-2">
        <input
          id="code-promo"
          type="text"
          value={draft}
          onChange={(event) => { setDraft(event.target.value); setError('') }}
          placeholder="Votre code"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'promo-erreur' : undefined}
          className={`${FIELD} ${FOCUS} flex-1`}
        />
        <button
          type="submit"
          disabled={draft.trim() === ''}
          className={`min-h-[48px] shrink-0 rounded-[5px] bg-black px-6 text-[14px] font-bold text-white transition-opacity duration-150 hover:opacity-80 disabled:opacity-30 ${FOCUS}`}
        >
          Appliquer
        </button>
      </div>
      {error ? (
        <p id="promo-erreur" role="alert" className="mt-2 text-[12px] text-black">
          {error}
        </p>
      ) : (
        <p className="mt-2 text-[12px] text-texte-gris">
          Un seul code par commande. Certains articles en sont exclus.
        </p>
      )}
    </form>
  )
}
