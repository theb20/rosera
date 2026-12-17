import { Navigate, useLocation } from 'react-router-dom'
import { useAccount } from '../context/AccountContext'
import { ROUTES } from '../routes'

/**
 * Barre l'accès aux pages réservées à une cliente connectée.
 *
 * Le garde renvoie vers la connexion en gardant la page demandée dans l'état de
 * navigation : une fois identifiée, la cliente arrive là où elle allait, et non
 * sur l'accueil.
 *
 * Il ne protège pas un secret à lui seul — les données sensibles sont gardées
 * par le serveur, qui exige le jeton de session. Ce garde évite d'afficher une
 * page vide ou trompeuse à qui n'est pas connectée.
 */
export default function RequireAccount({ children }: { children: React.ReactNode }) {
  const { etat } = useAccount()
  const location = useLocation()

  // Tant que la session n'est pas tranchée, on n'affiche ni la page ni la
  // connexion : rediriger trop tôt éjecterait une cliente déjà connectée.
  if (etat === 'inconnu') {
    return (
      <div className="grid min-h-[60vh] place-items-center px-6" role="status" aria-live="polite">
        <p className="text-sm text-[#6b6b72]">Vérification de votre session…</p>
      </div>
    )
  }

  if (etat === 'deconnectee') {
    return <Navigate to={ROUTES.login} replace state={{ from: location.pathname + location.search }} />
  }

  return <>{children}</>
}
