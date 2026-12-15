import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import EditorialPage from '../components/editorial/EditorialPage'
import { findOrder, STATUS_LABEL, type Order } from '../lib/orders'
import { formatDeliveryWindow } from '../lib/cartService'
import { formatPrice } from '../config'
import { ROUTES } from '../routes'

/**
 * Suivi d’une commande par son numéro.
 *
 * La recherche porte sur les commandes de ce navigateur. C’est tout ce qui
 * est possible aujourd’hui, et la page le dit : annoncer un suivi
 * d’expédition sans transporteur branché serait la promesse la plus
 * décevante du site, puisqu’on y vient précisément quand on s’inquiète.
 *
 * ⚠️ À brancher : remplacer `findOrder` par l’appel au service de commandes,
 * qui acceptera un numéro et un e-mail pour vérifier que le demandeur est
 * bien le destinataire.
 */
export default function TrackOrder() {
  const [number, setNumber] = useState('')
  const [searched, setSearched] = useState(false)
  const [order, setOrder] = useState<Order | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    setOrder(findOrder(number.trim().toUpperCase()))
    setSearched(true)
  }

  return (
    <EditorialPage
      title="Suivre une commande"
      description="Retrouvez l’état de votre commande à partir de son numéro."
      path={ROUTES.trackOrder}
      intro={
        <p>
          Saisissez le numéro reçu à la validation de votre commande. Il se présente sous la forme
          RO-AAAAMMJJ-XXXX et figure dans l’e-mail de confirmation.
        </p>
      }
    >
      <form onSubmit={submit} className="flex flex-wrap items-end gap-4">
        <div className="min-w-[260px] flex-1">
          <label htmlFor="suivi-numero" className="mb-2 block text-[12px] text-[#8f8a80]">
            Numéro de commande
          </label>
          <input
            id="suivi-numero"
            value={number}
            onChange={(e) => {
              setNumber(e.target.value)
              setSearched(false)
            }}
            placeholder="RO-20261215-ABCD"
            autoComplete="off"
            className="h-12 w-full bg-[#f5f2ec] px-4 text-sm uppercase tracking-[.08em] text-[#2e2e33] outline-none placeholder:normal-case placeholder:tracking-normal placeholder:text-[#b5b0a6] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#a68d68]"
          />
        </div>
        <button
          type="submit"
          className="inline-flex min-h-[48px] items-center justify-center bg-[#1b1b1f] px-8 text-[10px] uppercase tracking-[.2em] text-white transition-colors hover:bg-[#3c3c44]"
        >
          Rechercher
        </button>
      </form>

      {searched && !order && (
        <div role="status" className="mt-10 text-sm leading-[1.9] text-[#6f6a62]">
          <p className="text-[#2e2e33]">Aucune commande ne porte ce numéro.</p>
          <p className="mt-3">
            Vérifiez la saisie, ou retrouvez vos commandes dans{' '}
            <Link to={`${ROUTES.account}?onglet=commandes`} className="text-[#2e2e33] underline underline-offset-4">
              votre espace compte
            </Link>
            . Une commande passée depuis un autre appareil n’apparaît pas ici tant que les comptes ne sont pas
            reliés.
          </p>
        </div>
      )}

      {order && (
        <div className="mt-10">
          <p className="text-[12px] uppercase tracking-[.18em] text-[#2e2e33]">{order.number}</p>
          <p className="mt-3 text-sm leading-[1.9] text-[#6f6a62]">
            {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(new Date(order.placedAt))} ·{' '}
            {STATUS_LABEL[order.status]} · {formatPrice(order.totals.total)}
          </p>

          {order.shippingMethod && (
            <p className="mt-2 text-sm leading-[1.9] text-[#6f6a62]">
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
              <li key={`${item.productId}-${index}`} className="text-sm text-[#8f8a80]">
                {item.brand} — {item.name}
                {item.variantLabel ? ` · ${item.variantLabel}` : ''} · ×{item.qty}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-14 text-sm leading-[1.9] text-[#6f6a62]">
        Une question sur une commande en cours ?{' '}
        <Link to={`${ROUTES.help}#contact`} className="text-[#2e2e33] underline underline-offset-4">
          Écrivez-nous
        </Link>{' '}
        en indiquant son numéro.
      </p>
    </EditorialPage>
  )
}
