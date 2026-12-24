import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, MessageSquare, X } from 'lucide-react'
import Card from '../ui/Card'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED } from '../ui/tokens'
import { Etat, Etoiles, ONGLETS_AVIS, dateAvis } from '../ui/avis'
import {
  decideAdminShopReview,
  fetchAdminShopReviews,
  type AdminShopReview,
  type ReviewStatus,
} from '../lib/api'
import { matches, useSearch } from '../lib/search'

/**
 * Modération des avis sur l’achat.
 *
 * Ces textes n’arrivent que par le lien unique glissé dans le courriel de
 * livraison : leur autrice a donc bien reçu sa commande. Le cycle de
 * relecture est celui des avis produit — publier, refuser avec un motif,
 * remettre en attente — parce que c’est le même geste pour la personne qui
 * relit, et qu’un second vocabulaire l’obligerait à réapprendre.
 *
 * Sans cet écran, rien ne se publie : l’accueil resterait vide quel que
 * soit le nombre d’avis déposés.
 */
export default function ShopReviewsModeration() {
  const { query } = useSearch()
  const [onglet, setOnglet] = useState<ReviewStatus | 'tous'>('pending')
  const [liste, setListe] = useState<AdminShopReview[] | null>(null)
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
      const reponse = await fetchAdminShopReviews(onglet === 'tous' ? undefined : onglet)
      setListe(reponse.items)
      setCompteurs(reponse.counts)
    } catch (e: unknown) {
      setListe([])
      setErreur(e instanceof Error ? e.message : 'Les avis boutique n’ont pas pu être chargés.')
    }
  }, [onglet])

  useEffect(() => {
    setListe(null)
    void charger()
  }, [charger])

  const decider = async (avis: AdminShopReview, status: ReviewStatus, motif = '', reponse?: string) => {
    setEnCours(avis.id)
    setErreur('')
    try {
      await decideAdminShopReview(avis.id, status, motif, reponse)
      await charger()
    } catch (e: unknown) {
      setErreur(e instanceof Error ? e.message : 'La décision n’a pas pu être enregistrée.')
    } finally {
      setEnCours('')
    }
  }

  const visibles = useMemo(
    () => (liste ?? []).filter((a) => matches([a.author, a.orderNumber, a.title ?? '', a.body].join(' '), query)),
    [liste, query],
  )

  return (
    <section className="mt-10 border-t border-filet pt-8">
      <h2 className="text-[17px] text-encre">Avis sur l’achat</h2>
      <p className={`mt-1 ${MUTED}`}>
        Déposés depuis le lien unique du courriel de livraison. Une fois publiés, ils alimentent la note globale et le
        carrousel de l’accueil.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-filet bg-white px-4 py-3">
        {ONGLETS_AVIS.map((o) => (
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
      </div>

      {erreur && (
        <p
          role="alert"
          className="mt-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]"
        >
          {erreur}
        </p>
      )}

      <div className="mt-4 flex flex-col gap-4">
        {liste === null ? (
          <p className={MUTED}>Chargement…</p>
        ) : visibles.length === 0 ? (
          <Card>
            <p className={MUTED}>
              {query
                ? 'Aucun avis boutique ne correspond à cette recherche.'
                : onglet === 'pending'
                  ? 'Rien en attente. Tous les avis sur l’achat ont été relus.'
                  : 'Aucun avis boutique dans cet onglet.'}
            </p>
          </Card>
        ) : (
          visibles.map((avis) => (
            <AvisBoutique
              key={avis.id}
              avis={avis}
              occupe={enCours === avis.id}
              onDecision={(status, motif, reponse) => decider(avis, status, motif, reponse)}
            />
          ))
        )}
      </div>
    </section>
  )
}

function AvisBoutique({
  avis,
  occupe,
  onDecision,
}: {
  avis: AdminShopReview
  occupe: boolean
  onDecision: (status: ReviewStatus, motif?: string, reponse?: string) => void
}) {
  const [refusOuvert, setRefusOuvert] = useState(false)
  const [motif, setMotif] = useState('')
  const [reponseOuverte, setReponseOuverte] = useState(false)
  const [reponse, setReponse] = useState(avis.reply ?? '')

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
            {avis.orderNumber && (
              <>
                <Link to={`/commandes/${avis.orderNumber}`} className="underline-offset-4 hover:underline">
                  {avis.orderNumber}
                </Link>
                {' · '}
              </>
            )}
            {avis.customerEmail && <>{avis.customerEmail} · </>}
            {dateAvis(avis.createdAt)}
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
            <>
              <button
                type="button"
                className={BTN_GHOST}
                disabled={occupe}
                onClick={() => setReponseOuverte((v) => !v)}
                aria-expanded={reponseOuverte}
              >
                <MessageSquare size={15} aria-hidden="true" />
                {avis.reply ? 'Modifier la réponse' : 'Répondre'}
              </button>
              <button type="button" className={BTN_TEXT} disabled={occupe} onClick={() => onDecision('pending')}>
                Remettre en attente
              </button>
            </>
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

      {avis.reply && !reponseOuverte && (
        <div className="mt-3 border-l-2 border-encre bg-fond py-2 pl-3">
          <p className="text-[11px] uppercase tracking-[.1em] text-ardoise">
            Réponse publiée{avis.replyAt && <> · {dateAvis(avis.replyAt)}</>}
          </p>
          <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-encre">{avis.reply}</p>
        </div>
      )}

      {reponseOuverte && (
        <div className="mt-4 border-t border-filet-clair pt-4">
          <label htmlFor={`reponse-boutique-${avis.id}`} className="mb-1.5 block text-[12px] text-ardoise">
            Réponse publique — elle s’affichera sous l’avis sur l’accueil, signée ROSERA.
          </label>
          <textarea
            id={`reponse-boutique-${avis.id}`}
            value={reponse}
            onChange={(e) => setReponse(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Merci d’avoir pris le temps de nous écrire…"
            className={`${INPUT} resize-y`}
          />
          <p className="mt-1 text-[11px] text-ardoise">{reponse.length} / 1000 caractères.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={BTN}
              disabled={occupe || reponse.trim() === ''}
              onClick={() => {
                onDecision(avis.status, avis.moderationNote ?? '', reponse.trim())
                setReponseOuverte(false)
              }}
            >
              Publier la réponse
            </button>
            {avis.reply && (
              <button
                type="button"
                className={BTN_TEXT}
                disabled={occupe}
                onClick={() => {
                  // Chaîne vide : le serveur distingue « ne touche pas » de
                  // « efface », et c’est bien un effacement qu’on demande.
                  onDecision(avis.status, avis.moderationNote ?? '', '')
                  setReponse('')
                  setReponseOuverte(false)
                }}
              >
                Retirer la réponse
              </button>
            )}
            <button type="button" className={BTN_TEXT} onClick={() => setReponseOuverte(false)}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {refusOuvert && (
        <div className="mt-4 border-t border-filet-clair pt-4">
          <label htmlFor={`motif-boutique-${avis.id}`} className="mb-1.5 block text-[12px] text-ardoise">
            Motif du refus — il reste au dossier, pour pouvoir répondre à la cliente.
          </label>
          <input
            id={`motif-boutique-${avis.id}`}
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            maxLength={500}
            placeholder="Hors sujet, propos injurieux, données personnelles…"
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
