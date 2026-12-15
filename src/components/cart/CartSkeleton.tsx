/**
 * Attente du chargement de la page panier.
 *
 * La page est chargée à la demande : ce gabarit tient la grille pendant que
 * le paquet arrive. Aucune attente artificielle — dès que le code est là, la
 * page s’affiche.
 */
export default function CartSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1440px] px-5 py-12 md:px-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement de votre panier…</span>
      <div className="h-4 w-40 animate-pulse bg-carte-gris" />
      <div className="mt-12 grid grid-cols-2 gap-x-4 gap-y-12 md:grid-cols-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <div className="aspect-[2/3] w-full animate-pulse bg-carte-gris" />
            <div className="mt-3 h-3 w-2/3 animate-pulse bg-carte-gris" />
            <div className="mt-2 h-3 w-1/3 animate-pulse bg-carte-gris" />
          </div>
        ))}
      </div>
    </div>
  )
}
