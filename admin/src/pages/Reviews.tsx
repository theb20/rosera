import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Clock, Star, X } from 'lucide-react'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED } from '../ui/tokens'
import {
  decideAdminReview,
  fetchAdminReviews,
  type AdminReview,
  type ReviewStatus,
} from '../lib/api'
import { matches, useSearch } from '../lib/search'
import ReviewInvitations from './ReviewInvitations'

/**
 * Modération des avis.
 *
 * Un avis arrive en attente et n’est visible de personne tant qu’il n’a pas
 * été lu. Trois gestes seulement : publier, refuser avec un motif, ou
 * remettre en attente ce qu’on a publié trop vite.
 *
 * Refuser n’efface pas : le texte reste, avec sa raison. Un avis qui
 * disparaît sans trace laisse sans réponse la cliente qui écrit pour
 * demander pourquoi le sien n’est pas en ligne — et elle écrit.
 *
 * La note moyenne du produit se recalcule à chaque décision, à partir des
 * seuls avis publiés : elle n’est plus un chiffre qu’on saisit.
 */

const ONGLETS: Array<{ cle: ReviewStatus | 'tous'; label: string }> = [
  { cle: 'pending', label: 'En attente' },
  { cle: 'published', label: 'Publiés' },
  { cle: 'rejected', label: 'Refusés' },
  { cle: 'tous', label: 'Tous' },
]

export default function Reviews() {
  const { query } = useSearch()
  const [onglet, setOnglet] = useState<ReviewStatus | 'tous'>('pending')
  const [liste, setListe] = useState<AdminReview[] | null>(null)
  const [compteurs, setCompteurs] = useState<Record<ReviewStatus, number>>({
    pending: 0,
    published: 0,
    rejected: 0,
  })
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState('')

  const charger = useCallback(async () => {
    setErreur('')
    try {
      const reponse = await fetchAdminReviews(onglet === 'tous' ? undefined : onglet)
      setListe(reponse.items)
      setCompteurs(reponse.counts)
    } catch (e: unknown) {
      setListe([])
      setErreur(e instanceof Error ? e.message : 'Les avis n’ont pas pu être chargés.')
    }
  }, [onglet])

  useEffect(() => {
    setListe(null)
    void charger()
  }, [charger])

  const decider = async (avis: AdminReview, status: ReviewStatus, motif = '') => {
    setEnCours(avis.id)
    setErreur('')
    try {
      await decideAdminReview(avis.id, status, motif)
      await charger()
    } catch (e: unknown) {
      setErreur(e instanceof Error ? e.message : 'La décision n’a pas pu être enregistrée.')
    } finally {
      setEnCours('')
    }
  }

  const visibles = useMemo(
    () =>
      (liste ?? []).filter((a) =>
        matches([a.author, a.productName, a.orderNumber, a.title ?? '', a.body].join(' '), query),
      ),
    [liste, query],
  )

  const total = compteurs.pending + compteurs.published + compteurs.rejected

  return (
    <>
      <PageHeader
        title="Avis"
        subtitle="Ce que les acheteuses ont écrit, et ce qui attend d’être relu."
      />
      <SourceNotice source="serveur" fichier="product_reviews" />

      <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
        <StatTile
          label="En attente"
          value={compteurs.pending}
          hint={compteurs.pending === 0 ? 'Rien à relire' : 'À relire avant publication'}
          icon={<Clock size={18} />}
        />
        <StatTile label="Publiés" value={compteurs.published} hint="Visibles sur les fiches" icon={<Star size={18} />} />
        <StatTile
          label="Refusés"
          value={compteurs.rejected}
          hint="Conservés avec leur motif"
          icon={<X size={18} />}
        />
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 rounded-lg border border-filet bg-white px-4 py-3">
        {ONGLETS.map((o) => (
          <button
            key={o.cle}
            type="button"
            onClick={() => setOnglet(o.cle)}
            aria-pressed={onglet === o.cle}
            className={`h-8 rounded px-3 text-[13px] transition-colors ${
              onglet === o.cle ? 'bg-noir font-medium text-white' : 'text-encre hover:bg-fond'
            }`}
          >
            {o.label}
            {o.cle !== 'tous' && compteurs[o.cle] > 0 && (
              <span className={onglet === o.cle ? ' text-white/70' : ' text-ardoise'}> · {compteurs[o.cle]}</span>
            )}
          </button>
        ))}
        <span className={`ml-auto ${MUTED}`}>
          {total} avis déposé{total === 1 ? '' : 's'} depuis l’ouverture.
        </span>
      </div>

      {erreur && (
        <p role="alert" className="mt-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          {erreur}
        </p>
      )}

      <div className="mt-6 flex flex-col gap-4">
        {liste === null ? (
          <p className={MUTED}>Chargement…</p>
        ) : visibles.length === 0 ? (
          <Card>
            <p className={MUTED}>
              {query
                ? 'Aucun avis ne correspond à cette recherche.'
                : onglet === 'pending'
                  ? 'Rien en attente. Tous les avis déposés ont été relus.'
                  : 'Aucun avis dans cet onglet.'}
            </p>
          </Card>
        ) : (
          visibles.map((avis) => (
            <Avis
              key={avis.id}
              avis={avis}
              occupe={enCours === avis.id}
              onDecision={(status, motif) => decider(avis, status, motif)}
            />
          ))
        )}
      </div>

      {/* Les avis déposés et les demandes envoyées sont deux moments de la
          même chose: les séparer en deux pages obligerait à chercher ailleurs
          pourquoi personne n'écrit. */}
      <ReviewInvitations />
    </>
  )
}

