import { Suspense, useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import AdminShell from './layout/AdminShell'
import Dashboard from './pages/Dashboard'
import Login from './pages/Login'
import { clearAdminToken, getAdminToken } from './lib/auth'
import { fetchAdminProducts, verifyAdminSession } from './lib/api'
import { fetchOrders } from './lib/ordersAdmin'
import { replaceProducts } from './domain/data/products'
import { adminCanAccess, AdminAccessProvider, type AdminSession } from './lib/adminAccess'
import { lazyPage } from './lib/lazyPage'

/**
 * Le tableau de bord est dans le paquet initial : c’est l’écran d’entrée,
 * le différer n’ajouterait qu’une attente. Tout le reste arrive à la
 * demande — un gérant qui passe sa journée sur les commandes n’a aucune
 * raison de télécharger l’écran des mentions légales.
 */
const Analytics = lazyPage(() => import('./pages/Analytics'))
const Orders = lazyPage(() => import('./pages/Orders'))
const OrderDetail = lazyPage(() => import('./pages/OrderDetail'))
const Customers = lazyPage(() => import('./pages/Customers'))
const CustomerDetail = lazyPage(() => import('./pages/CustomerDetail'))
const Loyalty = lazyPage(() => import('./pages/Loyalty'))
const Promotions = lazyPage(() => import('./pages/Promotions'))
const ServiceClient = lazyPage(() => import('./pages/FeatureModules').then((m) => ({ default: m.ServiceClient })))
const Retours = lazyPage(() => import('./pages/Returns'))
const Marketing = lazyPage(() => import('./pages/FeatureModules').then((m) => ({ default: m.Marketing })))
const Notifications = lazyPage(() => import('./pages/Notifications'))
const Sms = lazyPage(() => import('./pages/Sms'))
const Emails = lazyPage(() => import('./pages/Emails'))
const Fournisseurs = lazyPage(() => import('./pages/FeatureModules').then((m) => ({ default: m.Fournisseurs })))
const Utilisateurs = lazyPage(() => import('./pages/Users'))
const Marchands = lazyPage(() => import('./pages/Merchants'))
const Comptabilite = lazyPage(() => import('./pages/Accounting'))
const RegistreFinancier = lazyPage(() => import('./pages/FinancialLedger'))
const Seo = lazyPage(() => import('./pages/Seo'))
const Personnalisation = lazyPage(() => import('./pages/FeatureModules').then((m) => ({ default: m.Personnalisation })))
const PaniersAbandonnes = lazyPage(() => import('./pages/FeatureModules').then((m) => ({ default: m.PaniersAbandonnes })))
const Rapports = lazyPage(() => import('./pages/Reports'))
const Integrations = lazyPage(() => import('./pages/Integrations'))
const Journal = lazyPage(() => import('./pages/ActivityLog'))
const Products = lazyPage(() => import('./pages/Products'))
const ProductDetail = lazyPage(() => import('./pages/ProductDetail'))
const ProductNew = lazyPage(() => import('./pages/ProductNew'))
const ProductImport = lazyPage(() => import('./pages/ProductImport'))
const Brands = lazyPage(() => import('./pages/Brands'))
const Categories = lazyPage(() => import('./pages/Categories'))
const Collections = lazyPage(() => import('./pages/Collections'))
const Inventory = lazyPage(() => import('./pages/Inventory'))
const Portfolio = lazyPage(() => import('./pages/Portfolio'))
const Reviews = lazyPage(() => import('./pages/Reviews'))
const Shipping = lazyPage(() => import('./pages/Shipping'))
const Payments = lazyPage(() => import('./pages/Payments'))
const OnlinePayments = lazyPage(() => import('./pages/OnlinePayments'))
const Content = lazyPage(() => import('./pages/Content'))
const Settings = lazyPage(() => import('./pages/Settings'))
const NotFound = lazyPage(() => import('./pages/NotFound'))

/** Réserve la hauteur pendant le chargement, pour éviter un saut. */
function Attente() {
  return <div className="min-h-[60vh]" aria-busy="true" />
}

function ProtectedRoute() {
  const location = useLocation()
  const token = getAdminToken()
  const [status, setStatus] = useState<'checking' | 'authorized' | 'unauthorized' | 'unavailable'>('checking')
  const [session, setSession] = useState<AdminSession | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    if (!token) {
      setSession(null)
      setStatus('unauthorized')
      return () => {
        active = false
      }
    }

    setStatus('checking')
    verifyAdminSession()
      .then(async (currentSession) => {
        const preloads: Promise<unknown>[] = []
        if (adminCanAccess(currentSession, 'produits') || adminCanAccess(currentSession, 'stock')) {
          preloads.push(fetchAdminProducts().then(({ items }) => replaceProducts(items)))
        }
        if (adminCanAccess(currentSession, 'commandes')) preloads.push(fetchOrders())
        await Promise.all(preloads)
        if (active) {
          setSession(currentSession)
          setStatus('authorized')
        }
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
  if (!session) return <Attente />
  return (
    <AdminAccessProvider session={session}>
      <Outlet />
    </AdminAccessProvider>
  )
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
          <Route path="paiements-en-ligne" element={<OnlinePayments />} />
          <Route path="contenu" element={<Content />} />
          <Route path="comptabilite" element={<Comptabilite />} />
          <Route path="registre-financier" element={<RegistreFinancier />} />
          <Route path="seo" element={<Seo />} />
          <Route path="personnalisation" element={<Personnalisation />} />
          <Route path="paniers-abandonnes" element={<PaniersAbandonnes />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="sms" element={<Sms />} />
          <Route path="emails" element={<Emails />} />
          <Route path="rapports" element={<Rapports />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="reglages" element={<Settings />} />
          <Route path="utilisateurs" element={<Utilisateurs />} />
          <Route path="marchands" element={<Marchands />} />
          <Route path="journal" element={<Journal />} />
          <Route path="*" element={<NotFound />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
