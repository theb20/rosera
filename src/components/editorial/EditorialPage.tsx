import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import Seo from '../Seo'
import { ROUTES } from '../../routes'
import type { ReactNode } from 'react'

/**
 * Gabarit des pages éditoriales : aide, à propos, mentions, conditions.
 *
 * Une seule colonne, une mesure de lecture tenue autour de 70 signes, et un
 * sommaire quand la page a des sections. Les pages de ce genre sont lues au
 * moment où l’on cherche une réponse précise : le sommaire est donc la
 * première chose affichée, pas une décoration de bas de page.
 */
export interface Section {
  id: string
  title: string
  body: ReactNode
}

export default function EditorialPage({
  title,
  intro,
  description,
  path,
  sections,
  children,
  updated,
  noindex = false,
}: {
  title: string
  intro?: ReactNode
  description: string
  path: string
  sections?: Section[]
  children?: ReactNode
  /** Date de dernière révision, pour les textes qui engagent. */
  updated?: string
  /** À mettre sur les pages sans intérêt pour la recherche : suivi de commande, outils réservés au client. */
  noindex?: boolean
}) {
  return (
    <div className="bg-white">
      <Seo title={title} description={description} path={path} noindex={noindex} />

      <header className="mx-auto w-full max-w-[1180px] px-5 pt-16 md:px-8 md:pt-20">
        <nav aria-label="Fil d’Ariane" className="flex items-center gap-1.5 text-[13px] text-[#6b6b73]">
          <Link to={ROUTES.home} className="transition-colors hover:text-[#111113]">
            Accueil
          </Link>
          <ChevronRight size={13} strokeWidth={1.6} aria-hidden="true" />
          <span className="text-[#2a2a2e]">{title}</span>
        </nav>

        <h1 className="zeyada mt-6 text-[52px] leading-[.95] text-[#111113] md:text-[60px]">{title}</h1>
        {intro && <div className="mt-6 max-w-[640px] text-sm leading-[1.9] text-[#2a2a2e]">{intro}</div>}
      </header>

      <div className="mx-auto w-full max-w-[1180px] gap-16 px-5 py-14 md:px-8 md:py-16 lg:grid lg:grid-cols-[216px_1fr]">
        {sections && sections.length > 1 ? (
          <aside className="mb-12 lg:sticky lg:top-[calc(var(--header-h,0px)+2rem)] lg:mb-0 lg:self-start">
            <nav aria-label="Sur cette page" className="flex flex-col gap-3">
              <p className="text-[12px] uppercase tracking-[.18em] text-[#111113]">Sur cette page</p>
              {sections.map(({ id, title: label }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  className="text-[14px] leading-snug text-[#2a2a2e] transition-colors hover:text-[#111113]"
                >
                  {label}
                </a>
              ))}
            </nav>
          </aside>
        ) : (
          <div aria-hidden="true" className="hidden lg:block" />
        )}

        <main id="contenu" className="min-w-0 max-w-[720px]">
          {children}

          {sections?.map(({ id, title: heading, body }) => (
            <section key={id} id={id} className="mb-14 scroll-mt-[calc(var(--header-h,0px)+2rem)] last:mb-0">
              <h2 className="text-[20px] leading-tight text-[#111113]">{heading}</h2>
              <div className="mt-5 flex flex-col gap-4 text-sm leading-[1.9] text-[#2a2a2e]">{body}</div>
            </section>
          ))}

          {updated && (
            <p className="mt-16 text-[13px] text-[#6b6b73]">Dernière mise à jour : {updated}.</p>
          )}
        </main>
      </div>
    </div>
  )
}

/** Liste à puces, au rythme des pages éditoriales. */
export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  )
}

/** Tableau simple : un intitulé, une valeur. */
export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="flex flex-col gap-3">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <dt className="min-w-[180px] text-[13px] uppercase tracking-[.14em] text-[#111113]">{label}</dt>
          <dd className="min-w-0 flex-1">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
