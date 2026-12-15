import { Outlet } from 'react-router-dom'
import Header from './Header'
import Footer from './Footer'
import CookieBanner from './CookieBanner'

/**
 * Habillage commun des pages de la boutique.
 *
 * En route de mise en page plutôt qu’autour de `<Routes>` : une page qui doit
 * s’en passer — un tunnel de paiement, par exemple — se déclare simplement
 * en dehors de cette route, sans condition à écrire dans le composant.
 */
export default function SiteLayout() {
  return (
    <>
      <Header />
      <main id="contenu" className="min-h-[60vh]">
        <Outlet />
      </main>
      <Footer />
      {/* Hors du tunnel de commande, qui ne passe pas par cette mise en
          page : on n’interrompt pas quelqu’un en train de payer. */}
      <CookieBanner />
    </>
  )
}
