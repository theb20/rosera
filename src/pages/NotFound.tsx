
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ROUTES } from '../routes'
import Seo from '../components/Seo'
import Handwriting from '../components/Handwriting'
import Logo from '../components/Logo'

/**
 * Page d’erreur 404.
 *
 * Une impasse reste une impasse : le rôle de cette page est d’en sortir.
 * D’où une recherche et des raccourcis de rayon plutôt qu’un simple
 * « retour à l’accueil ».
 */
export default function NotFound() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [query, setQuery] = useState('')

  const search = (event: FormEvent) => {
    event.preventDefault()
    const term = query.trim()
    if (!term) return
    navigate(`${ROUTES.catalog}?q=${encodeURIComponent(term)}`)
  }

  return (
    <div className="relative isolate h-screen w-full overflow-hidden bg-creme px-6 py-25 pb-45 max-md:py-14">

      <Seo
        title="Page introuvable"
        description="Cette page n’existe pas ou a été déplacée. Retrouvez nos maquillages, soins et parfums depuis le catalogue."
        path="/404"
        noindex
      />

      {/* Image de fond */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-cover bg-center bg-no-repeat"
        style={{
          backgroundImage: "url('/imgs/flyers/card9.png')",
        }}
      />

      {/* Voile léger pour garder le texte lisible */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-black/50"
      />

      {/* Le 404 en filigrane */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-1/2 select-none kaushan text-[clamp(220px,34vw,460px)] leading-none text-[#111113]/[.045]"
      >
        404
      </span>

      {/* Contenu principal */}
      <div className="absolute left-1/2 top-1/2 w-[400px] -translate-x-1/2 -translate-y-1/2 text-center lg:w-[500px]">

        <div className="flex items-end justify-center">
          

          <Handwriting
            as="h1"
            duration={1800}
            delay={180}
            className="kaushan mt-5 block text-[clamp(44px,8vw,78px)] leading-[1.05] text-white"
          >
              <Logo
              variant="wordmark"
              tone="light"
              size={102}
              priority
              onClick={() => navigate(ROUTES.home)}
            /> 
          </Handwriting>
        </div>

        <p className="mx-auto mt-6 max-w-[460px] text-[12px] leading-relaxed text-white lg:text-[15px]">
          Le lien est peut-être erroné, ou la page a changé d’adresse.
          Le reste de la maison vous attend.
        </p>

        <p className="mt-10 text-xs text-white">
          Vous cherchiez{' '}
          <span className="text-white">{pathname}</span>
          {' '}·{' '}
          <Link
            to={ROUTES.home}
            className="underline underline-offset-4 hover:text-[#111113]"
          >
            retour à l’accueil
          </Link>
        </p>
      </div>
    </div>
  )
}
