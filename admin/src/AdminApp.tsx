import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import AdminShell from './layout/AdminShell'
import Dashboard from './pages/Dashboard'

/**
 * Le tableau de bord est dans le paquet initial : c’est l’écran d’entrée,
 * le différer n’ajouterait qu’une attente. Tout le reste arrive à la
 * demande — un gérant qui passe sa journée sur les commandes n’a aucune
 * raison de télécharger l’écran des mentions légales.
 */
const Orders = lazy(() => import('./pages/Orders'))
const OrderDetail = lazy(() => import('./pages/OrderDetail'))
const Customers = lazy(() => import('./pages/Customers'))
const Loyalty = lazy(() => import('./pages/Loyalty'))
const Promotions = lazy(() => import('./pages/Promotions'))
const Products = lazy(() => import('./pages/Products'))
const ProductDetail = lazy(() => import('./pages/ProductDetail'))
const ProductNew = lazy(() => import('./pages/ProductNew'))
const ProductImport = lazy(() => import('./pages/ProductImport'))
const Brands = lazy(() => import('./pages/Brands'))
const Categories = lazy(() => import('./pages/Categories'))
const Collections = lazy(() => import('./pages/Collections'))
const Inventory = lazy(() => import('./pages/Inventory'))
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

export default function AdminApp() {
  return (
    <Suspense fallback={<Attente />}>
      <Routes>
        <Route element={<AdminShell />}>
          <Route index element={<Dashboard />} />
          <Route path="commandes" element={<Orders />} />
          <Route path="commandes/:number" element={<OrderDetail />} />
          <Route path="clients" element={<Customers />} />
          <Route path="fidelite" element={<Loyalty />} />
          <Route path="promotions" element={<Promotions />} />
          <Route path="produits" element={<Products />} />
          {/* Les chemins fixes avant le paramètre : sinon « nouveau »
              serait lu comme un identifiant de produit. */}
          <Route path="produits/nouveau" element={<ProductNew />} />
          <Route path="produits/import" element={<ProductImport />} />
          <Route path="produits/:id" element={<ProductDetail />} />
          <Route path="marques" element={<Brands />} />
          <Route path="categories" element={<Categories />} />
          <Route path="collections" element={<Collections />} />
          <Route path="stock" element={<Inventory />} />
          <Route path="avis" element={<Reviews />} />
          <Route path="livraison" element={<Shipping />} />
          <Route path="paiements" element={<Payments />} />
          <Route path="contenu" element={<Content />} />
          <Route path="reglages" element={<Settings />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
