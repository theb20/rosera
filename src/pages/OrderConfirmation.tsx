import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { Check, Package, Phone } from 'lucide-react'
import Seo from '../components/Seo'
import Logo from '../components/Logo'
import { CARD, FOCUS, GHOST, H2, LABEL, SOLID } from '../components/cart/tokens'
import { SHOP, formatPrice } from '../config'
import { formatDeliveryWindow } from '../lib/cartService'
import { fetchOrder, findOrder, getOrderAccessToken, STATUS_LABEL, type Order } from '../lib/orders'
import { clearCheckout } from '../lib/checkout'
import PaiementEnLigne from '../components/order/PaiementEnLigne'
import { ROUTES } from '../routes'

/**
 * Confirmation de commande.
 *
 * Elle répond à trois questions, dans cet ordre : est-ce passé, que se
 * passe-t-il ensuite, et qu’ai-je commandé. Le numéro est en tête parce que
 * c’est la seule chose à noter ; la suite du parcours est dite en clair,
 * étape par étape, plutôt que promise par une icône.
 */
export default function OrderConfirmation() {
  const [params] = useSearchParams()
  const location = useLocation()
  const number = params.get('commande')
  const [order, setOrder] = useState<Order | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  // Le jeton sert aussi à payer, donc il est tenu dans l'état et pas
  // seulement lu dans l'effet.
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const state = location.state as { order?: Order; accessToken?: string; storageWarning?: boolean } | null

  useEffect(() => {
    let active = true
    const cached = number ? findOrder(number) : null
    setOrder(state?.order ?? cached)
    setLoaded(true)
    clearCheckout()
    const accessToken = state?.accessToken ?? (number ? getOrderAccessToken(number) : null)
    setAccessToken(accessToken)
    if (number && accessToken) {
      fetchOrder(number, accessToken)
        .then((fresh) => {
          if (active) setOrder(fresh)
        })
        .catch((cause: unknown) => {
          if (active) setRefreshError(cause instanceof Error ? cause.message : 'Le suivi serveur est indisponible.')
        })
    }
    return () => {
      active = false
    }
  }, [number, state?.order, state?.accessToken])

  const window = useMemo(() => {
    if (!order?.deliveryWindow) return ''
    const [start, end] = order.deliveryWindow
    return formatDeliveryWindow([new Date(start), new Date(end)])
  }, [order])

  if (!loaded) return <div className="min-h-[60vh] bg-page-gris" aria-busy="true" />

  if (!order) {
    return (
      <Frame>
        <section className={`${CARD} text-center`}>
          <h1 className={H2}>Cette commande est introuvable</h1>
          <p className="mx-auto mt-3 max-w-[460px] text-[15px] leading-relaxed text-texte-gris">
            La commande n’est pas disponible sur cet appareil. Conservez le numéro communiqué après sa création.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to={`${ROUTES.account}?onglet=commandes`} className={`${GHOST} ${FOCUS}`}>
              Mes commandes
            </Link>
            <Link to={ROUTES.catalog} className={`${GHOST} ${FOCUS}`}>
              Retour à la boutique
            </Link>
          </div>
        </section>
      </Frame>
    )
  }

  const placed = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(
    new Date(order.placedAt),
  )

  return (
    <Frame>
      <Seo
        title={`Commande ${order.number}`}
        description="Votre commande est enregistrée."
        path={ROUTES.orderConfirmation}
        noindex
      />

      <section aria-labelledby="merci" className={CARD}>
        <span aria-hidden="true" className="grid h-[44px] w-[44px] place-items-center rounded-full bg-black">
          <Check size={22} strokeWidth={2.2} className="text-white" />
        </span>
        <h1 id="merci" className="mt-5 text-[26px] font-bold leading-tight text-black">
          Merci {order.contact.firstName.trim() || ''}, votre commande est enregistrée.
        </h1>
        <p className="mt-3 max-w-[560px] text-[15px] leading-relaxed text-texte-gris">
          Aucun e-mail automatique n’est configuré. Conservez le numéro ci-dessous ; le règlement et les détails de
          livraison ne sont pas encore confirmés.
        </p>

        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-5 border-t border-[#f5f5f6] pt-6">
          <div>
            <dt className={LABEL}>Numéro</dt>
            <dd className="mt-1.5 text-[17px] font-bold tracking-[.04em] text-black">{order.number}</dd>
          </div>
          <div>
            <dt className={LABEL}>Passée le</dt>
            <dd className="mt-1.5 text-[15px] text-black">{placed}</dd>
          </div>
          <div>
            <dt className={LABEL}>
              {order.pricingStatus === 'awaiting_confirmation' ? 'Sous-total provisoire' : 'Montant'}
            </dt>
            <dd className="mt-1.5 text-[15px] font-bold text-black">{formatPrice(order.totals.total)}</dd>
          </div>
          <div>
            <dt className={LABEL}>État</dt>
            <dd className="mt-1.5 text-[15px] text-black">{STATUS_LABEL[order.status]}</dd>
          </div>
        </dl>
      </section>
      {order.pricingStatus === 'awaiting_confirmation' && (
        <p className="mt-5 rounded-lg border border-[#ebebee] bg-[#f7f5f3] px-5 py-4 text-[13px] leading-relaxed text-texte-gris">
          Seul le prix des produits a été calculé par le serveur. Les frais de livraison, éventuelles promotions et
          modalités de règlement restent à confirmer. Aucun paiement n’a été encaissé.
        </p>
      )}
      <PaiementEnLigne order={order} accessToken={accessToken} />
      {(state?.storageWarning || refreshError) && (
        <p role="status" className="mt-5 rounded-lg border border-[#ebebee] bg-[#f7f5f3] px-5 py-4 text-[13px] leading-relaxed text-texte-gris">
          {refreshError
            ? `La commande est enregistrée, mais son actualisation depuis le serveur a échoué : ${refreshError}`
            : 'La commande est enregistrée sur le serveur, mais ce navigateur n’a pas pu mémoriser les informations nécessaires pour la retrouver plus tard.'}
        </p>
      )}

      <section aria-labelledby="suite" className={`${CARD} mt-5`}>
        <h2 id="suite" className={H2}>
          Et maintenant ?
        </h2>
        <ol className="mt-6 flex flex-col gap-6">
          <Step icon={<Phone size={16} strokeWidth={1.8} />} title={titreReglement(order)}>
            {texteReglement(order)}
          </Step>
          <Step icon={<Package size={16} strokeWidth={1.8} />} title="Livraison à confirmer">
            La demande ne réserve pas encore le stock. {order.shippingMethod?.label ?? 'Livraison'} · détails et frais à confirmer
            {window ? ` · estimée ${window}` : ''}
            {order.shippingAddress
              ? ` · ${order.shippingAddress.address}, ${order.shippingAddress.city}`
              : ''}
          </Step>
        </ol>
      </section>

      <section aria-labelledby="detail" className={`${CARD} mt-5`}>
        <h2 id="detail" className={H2}>
          Détail
        </h2>
        <ul className="mt-5 flex flex-col gap-4 border-b border-[#f5f5f6] pb-5">
          {order.items.map((item, index) => (
            <li key={`${item.productId}-${index}`} className="flex items-baseline justify-between gap-4">
              <span className="min-w-0">
                <span className="block text-[12px] uppercase tracking-grotesk text-black">{item.brand}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-texte-gris">
                  {item.name}
                  {item.variantLabel ? ` · ${item.variantLabel}` : ''} · ×{item.qty}
                </span>
              </span>
              <span className="shrink-0 text-[13px] font-medium text-black">
                {formatPrice(item.unitPrice * item.qty)}
              </span>
            </li>
          ))}
        </ul>

        <dl className="mt-5 flex flex-col gap-3 text-[15px]">
          <Row label="Sous-total" value={formatPrice(order.totals.subtotal)} />
          {order.totals.discount > 0 && (
            <Row label={`Remise · ${order.promo ?? ''}`} value={`− ${formatPrice(order.totals.discount)}`} />
          )}
          <Row
            label="Livraison"
            value={
              order.pricingStatus === 'awaiting_confirmation'
                ? 'À confirmer'
                : order.totals.shipping === 0 ? 'Offerte' : formatPrice(order.totals.shipping)
            }
          />
          {order.totals.fee > 0 && <Row label="Frais de paiement" value={formatPrice(order.totals.fee)} />}
        </dl>
        <div className="mt-5 flex items-baseline justify-between border-t border-[#f5f5f6] pt-5">
          <p className="text-[17px] font-bold text-black">
            {order.pricingStatus === 'awaiting_confirmation' ? 'Sous-total provisoire' : 'Total'}
          </p>
          <p className="text-[20px] font-bold text-black">{formatPrice(order.totals.total)}</p>
        </div>
      </section>

      <div className="mt-5 flex flex-wrap gap-3">
        <Link to={ROUTES.catalog} className={`${SOLID} sm:w-auto ${FOCUS}`}>
          Continuer mes achats
        </Link>
        <Link to={`${ROUTES.account}?onglet=commandes`} className={`${GHOST} ${FOCUS}`}>
          Voir mes commandes
        </Link>
      </div>
    </Frame>
  )
}

/**
 * Ce que l’on dit du règlement dépend de l’état réel de la commande.
 *
 * Avant l’arrivée de GeniusPay, cette page affirmait qu’aucun prestataire
 * n’était branché. La phrase est devenue fausse pour une commande dont le
 * prix est arrêté, et une page qui ment sur l’argent est pire qu’une page
 * muette.
 */
function titreReglement(order: Order): string {
  if (order.paymentStatus === 'paid') return 'Paiement reçu'
  if (order.paymentStatus === 'refunded') return 'Commande remboursée'
  if (order.paymentMethod?.id === 'especes') return 'Règlement à la livraison'
  if (order.pricingStatus === 'confirmed') return 'Règlement attendu'
  return 'Règlement à confirmer'
}

function texteReglement(order: Order): string {
  const moyen = order.paymentMethod ? ` (${order.paymentMethod.label})` : ''
  if (order.paymentStatus === 'paid') {
    return 'Votre règlement a été vérifié auprès du prestataire et inscrit au registre de la boutique.'
  }
  if (order.paymentStatus === 'refunded') {
    return 'Le montant réglé vous a été rendu. Le délai de réception dépend de votre moyen de paiement.'
  }
  if (order.paymentMethod?.id === 'especes') {
    return 'Vous réglerez en espèces au livreur. Prévoyez l’appoint ; rien n’est prélevé en ligne.'
  }
  if (order.pricingStatus === 'confirmed') {
    return `Le prix est arrêté${moyen} : vous pouvez régler en ligne depuis cette page. Rien n’a encore été prélevé.`
  }
  return `Le moyen demandé${moyen} sera utilisé une fois le prix arrêté par la boutique. Rien n’est prélevé pour l’instant.`
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-page-gris font-grotesk">
      <header className="border-b border-[#f5f5f6] bg-white">
        <div className="mx-auto w-full max-w-[1320px] px-5 py-5 md:px-8">
          <Link to={ROUTES.home} aria-label="Retour à l’accueil" className={`inline-flex ${FOCUS}`}>
            <Logo variant="wordmark" tone="rose" size={34} asLink={true} />
          </Link>
        </div>
      </header>
      <div className="mx-auto w-full max-w-[760px] px-5 pb-20 pt-8 md:px-8">{children}</div>
    </div>
  )
}

function Step({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-4">
      <span aria-hidden="true" className="mt-0.5 grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-carte-gris text-black">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[14px] font-medium text-black">{title}</span>
        <span className="mt-1 block text-[14px] leading-relaxed text-texte-gris">{children}</span>
      </span>
    </li>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-texte-gris">{label}</dt>
      <dd className="font-medium text-black">{value}</dd>
    </div>
  )
}
