import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Seo from '../components/Seo'
import CartItemRow from '../components/cart/CartItemRow'
import CartTabs from '../components/cart/CartTabs'
import CheckoutBar from '../components/cart/CheckoutBar'
import CheckoutStepper from '../components/cart/CheckoutStepper'
import Collapsible from '../components/cart/Collapsible'
import CrossSellCarousel from '../components/cart/CrossSellCarousel'
import EmptyCart from '../components/cart/EmptyCart'
import FavoritesGrid from '../components/cart/FavoritesGrid'
import FloatingTools from '../components/cart/FloatingTools'
import GiftCardInput from '../components/cart/GiftCardInput'
import GiftOptions from '../components/cart/GiftOptions'
import InfoNotice from '../components/cart/InfoNotice'
import LoyaltyCard from '../components/cart/LoyaltyCard'
import PromoBanner from '../components/cart/PromoBanner'
import PromoCodeInput from '../components/cart/PromoCodeInput'
import SamplesPicker from '../components/cart/SamplesPicker'
import ShippingMethodSelector from '../components/cart/ShippingMethodSelector'
import SummaryCard from '../components/cart/SummaryCard'
import UndoToast from '../components/cart/UndoToast'
import { CARD, FOCUS, H2 } from '../components/cart/tokens'
import { useCart } from '../context/CartContext'
import { getCatalogProducts, PRODUCTS, type Product } from '../data/products'
import { PROMO_CODES } from '../data/cartConfig'
import { computeTotals, findShippingMethod } from '../lib/cartService'
import { track } from '../lib/analytics'
import { useFavorites } from '../lib/favorites'
import { readProfile } from '../lib/profile'
import { readRecents } from '../lib/recentlyViewed'
import { ROUTES } from '../routes'

const SUGGESTIONS_ID = 'suggestions'
const AIDE_ID = 'aide'

/**
 * Page panier.
 *
 * Deux colonnes sur grand écran : les articles à gauche, les décisions à
 * droite — fidélité, code promo, récapitulatif — chacune dans sa carte
 * blanche posée sur le fond gris. Sous 1024 px, tout s’empile et une barre
 * fixe rappelle le total.
 *
 * Rien n’est calculé ici : le récapitulatif et la barre du bas appellent le
 * même `computeTotals`, testé à part, et ne peuvent donc pas diverger.
 */