function Avis({
  avis,
  occupe,
  onDecision,
}: {
  avis: AdminReview
  occupe: boolean
  onDecision: (status: ReviewStatus, motif?: string) => void
}) {
  const [refusOuvert, setRefusOuvert] = useState(false)
  const [motif, setMotif] = useState('')

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <Etoiles note={avis.rating} />
            <span className="text-[14px] font-medium text-encre">{avis.author}</span>
            <Etat status={avis.status} />
          </div>
          <p className="mt-1 text-[12px] text-ardoise">
            <Link to={`/produits/${avis.productId}`} className="underline-offset-4 hover:underline">
              {avis.productName || avis.productId}
            </Link>
            {avis.orderNumber && (
              <>
                {' · '}
                <Link to={`/commandes/${avis.orderNumber}`} className="underline-offset-4 hover:underline">
                  {avis.orderNumber}
                </Link>
              </>
            )}
            {avis.customerEmail && <> · {avis.customerEmail}</>} · {date(avis.createdAt)}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {avis.status !== 'published' && (
            <button type="button" className={BTN} disabled={occupe} onClick={() => onDecision('published')}>
              <Check size={15} aria-hidden="true" />
              Publier
            </button>
          )}
          {avis.status !== 'rejected' && (
            <button
              type="button"
              className={BTN_GHOST}
              disabled={occupe}
              onClick={() => setRefusOuvert((v) => !v)}
              aria-expanded={refusOuvert}
            >
              <X size={15} aria-hidden="true" />
              Refuser
            </button>
          )}
          {avis.status === 'published' && (
            <button type="button" className={BTN_TEXT} disabled={occupe} onClick={() => onDecision('pending')}>
              Remettre en attente
            </button>
          )}
        </div>
      </div>

      {avis.title && <p className="mt-4 text-[15px] text-encre">{avis.title}</p>}
      <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-encre">{avis.body}</p>

      {avis.moderationNote && (
        <p className="mt-3 rounded border border-filet bg-fond px-3 py-2 text-[12px] text-ardoise">
          <strong className="font-medium text-encre">Motif :</strong> {avis.moderationNote}
        </p>
      )}

      {refusOuvert && (
        <div className="mt-4 border-t border-filet-clair pt-4">
          <label htmlFor={`motif-${avis.id}`} className="mb-1.5 block text-[12px] text-ardoise">
            Motif du refus — il reste au dossier, pour pouvoir répondre à la cliente.
          </label>
          <input
            id={`motif-${avis.id}`}
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            maxLength={500}
            placeholder="Hors sujet, propos injurieux, confusion avec un autre produit…"
            className={INPUT}
          />
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              className={BTN}
              disabled={occupe || motif.trim() === ''}
              onClick={() => {
                onDecision('rejected', motif.trim())
                setRefusOuvert(false)
                setMotif('')
              }}
            >
              Confirmer le refus
            </button>
            <button type="button" className={BTN_TEXT} onClick={() => setRefusOuvert(false)}>
              Annuler
            </button>
          </div>
        </div>
      )}
    </Card>
  )
}

function Etoiles({ note }: { note: number }) {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label={`${note} sur 5`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          size={14}
          strokeWidth={1.6}
          aria-hidden="true"
          className={i < note ? 'fill-encre text-encre' : 'text-filet'}
        />
      ))}
    </span>
  )
}

function Etat({ status }: { status: ReviewStatus }) {
  const style: Record<ReviewStatus, string> = {
    pending: 'bg-fond text-ardoise',
    published: 'bg-noir text-white',
    rejected: 'border border-filet text-ardoise',
  }
  const label: Record<ReviewStatus, string> = {
    pending: 'En attente',
    published: 'Publié',
    rejected: 'Refusé',
  }
  return (
    <span className={`rounded-sm px-2 py-0.5 text-[11px] ${style[status]}`}>{label[status]}</span>
  )
}

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })
