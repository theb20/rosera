import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import AdminShell from './layout/AdminShell'
import Dashboard from './pages/Dashboard'
import Login from './pages/Login'
import { clearAdminToken, getAdminToken } from './lib/auth'
import { fetchAdminProducts, verifyAdminSession } from './lib/api'
import { fetchOrders } from './lib/ordersAdmin'
import { replaceProducts } from './domain/data/products'

/**
 * Le tableau de bord est dans le paquet initial : c’est l’écran d’entrée,
 * le différer n’ajouterait qu’une attente. Tout le reste arrive à la
 * demande — un gérant qui passe sa journée sur les commandes n’a aucune
 * raison de télécharger l’écran des mentions légales.
 */
const Analytics = lazy(() => import('./pages/Analytics'))
const Orders = lazy(() => import('./pages/Orders'))
const OrderDetail = lazy(() => import('./pages/OrderDetail'))
const Customers = lazy(() => import('./pages/Customers'))
const CustomerDetail = lazy(() => import('./pages/CustomerDetail'))
const Loyalty = lazy(() => import('./pages/Loyalty'))
const Promotions = lazy(() => import('./pages/Promotions'))
const ServiceClient = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.ServiceClient })))
const Retours = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Retours })))
const Marketing = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Marketing })))
const Notifications = lazy(() => import('./pages/Notifications'))
const Emails = lazy(() => import('./pages/Emails'))
const Fournisseurs = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Fournisseurs })))
const Utilisateurs = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Utilisateurs })))
const Comptabilite = lazy(() => import('./pages/Accounting'))
const Seo = lazy(() => import('./pages/Seo'))
const Personnalisation = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Personnalisation })))
const PaniersAbandonnes = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.PaniersAbandonnes })))
const Rapports = lazy(() => import('./pages/Reports'))
const Integrations = lazy(() => import('./pages/FeatureModules').then((m) => ({ default: m.Integrations })))
const Journal = lazy(() => import('./pages/ActivityLog'))
const Products = lazy(() => import('./pages/Products'))
const ProductDetail = lazy(() => import('./pages/ProductDetail'))
const ProductNew = lazy(() => import('./pages/ProductNew'))
const ProductImport = lazy(() => import('./pages/ProductImport'))
const Brands = lazy(() => import('./pages/Brands'))
const Categories = lazy(() => import('./pages/Categories'))
const Collections = lazy(() => import('./pages/Collections'))
const Inventory = lazy(() => import('./pages/Inventory'))
const Portfolio = lazy(() => import('./pages/Portfolio'))
const Reviews = lazy(() => import('./pages/Reviews'))
const Shipping = lazy(() => import('./pages/Shipping'))
const Payments = lazy(() => import('./pages/Payments'))
const Content = lazy(() => import('./pages/Content'))
const Settings = lazy(() => import('./pages/Settings'))
const NotFound = lazy(() => import('./pages/NotFound'))

/** Réserve la hauteur pendant le chargement, pour éviter un saut. */
function Attente() {
  return <div className="min-h-[60vh]" aria-busy="true" />
}

function ProtectedRoute() {
  const location = useLocation()
  const token = getAdminToken()
  const [status, setStatus] = useState<'checking' | 'authorized' | 'unauthorized' | 'unavailable'>('checking')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    if (!token) {
      setStatus('unauthorized')
      return () => {
        active = false
      }
    }

    setStatus('checking')
    Promise.all([verifyAdminSession(), fetchAdminProducts(), fetchOrders()])
      .then(([, { items }]) => {
        replaceProducts(items)
        if (active) setStatus('authorized')
      })
      .catch((error: unknown) => {
        if (!active) return
        const code = error && typeof error === 'object' && 'status' in error ? error.status : undefined
        if (code === 401) {
          clearAdminToken()
          setStatus('unauthorized')
        } else {
          setStatus('unavailable')
        }
      })

    return () => {
      active = false
    }
  }, [token, attempt])

  if (!token || status === 'unauthorized') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  if (status === 'checking') return <Attente />
  if (status === 'unavailable') {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <div className="max-w-md rounded-lg border border-filet bg-white p-6 text-center">
          <h1 className="text-[18px] font-medium text-encre">Back-end indisponible</h1>
          <p className="mt-2 text-[13px] leading-relaxed text-ardoise">
            La session et le catalogue doivent être vérifiés par le serveur avant d’ouvrir le back-office.
          </p>
          <button
            type="button"
            className="mt-4 rounded bg-noir px-4 py-2 text-[13px] text-white"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Réessayer
          </button>
        </div>
      </main>
    )
  }
  return <Outlet />
}

export default function AdminApp() {
  return (
    <Suspense fallback={<Attente />}>
      <Routes>
        <Route path="login" element={<Login />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AdminShell />}>
          <Route index element={<Dashboard />} />
          <Route path="statistiques" element={<Analytics />} />
          <Route path="commandes" element={<Orders />} />
          <Route path="commandes/:number" element={<OrderDetail />} />
          <Route path="clients" element={<Customers />} />
          <Route path="clients/:id" element={<CustomerDetail />} />
          <Route path="service-client" element={<ServiceClient />} />
          <Route path="retours" element={<Retours />} />
          <Route path="fidelite" element={<Loyalty />} />
          <Route path="promotions" element={<Promotions />} />
          <Route path="marketing" element={<Marketing />} />
          <Route path="produits" element={<Products />} />
          {/* Les chemins fixes avant le paramètre : sinon « nouveau »
              serait lu comme un identifiant de produit. */}
          <Route path="produits/nouveau" element={<ProductNew />} />
          <Route path="produits/import" element={<ProductImport />} />
          <Route path="produits/:id/modifier" element={<ProductNew />} />
          <Route path="produits/:id" element={<ProductDetail />} />
          <Route path="marques" element={<Brands />} />
          <Route path="categories" element={<Categories />} />
          <Route path="collections" element={<Collections />} />
          <Route path="stock" element={<Inventory />} />
          <Route path="portefeuille" element={<Portfolio />} />
          <Route path="avis" element={<Reviews />} />
          <Route path="fournisseurs" element={<Fournisseurs />} />
          <Route path="livraison" element={<Shipping />} />
          <Route path="paiements" element={<Payments />} />
          <Route path="contenu" element={<Content />} />
          <Route path="comptabilite" element={<Comptabilite />} />
          <Route path="seo" element={<Seo />} />
          <Route path="personnalisation" element={<Personnalisation />} />
          <Route path="paniers-abandonnes" element={<PaniersAbandonnes />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="emails" element={<Emails />} />
          <Route path="rapports" element={<Rapports />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="reglages" element={<Settings />} />
          <Route path="utilisateurs" element={<Utilisateurs />} />
          <Route path="journal" element={<Journal />} />
          <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
