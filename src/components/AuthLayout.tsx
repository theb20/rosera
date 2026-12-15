
import { Link, Outlet } from 'react-router-dom'
import { ROUTES } from '../routes'
import { SHOP } from '../config'

/**
 * Layout des pages d'authentification.
 *
 * - Aucun header ni footer de la boutique.
 * - Une hauteur adaptée à la zone visible du navigateur.
 * - Un contenu indépendant et défilable.
 * - Une navigation secondaire discrète en bas de page.
 *
 * Le logo ou le lien de retour permet de retrouver la boutique.
 */
export default function AuthLayout() {
  return (
    <div className="auth-screen relative flex min-h-[100dvh] flex-col overflow-x-hidden">

      {/* Contenu principal */}
      <main
        id="contenu"
        className="absolute inset-0 z-10 flex min-h-0 flex-col overflow-y-auto"
      >
        <Outlet />
      </main>

      
    </div>
  )
}
