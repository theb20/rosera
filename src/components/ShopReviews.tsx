import { useEffect, useRef, useState } from 'react'
import { AUCUN_AVIS, fetchShopReviews, type ShopReviewSummary } from '../lib/shopReviews'

/**
 * Ce que les clientes disent de l’achat, sur la page d’accueil.
 *
 * Deux pièces, et la raison d’être de chacune.
 *
 * Le bandeau porte la note globale. C’est lui qui compte pour une visiteuse
 * arrivée d’une recherche : il répond en une ligne à « peut-on acheter ici
 * sans crainte », là où trois témoignages demandent qu’on les lise.
 *
 * Le carrousel porte les récits. La note seule ne dit pas ce qui s’est bien
 * passé ; le détail — deux jours, un mot écrit à la main — est ce qui
 * convainc, et ce qu’aucune moyenne ne remplace.
 *
 * Les deux disparaissent tant qu’il n’y a pas d’avis publié. Un bandeau
 * « 0 avis » sur une page d’accueil dit exactement le contraire de ce qu’on
 * lui demande, et un carrousel vide laisse un trou dans la composition.
 */

/**
 * Charge les avis une seule fois pour les deux blocs.
 *
 * Appelé dans chacun, il déclencherait deux requêtes qui pourraient rendre
 * deux instants différents : le bandeau annoncerait « 12 avis » au-dessus de
 * treize témoignages.
 */
export function useShopReviews(limit = 12): ShopReviewSummary {
  const [resume, setResume] = useState<ShopReviewSummary>(AUCUN_AVIS)

  useEffect(() => {
    let vivant = true
    fetchShopReviews(limit)
      .then((recu) => {
        if (vivant) setResume(recu)
      })
      // Un accueil ne tombe pas parce que les avis sont injoignables : les
      // blocs restent simplement absents.
      .catch(() => {})
    return () => {
      vivant = false
    }
  }, [limit])

  return resume
}

/** Les étoiles d’une note, arrondies au demi près. */
function Etoiles({ note, taille = 14 }: { note: number; taille?: number }) {
  return (
    <span
      className="inline-flex items-center gap-[2px] text-[#c08a1e]"
      // Le lecteur d’écran reçoit le nombre, pas cinq symboles : « étoile
      // étoile étoile » n’apprend rien et prend le triple du temps.
      role="img"
      aria-label={`${note.toFixed(1).replace('.', ',')} sur 5`}
    >
      {[1, 2, 3, 4, 5].map((rang) => (
        <svg
          key={rang}
          width={taille}
          height={taille}
          viewBox="0 0 20 20"
          aria-hidden="true"
          fill={note >= rang - 0.25 ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.2"
        >
          <path d="M10 1.6l2.5 5.3 5.6.8-4 4 .9 5.7-5-2.7-5 2.7.9-5.7-4-4 5.6-.8z" />
        </svg>
      ))}
    </span>
  )
}

/** Bandeau compact : la note globale, et rien d’autre. */
export function ShopReviewBadge({ resume }: { resume: ShopReviewSummary }) {
  if (resume.count === 0) return null

  return (
    <section
      aria-label="Note de la boutique"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-y border-[#f0dde2] bg-[#fdf6f8] px-6 py-4 text-center"
    >
      <Etoiles note={resume.average} taille={16} />
      <p className="text-[13px] text-[#130A0A]">
        <strong className="font-semibold">
          {resume.average.toFixed(1).replace('.', ',')} sur 5
        </strong>
        <span className="mx-2 text-[#d8bcc5]">·</span>
        {resume.count} avis vérifié{resume.count > 1 ? 's' : ''}
      </p>
      <p className="text-[11px] uppercase tracking-[0.12em] text-[#7a6a6a]">
        {/* « vérifié » n’est pas un argument de vente : chaque avis vient
            d’une commande livrée, et le dire évite de le laisser croire. */}
        Déposés après livraison
      </p>
    </section>
  )
}

/** Carrousel de témoignages : ce que la note ne dit pas. */
export function ShopReviewsCarousel({ resume }: { resume: ShopReviewSummary }) {
  const piste = useRef<HTMLUListElement>(null)

  if (resume.items.length === 0) return null

  const defiler = (sens: -1 | 1) => {
    const rail = piste.current
    if (!rail) return
    // Un déplacement d’une carte, mesuré sur la carte elle-même : une valeur
    // en dur se décale dès qu’on change la largeur ou l’espacement.
    const carte = rail.querySelector('li')
    const pas = carte ? carte.getBoundingClientRect().width + 20 : rail.clientWidth
    rail.scrollBy({ left: sens * pas, behavior: 'smooth' })
  }

  return (
    <section aria-labelledby="titre-avis-boutique" className="py-14">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h2
            id="titre-avis-boutique"
            className="font-home-display text-[clamp(26px,3.2vw,40px)] font-extrabold uppercase tracking-[-.01em] text-[#130A0A]"
          >
            Elles racontent leur commande
          </h2>
          <p className="mt-1 text-[13px] text-[#7a6a6a]">
            Le délai, l’emballage, la remise du colis — par celles qui l’ont reçu.
          </p>
        </div>
        {resume.items.length > 1 && (
          <div className="flex shrink-0 gap-2">
            {([-1, 1] as const).map((sens) => (
              <button
                key={sens}
                type="button"
                onClick={() => defiler(sens)}
                aria-label={sens === -1 ? 'Témoignages précédents' : 'Témoignages suivants'}
                className="grid h-9 w-9 place-items-center rounded-full border border-[#e6cfd6] text-[#130A0A] transition-colors hover:border-[#66002C]"
              >
                {sens === -1 ? '‹' : '›'}
              </button>
            ))}
          </div>
        )}
      </div>

      <ul
        ref={piste}
        /* Défilement natif plutôt qu’un calcul de position : il garde le
           glissement au doigt, la molette, et la touche de tabulation qui
           amène la carte suivante dans le champ. */
        className="flex snap-x snap-mandatory gap-5 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]{display:none}"
      >
        {resume.items.map((avis) => (
          <li
            key={avis.id}
            className="flex w-[min(86vw,340px)] shrink-0 snap-start flex-col border border-[#f0dde2] bg-white p-6"
          >
            <Etoiles note={avis.rating} />
            {avis.title && (
              <h3 className="mt-3 text-[15px] font-semibold text-[#130A0A]">{avis.title}</h3>
            )}
            <p className="mt-2 grow whitespace-pre-line text-[13.5px] leading-relaxed text-[#3b2a2a]">
              {avis.body}
            </p>
            {avis.reply && (
              <p className="mt-4 border-l-2 border-[#66002C] pl-3 text-[12.5px] leading-relaxed text-[#7a6a6a]">
                <span className="font-semibold text-[#66002C]">La maison —</span> {avis.reply}
              </p>
            )}
            <p className="mt-5 text-[11px] uppercase tracking-[0.12em] text-[#7a6a6a]">
              {avis.author}
              <span className="mx-2 text-[#d8bcc5]">·</span>
              {dateLisible(avis.publishedAt || avis.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** « 2026-12-24T… » → « décembre 2026 ». Le jour exact n’apprend rien. */
function dateLisible(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
}
