import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import EditorialPage from '../components/editorial/EditorialPage'
import TurnstileWidget from '../components/TurnstileWidget'
import { getOrderAccessToken, lookupOrder, requestOrderReturn, STATUS_LABEL, type Order, type OrderReturnReason } from '../lib/orders'
import { formatDeliveryWindow } from '../lib/cartService'
import { formatPrice } from '../config'
import { ROUTES } from '../routes'
import { useTurnstile } from '../lib/useTurnstile'

const RETURN_REASONS: OrderReturnReason[] = [
  'produit-endommage',
  'article-manquant',
  'erreur-de-commande',
  'ne-convient-pas',
  'autre',
]

function isOrderReturnReason(value: string): value is OrderReturnReason {
  return RETURN_REASONS.some((reason) => reason === value)
}

/**
 * Suivi d’une commande par son numéro.
 *
 * La recherche exige le numéro et une coordonnée fournie lors de la commande.
 * La réponse publique ne contient ni adresse ni coordonnées personnelles.
 */
export default function TrackOrder() {
  const [number, setNumber] = useState('')
  const [contact, setContact] = useState('')
  const [searched, setSearched] = useState(false)
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [returnReason, setReturnReason] = useState<OrderReturnReason>('produit-endommage')
  const [returnMessage, setReturnMessage] = useState('')
  const [returnLoading, setReturnLoading] = useState(false)
  const [returnError, setReturnError] = useState('')
  const [returnNotice, setReturnNotice] = useState('')
  const trackingTurnstile = useTurnstile()
  const returnTurnstile = useTurnstile()

  async function submitReturn(event: FormEvent) {
    event.preventDefault()
    if (!order) return
    const token = getOrderAccessToken(order.number)
    if (!token) {
      setReturnError('Le jeton privé de cette commande est introuvable sur cet appareil.')
      return
    }
    if (!returnTurnstile.token) {
      setReturnError('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setReturnLoading(true)
    setReturnError('')
    setReturnNotice('')
    try {
      const request = await requestOrderReturn(order.number, token, returnReason, returnMessage, returnTurnstile.token)
      setReturnNotice(`Votre demande ${request.id} est enregistrée pour examen. Aucun remboursement n’est déclenché automatiquement.`)
      setReturnMessage('')
    } catch (cause) {
      setReturnError(cause instanceof Error ? cause.message : 'La demande de retour n’a pas pu être enregistrée.')
    } finally {
      setReturnLoading(false)
      returnTurnstile.reset()
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!trackingTurnstile.token) {
      setError('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setLoading(true)
    setError('')
    setSearched(true)
    const normalized = number.trim().toUpperCase()
    try {
      setOrder(await lookupOrder(normalized, contact.trim(), trackingTurnstile.token))
    } catch (cause) {
      setOrder(null)
      if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
        setError('Aucune commande ne correspond à ce numéro et à ces coordonnées.')
      } else {
        setError(cause instanceof Error ? cause.message : 'Le suivi de la commande est indisponible.')
      }
    } finally {
      setLoading(false)
      trackingTurnstile.reset()
    }
  }

  return (
    <EditorialPage
      title="Suivre une commande"
      description="Retrouvez l’état de votre commande à partir de son numéro."
      path={ROUTES.trackOrder}
      /* Réservée à une cliente identifiée : la page n'a aucun contenu à
         proposer à une visiteuse venue d'une recherche. Elle reste explorable
         — sinon ce `noindex` ne serait jamais lu, et l'adresse resterait
         listée dans les résultats, sans titre ni résumé. */
      noindex
      intro={
        <p>
          Saisissez le numéro de commande et l’e-mail ou le téléphone utilisés lors de l’achat. Le suivi transporteur
          n’est pas encore connecté.
        </p>
      }
    >
      <form onSubmit={submit} className="flex flex-wrap items-end gap-4">
        <div className="min-w-[260px] flex-1">
          <label htmlFor="suivi-numero" className="mb-2 block text-[12px] text-[#6b6b73]">
            Numéro de commande
          </label>
          <input
            id="suivi-numero"
            value={number}
            onChange={(e) => {
              setNumber(e.target.value)
              setSearched(false)
              setError('')
              setOrder(null)
            }}
            placeholder="RO-20261215-ABCD"
            autoComplete="off"
            className="h-12 w-full bg-[#f7f5f3] px-4 text-sm uppercase tracking-[.08em] text-[#111113] outline-none placeholder:normal-case placeholder:tracking-normal placeholder:text-[#d9d9de] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#6b6b73]"
          />
        </div>
        <div className="min-w-[260px] flex-1">
          <label htmlFor="suivi-contact" className="mb-2 block text-[12px] text-[#6b6b73]">
            E-mail ou téléphone utilisé lors de la commande
          </label>
          <input
            id="suivi-contact"
            type="text"
            required
            autoComplete="off"
            value={contact}
            onChange={(e) => {
              setContact(e.target.value)
              setSearched(false)
              setError('')
              setOrder(null)
            }}
            placeholder="vous@exemple.com ou +225 07 00 00 00 00"
            className="h-12 w-full bg-[#f7f5f3] px-4 text-sm text-[#111113] outline-none placeholder:text-[#d9d9de] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#6b6b73]"
          />
        </div>
        <div className="w-full">
          <TurnstileWidget action="order_tracking" onToken={trackingTurnstile.setToken} resetKey={trackingTurnstile.resetKey} />
        </div>
        <button
          type="submit"
          disabled={loading || !trackingTurnstile.token || !number.trim() || !contact.trim()}
          className="inline-flex min-h-[48px] items-center justify-center bg-[#111113] px-8 text-[10px] uppercase tracking-[.2em] text-white transition-colors hover:bg-[#2a2a2e]"
        >
          {loading ? 'Recherche…' : 'Rechercher'}
        </button>
      </form>

      {searched && !order && (
        <div role="status" className="mt-10 text-sm leading-[1.9] text-[#2a2a2e]">
          <p className="text-[#111113]">{error || 'Aucune commande ne correspond à ces informations.'}</p>
          <p className="mt-3">Vérifiez le numéro ainsi que l’e-mail ou le téléphone saisis lors de la commande.</p>
        </div>
      )}

      {order && (
        <div className="mt-10">
          <p className="text-[12px] uppercase tracking-[.18em] text-[#111113]">{order.number}</p>
          <p className="mt-3 text-sm leading-[1.9] text-[#2a2a2e]">
            {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(new Date(order.placedAt))} ·{' '}
            {STATUS_LABEL[order.status]} ·{' '}
            {order.pricingStatus === 'awaiting_confirmation' ? 'sous-total provisoire ' : ''}
            {formatPrice(order.totals.total)}
          </p>
          {error && <p role="status" className="mt-2 text-sm text-[#2a2a2e]">Affichage de la dernière version enregistrée : {error}</p>}

          {order.shippingMethod && (
            <p className="mt-2 text-sm leading-[1.9] text-[#2a2a2e]">
              {order.shippingMethod.label}
              {order.deliveryWindow
                ? ` · livraison estimée ${formatDeliveryWindow([
                    new Date(order.deliveryWindow[0]),
                    new Date(order.deliveryWindow[1]),
                  ])}`
                : ''}
            </p>
          )}

          <ul className="mt-6 flex flex-col gap-1.5">
            {order.items.map((item, index) => (
              <li key={`${item.productId}-${index}`} className="text-sm text-[#6b6b73]">
                {item.brand} — {item.name}
                {item.variantLabel ? ` · ${item.variantLabel}` : ''} · ×{item.qty}
              </li>
            ))}
          </ul>
          {order.status === 'livree' && (
            <section className="mt-10 border-t border-[#f5f5f6] pt-8" aria-labelledby="retour-titre">
              <h2 id="retour-titre" className="text-[17px] font-medium text-[#111113]">Demander un retour</h2>
              <p className="mt-2 text-sm leading-[1.8] text-[#2a2a2e]">
                Une fois votre demande enregistrée, l’équipe l’examinera dans le back-office. Cette démarche ne confirme pas un remboursement.
              </p>
              {returnError && <p role="alert" className="mt-4 text-sm text-[#b11c47]">{returnError}</p>}
              {returnNotice ? (
                <p role="status" className="mt-4 text-sm text-[#111113]">{returnNotice}</p>
              ) : getOrderAccessToken(order.number) ? (
                <form onSubmit={submitReturn} className="mt-5 grid gap-4">
                  <label className="grid gap-2 text-[12px] text-[#2a2a2e]">
                    Motif
                    <select
                      value={returnReason}
                      onChange={(event) => {
                        if (isOrderReturnReason(event.target.value)) setReturnReason(event.target.value)
                      }}
                      className="h-12 border border-[#d9d9de] bg-white px-4 text-sm text-[#111113]"
                    >
                      <option value="produit-endommage">Produit endommagé</option>
                      <option value="article-manquant">Article manquant</option>
                      <option value="erreur-de-commande">Erreur de commande</option>
                      <option value="ne-convient-pas">Le produit ne convient pas</option>
                      <option value="autre">Autre motif</option>
                    </select>
                  </label>
                  <label className="grid gap-2 text-[12px] text-[#2a2a2e]">
                    Précisions (facultatif)
                    <textarea
                      maxLength={2000}
                      rows={4}
                      value={returnMessage}
                      onChange={(event) => setReturnMessage(event.target.value)}
                      className="border border-[#d9d9de] bg-white p-4 text-sm text-[#111113]"
                    />
                  </label>
                  <TurnstileWidget action="order_return" onToken={returnTurnstile.setToken} resetKey={returnTurnstile.resetKey} />
                  <button
                    type="submit"
                    disabled={returnLoading || !returnTurnstile.token}
                    className="inline-flex min-h-[48px] w-fit items-center justify-center bg-[#111113] px-8 text-[10px] uppercase tracking-[.2em] text-white disabled:opacity-50"
                  >
                    {returnLoading ? 'Envoi…' : 'Enregistrer la demande'}
                  </button>
                </form>
              ) : (
                <p role="note" className="mt-4 text-sm text-[#2a2a2e]">
                  Pour protéger cette commande, une demande de retour doit être faite depuis l’appareil qui possède son jeton privé.
                </p>
              )}
            </section>
          )}
        </div>
      )}

      <p className="mt-14 text-sm leading-[1.9] text-[#2a2a2e]">
        Une question sur une commande en cours ?{' '}
        <Link to={ROUTES.contact} className="text-[#111113] underline underline-offset-4">
          Écrivez-nous
        </Link>{' '}
        en indiquant son numéro.
      </p>
    </EditorialPage>
  )
}
