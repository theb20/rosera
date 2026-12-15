import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import AuthLayout from './components/AuthLayout'
import ErrorBoundary from './components/ErrorBoundary'
import ScrollToTop from './components/ScrollToTop'
import SplashScreen from './components/SplashScreen'
import SiteLayout from './components/SiteLayout'
import CartSkeleton from './components/cart/CartSkeleton'
import Home from './pages/Home'
import { SmoothScroll } from './motion'
import { ROUTES } from './routes'

/**
 * Pages chargées à la demande. L’accueil reste dans le paquet initial —
 * c’est la porte d’entrée, la différer n’ajouterait qu’une attente.
 */
const Catalog = lazy(() => import('./pages/Catalog'))
const Collections = lazy(() => import('./pages/Collections'))
const ProductPage = lazy(() => import('./pages/ProductPage'))
const Cart = lazy(() => import('./pages/Cart'))
const Profile = lazy(() => import('./pages/Profile'))
const Login = lazy(() => import('./pages/Login'))
const CheckoutShipping = lazy(() => import('./pages/CheckoutShipping'))
const CheckoutPayment = lazy(() => import('./pages/CheckoutPayment'))
const OrderConfirmation = lazy(() => import('./pages/OrderConfirmation'))
const NotFound = lazy(() => import('./pages/NotFound'))
/* Pages éditoriales : destinations des liens du pied de page. */
const Help = lazy(() => import('./pages/Help'))
const About = lazy(() => import('./pages/About'))
const Legal = lazy(() => import('./pages/Legal'))
const Privacy = lazy(() => import('./pages/Privacy'))
const Terms = lazy(() => import('./pages/Terms'))
const Accessibility = lazy(() => import('./pages/Accessibility'))
const TrackOrder = lazy(() => import('./pages/TrackOrder'))

/** Réserve de la hauteur pendant le chargement d’une page, pour éviter un saut. */
function RouteFallback() {
  return <div className="min-h-[60vh]" aria-busy="true" />
}

export default function App() {
  return (
    <SmoothScroll>
    <div className="min-h-screen min-w-[320px] bg-white font-sans text-[#414147] antialiased">
      {/* Visible au clavier seulement : évite de traverser toute la navigation
          à chaque page pour atteindre le contenu. */}
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded focus:bg-[#1b1b1f] focus:px-4 focus:py-2 focus:text-sm focus:text-white"
      >
        Aller au contenu
      </a>
      <ScrollToTop />
      {/* Au-dessus de tout, tunnel de commande compris : il ne passe pas
          par SiteLayout et n’aurait sinon aucun écran d’attente. */}
      <SplashScreen />
      <ErrorBoundary>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            {/* Boutique : en-tête, contenu, pied de page. */}
            <Route element={<SiteLayout />}>
              <Route path={ROUTES.home} element={<Home />} />
              <Route path={ROUTES.catalog} element={<Catalog />} />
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
              <Route path={ROUTES.account} element={<Profile />} />
              <Route path={ROUTES.help} element={<Help />} />
              <Route path={ROUTES.about} element={<About />} />
              <Route path={ROUTES.legal} element={<Legal />} />
              <Route path={ROUTES.privacy} element={<Privacy />} />
              <Route path={ROUTES.terms} element={<Terms />} />
              <Route path={ROUTES.accessibility} element={<Accessibility />} />
              <Route path={ROUTES.trackOrder} element={<TrackOrder />} />
            </Route>

            {/* Tunnel de commande : son propre habillage, sans la boutique
                autour — chaque lien vers le catalogue y est une sortie de
                route, et le pied de page n’a rien à y faire. */}
            <Route path={ROUTES.checkoutShipping} element={<CheckoutShipping />} />
            <Route path={ROUTES.checkoutPayment} element={<CheckoutPayment />} />
            <Route path={ROUTES.orderConfirmation} element={<OrderConfirmation />} />

            {/* Compte : habillage dépouillé, sans la boutique autour. */}
            <Route element={<AuthLayout />}>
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
