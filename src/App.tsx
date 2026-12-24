import { useEffect, useState } from 'react'
import { Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import AuthLayout from './components/AuthLayout'
import ErrorBoundary from './components/ErrorBoundary'
import PageViewTracker from './components/PageViewTracker'
import RequireAccount from './components/RequireAccount'
import ScrollToTop from './components/ScrollToTop'
import SplashScreen from './components/SplashScreen'
import GlobalLoadingIndicator from './components/GlobalLoadingIndicator'
import SiteLayout from './components/SiteLayout'
import CartSkeleton from './components/cart/CartSkeleton'
import Bientot from './pages/Bientot'
import Catalog from './pages/Catalog'
import { SmoothScroll } from './motion'
import { ROUTES } from './routes'
import { markContentLoaded } from './lib/appReady'
import { lazyPage } from './lib/lazyPage'
import { fetchAllProducts, fetchHomepageProducts } from './lib/api'
import { queryKeys } from './lib/queryKeys'
import { mergeProducts, replaceProducts } from './data/products'

/**
 * Pages chargées à la demande. Le catalogue reste dans le paquet initial —
 * c’est la porte d’entrée, la différer n’ajouterait qu’une attente.
 *
 * `lazyPage` plutôt que `lazy` : il recharge la page une fois si le paquet
 * demandé n'existe plus, ce qui arrive à tout onglet resté ouvert pendant une
 * mise en ligne. Voir `lib/lazyPage.ts`.
 */
const Collections = lazyPage(() => import('./pages/Collections'))
const ShopReview = lazyPage(() => import('./pages/ShopReview'))
const ProductPage = lazyPage(() => import('./pages/ProductPage'))
const Cart = lazyPage(() => import('./pages/Cart'))
const Profile = lazyPage(() => import('./pages/Profile'))
const Login = lazyPage(() => import('./pages/Login'))
const PasswordForgot = lazyPage(() => import('./pages/PasswordForgot'))
const PasswordReset = lazyPage(() => import('./pages/PasswordReset'))
const CheckoutShipping = lazyPage(() => import('./pages/CheckoutShipping'))
const CheckoutPayment = lazyPage(() => import('./pages/CheckoutPayment'))
const OrderConfirmation = lazyPage(() => import('./pages/OrderConfirmation'))
const NotFound = lazyPage(() => import('./pages/NotFound'))
/* Pages éditoriales : destinations des liens du pied de page. */
const Help = lazyPage(() => import('./pages/Help'))
const Contact = lazyPage(() => import('./pages/Contact'))
const About = lazyPage(() => import('./pages/About'))
const Legal = lazyPage(() => import('./pages/Legal'))
const Privacy = lazyPage(() => import('./pages/Privacy'))
const Terms = lazyPage(() => import('./pages/Terms'))
const Accessibility = lazyPage(() => import('./pages/Accessibility'))
const TrackOrder = lazyPage(() => import('./pages/TrackOrder'))

/** Réserve de la hauteur pendant le chargement d’une page, pour éviter un saut. */
/** Renvoie `/catalogue?…` vers `/?…`, requête conservée. */
function VersCatalogue() {
  const { search, hash } = useLocation()
  return <Navigate to={`${ROUTES.catalog}${search}${hash}`} replace />
}

function RouteFallback() {
  return (
    <div className="grid min-h-[60vh] place-items-center" role="status" aria-live="polite" aria-busy="true">
      <div className="flex items-center gap-3 text-sm text-[#6b6b73]">
        <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-[#66002C] border-t-transparent" />
        Chargement de la page…
      </div>
    </div>
  )
}

/**
 * Boutique fermée au public.
 *
 * Mis à `true`, seule la page « Bientôt » s'affiche en production, quelle
 * que soit l'adresse demandée. Le développement n'est pas touché : il faut
 * bien pouvoir travailler sur la boutique pendant qu'elle est fermée.
 *
 * Ce n'est pas un verrou. Les pages restent dans le paquet JavaScript, et
 * les fiches produit déjà publiées restent lisibles par un moteur qui les
 * a en cache. Cela cache la boutique, cela ne la protège pas : pour un
 * vrai verrou, c'est l'hébergeur ou l'API qu'il faut fermer.
 */
const BIENTOT = false

export default function App() {
  // Avant tout hook : la valeur est figée à la compilation, l'ordre des
  // hooks ne peut donc pas changer d'un rendu à l'autre.
  if (BIENTOT && import.meta.env.PROD) return <Bientot />
  return <Boutique />
}

function Boutique() {
  const [catalogEmpty, setCatalogEmpty] = useState(false)
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const isHomepage = (
    location.pathname === ROUTES.catalog ||
    location.pathname === ROUTES.catalogLegacy
  ) && !params.get('cat') && !params.get('tag') && !params.get('q') && params.get('vue') !== 'catalogue'
  const homepageQuery = useQuery({
    queryKey: queryKeys.homepageProducts,
    queryFn: fetchHomepageProducts,
    enabled: isHomepage,
    staleTime: 60_000,
    retry: true,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30_000),
  })
  const catalogQuery = useQuery({
    queryKey: queryKeys.catalogProducts,
    queryFn: fetchAllProducts,
    enabled: !isHomepage,
    staleTime: 60_000,
    retry: true,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30_000),
  })
  const products = isHomepage ? homepageQuery.data : catalogQuery.data
  const queryError = isHomepage
    ? homepageQuery.failureReason ?? homepageQuery.error
    : catalogQuery.failureReason ?? catalogQuery.error
  const catalogError = queryError instanceof Error ? queryError.message : ''

  useEffect(() => {
    if (!products) return
    if (isHomepage) mergeProducts(products)
    else replaceProducts(products)
    setCatalogEmpty(products.length === 0)
    markContentLoaded()
  }, [isHomepage, products])

  /*
  Le catalogue a échoué : on lève quand même l'écran de chargement.

  Les requêtes réessaient indéfiniment, de sorte que sans ce signal le logo
  tournait jusqu'au retour de l'API — pendant une panne du serveur, la
  boutique paraissait morte alors que la navigation, le panier, le suivi de
  commande et les pages d'aide restaient parfaitement utilisables. La
  bannière d'erreur, elle aussi, se trouvait masquée.

  Le réessai continue en arrière-plan : les produits s'afficheront dès
  qu'ils arriveront.
  */
  useEffect(() => {
    if (catalogError) markContentLoaded()
  }, [catalogError])

  return (
    <SmoothScroll>
    <div className="min-h-screen min-w-[320px] bg-white font-sans text-[#2a2a2e] antialiased">
      {/* Visible au clavier seulement : évite de traverser toute la navigation
          à chaque page pour atteindre le contenu. */}
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded focus:bg-[#111113] focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Aller au contenu
      </a>
      <ScrollToTop />
      {catalogError && (
        <div role="alert" className="fixed inset-x-4 top-4 z-[200] mx-auto max-w-xl  px-4 py-3 text-center text-sm text-white ">
           {catalogError}
        </div>
      )}
      {!catalogError && catalogEmpty && (
        <div role="status" className="fixed inset-x-4 top-4 z-[200] mx-auto max-w-xl rounded border border-[#f5f5f6] bg-white px-4 py-3 text-center text-sm text-[#2a2a2e] shadow">
          La boutique ne propose aucun article pour le moment. Revenez bientôt.
        </div>
      )}
      {/* Au-dessus de tout, tunnel de commande compris : il ne passe pas
          par SiteLayout et n’aurait sinon aucun écran d’attente. */}
      <SplashScreen />
      <GlobalLoadingIndicator />
      <PageViewTracker />
      <ErrorBoundary>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            {/* Boutique : en-tête, contenu, pied de page. */}
            <Route element={<SiteLayout />}>
              {/* `/` EST le catalogue. */}
              <Route path={ROUTES.catalog} element={<Catalog />} />
              {/* Ancienne adresse : on renvoie vers `/` en gardant la requête,
                  sinon un lien partagé comme `/catalogue?cat=parfum` perdrait
                  son filtre en chemin. `replace` évite d’emprisonner la
                  visiteuse dans un aller-retour au bouton Précédent. */}
              <Route path={ROUTES.catalogLegacy} element={<VersCatalogue />} />
              <Route path={ROUTES.collections} element={<Collections />} />
              <Route path={ROUTES.product} element={<ProductPage />} />
              {/* Le panier a son propre gabarit d’attente : la page est lourde
                  et son chargement se voit. */}
              <Route
                path={ROUTES.cart}
                element={
                  <Suspense fallback={<CartSkeleton />}>
                    <Cart />
                  </Suspense>
                }
              />
              {/* Espace client : réservé à une cliente identifiée. */}
              <Route
                path={ROUTES.account}
                element={
                  <RequireAccount>
                    <Profile />
                  </RequireAccount>
                }
              />
              <Route path={ROUTES.help} element={<Help />} />
              <Route path={ROUTES.contact} element={<Contact />} />
              <Route path={ROUTES.about} element={<About />} />
              <Route path={ROUTES.legal} element={<Legal />} />
              <Route path={ROUTES.privacy} element={<Privacy />} />
              <Route path={ROUTES.terms} element={<Terms />} />
              <Route path={ROUTES.accessibility} element={<Accessibility />} />
              {/* Pas de `RequireAccount` : le lien unique du courrier vaut
                  preuve, et demander un compte ici ferait perdre la plupart
                  des réponses. Le serveur vérifie le jeton. */}
              <Route path={ROUTES.shopReview} element={<ShopReview />} />
              <Route path={ROUTES.trackOrder} element={
                <RequireAccount>
                  <TrackOrder />
                </RequireAccount>
              } />
            </Route>

            {/* Tunnel de commande : son propre habillage, sans la boutique
                autour — chaque lien vers le catalogue y est une sortie de
                route, et le pied de page n’a rien à y faire. */}

            <Route path={ROUTES.checkoutShipping} element={
              <CheckoutShipping />} />
            <Route path={ROUTES.checkoutPayment} element={<CheckoutPayment />} />
            <Route path={ROUTES.orderConfirmation} element={<OrderConfirmation />} />

            {/* Compte : habillage dépouillé, sans la boutique autour. */}
            <Route element={<AuthLayout />}>
              <Route path={ROUTES.passwordForgot} element={<PasswordForgot />} />
              <Route path={ROUTES.passwordReset} element={<PasswordReset />} />
              <Route path={ROUTES.login} element={<Login />} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </div>
    </SmoothScroll>
  )
}