export default function Cart() {
  const { lines, count, subtotal, options, undoRemove, hasOutOfStock, eligibleSubtotal, cartRules, configurationError } = useCart()
  const favorites = useFavorites()
  const [params, setParams] = useSearchParams()
  const tab = params.get('vue') === 'favoris' ? 'favoris' : 'panier'

  /** Incrémenté à chaque suppression : c’est ce qui réveille le bandeau d’annulation. */
  const [removals, setRemovals] = useState(0)
  const [recents, setRecents] = useState<string[]>([])
  const [firstName, setFirstName] = useState('')

  useEffect(() => {
    setRecents(readRecents())
    setFirstName(readProfile().firstName.trim())
  }, [])

  useEffect(() => {
    track('view_cart', { count, subtotal })
    // Une seule mesure à l’ouverture : la répéter à chaque changement de
    // quantité noierait l’événement dans le bruit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const promo = options.promo ? PROMO_CODES.find((p) => p.code === options.promo) ?? null : null
  const method = findShippingMethod(options.country, options.shipping)
  const totals = computeTotals({ subtotal, eligibleSubtotal, promo, method, giftWrap: options.gift.wrap, giftWrapPrice: cartRules.giftWrapPrice })

  const inCart = useMemo(() => new Set(lines.map((l) => l.productId)), [lines])
  const movedPrices = lines.filter((l) => l.priceChanged)
  const soldOut = lines.filter((l) => l.outOfStock)

  /** Même rayon que le premier article, pour compléter la commande. */
  const complements = useMemo(() => {
    const first = lines[0]?.product
    if (!first) return []
    return getCatalogProducts().filter((p) => p.category === first.category && !inCart.has(p.id) && p.stock !== 0).slice(0, 10)
  }, [lines, inCart])

  /** Suggestions plus larges : les mieux notées des autres rayons. */
  const alsoLike = useMemo(() => {
    const categories = new Set(lines.map((l) => l.product.category))
    return [...getCatalogProducts()]
      .filter((p) => !inCart.has(p.id) && !categories.has(p.category) && p.stock !== 0)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, 10)
  }, [lines, inCart])

  const recentProducts = useMemo(
    () =>
      recents
        .map((id) => PRODUCTS.find((p) => p.id === id))
        .filter((p): p is Product => Boolean(p) && !inCart.has(p!.id))
        .slice(0, 10),
    [recents, inCart],
  )

  const header = (
    <header className="border-b border-[#f5f5f6] bg-white">
      <div className="mx-auto flex w-full flex-wrap items-center justify-between gap-5 px-5 py-5 md:px-8">
        <CartTabs
          active={tab}
          counts={{ panier: count, favoris: favorites.length }}
          onChange={(next) => setParams(next === 'favoris' ? { vue: 'favoris' } : {}, { replace: true })}
        />
        <CheckoutStepper current={1} />
      </div>
    </header>
  )

  if (tab === 'favoris') {
    return (
      <div className="min-h-screen bg-page-gris font-grotesk">
        <Seo title="Mes favoris" description="Vos produits mis de côté." path={ROUTES.cart} noindex />
        {header}
        <div className="mx-auto w-full max-w-[1320px] px-5 py-10 md:px-8">
          <FavoritesGrid />
        </div>
      </div>
    )
  }

  if (lines.length === 0) {
    return (
      <div className="min-h-screen bg-page-gris font-grotesk">
        <Seo title="Mon panier (0)" description="Votre panier est vide." path={ROUTES.cart} noindex />
        {header}
        <div className="mx-auto w-full max-w-[1320px] px-5 py-10 md:px-8">
          <EmptyCart />
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-page-gris font-grotesk">
      {/* Le panier est propre à chaque visiteur : rien à indexer. */}
      <Seo
        title={`Mon panier (${count})`}
        description="Récapitulatif de votre commande avant paiement."
        path={ROUTES.cart}
        noindex
      />
      {header}
      {configurationError && (
        <p role="alert" className="mx-auto mt-4 max-w-[1320px] px-5 text-[12px] text-[#b11c47] md:px-8">
          Les réglages du panier n’ont pas pu être chargés : {configurationError}
        </p>
      )}

      {/* pb en mobile : la barre fixe ne doit masquer ni le dernier carrousel
          ni le bloc d’aide. */}
      <div className="mx-auto w-full px-5 pb-32 pt-8 md:px-8 lg:pb-16">
        <div className="gap-[50px] lg:grid lg:grid-cols-[1fr_440px] lg:items-start">
          {/* ───────────────────────────────── colonne gauche */}
          <div className="min-w-0">
            <section aria-labelledby="panier" className={CARD}>
              <h1 id="panier" className={H2}>
                Panier
              </h1>

              {(movedPrices.length > 0 || soldOut.length > 0) && (
                <div className="mt-5 flex flex-col gap-3">
                  {movedPrices.length > 0 && (
                    <InfoNotice>
                      Le montant de votre panier a changé : le prix de{' '}
                      {movedPrices.map((l) => l.product.name).join(', ')} a été mis à jour depuis votre dernière
                      visite.
                    </InfoNotice>
                  )}
                  {soldOut.length > 0 && (
                    <InfoNotice>
                      Rupture de stock : {soldOut.map((l) => l.product.name).join(', ')}. Retirez l’article pour
                      poursuivre votre commande.
                    </InfoNotice>
                  )}
                </div>
              )}

              <ul className="mt-2">
                {lines.map((line) => (
                  <CartItemRow key={line.key} line={line} onRemoved={() => setRemovals((n) => n + 1)} />
                ))}
              </ul>
            </section>

            <div className={`${CARD} mt-5`}>
              <SamplesPicker />
            </div>

            <div className={`${CARD} mt-5`}>
              <GiftOptions />
            </div>

            <div className={`${CARD} mt-5`}>
              <ShippingMethodSelector payable={subtotal - totals.discount} />
            </div>
          </div>

          {/* ───────────────────────────────── colonne droite */}
          <aside className="mt-5 flex flex-col gap-5 lg:mt-0">
            <LoyaltyCard points={totals.points} firstName={firstName || undefined} />

            <div className={CARD}>
              <Collapsible label="Avez-vous un code promo ?" open>
                <PromoCodeInput subtotal={eligibleSubtotal} />
              </Collapsible>
              <div className="mt-6 border-t border-[#f5f5f6] pt-6">
                <Collapsible label="Carte cadeau">
                  <GiftCardInput />
                </Collapsible>
              </div>
            </div>

            <SummaryCard />
          </aside>
        </div>

        {/* ───────────────────────────────── suggestions */}
        <div id={SUGGESTIONS_ID} className={`${CARD} mt-5 flex flex-col gap-12`}>
          <CrossSellCarousel id="completez" title="Complétez votre rituel" products={complements} />
          <CrossSellCarousel id="aimerez" title="Vous aimerez aussi" products={alsoLike} />
          <CrossSellCarousel id="recemment" title="Récemment consultés" products={recentProducts} />
        </div>

        <section id={AIDE_ID} aria-labelledby="aide-titre" className={`${CARD} mt-5`}>
          <h2 id="aide-titre" className={H2}>
            Besoin d’aide ?
          </h2>
          <p className="mt-4 max-w-[620px] text-[15px] leading-[1.8] text-texte-gris">
            Retrouvez nos conditions de livraison et de retour, ou{' '}
            <Link to={ROUTES.account} className={`text-black underline underline-offset-4 ${FOCUS}`}>
              consultez votre compte
            </Link>
            .
          </p>
        </section>
      </div>

      <CheckoutBar />
      <UndoToast token={removals} onUndo={undoRemove} />
      <FloatingTools suggestionsId={SUGGESTIONS_ID} helpId={AIDE_ID} />
      {hasOutOfStock && <span className="sr-only">Un article de votre panier est indisponible.</span>}
    </div>
  )
}
