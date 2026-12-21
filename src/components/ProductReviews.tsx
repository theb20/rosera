import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Star } from 'lucide-react'
import TurnstileWidget from './TurnstileWidget'
import type { Product } from '../data/products'
import { ROUTES } from '../routes'
import {
  REVIEW_LIMITS,
  eligibleOrders,
  fetchReviews,
  reviewDate,
  submitReview,
  type ProductReview,
} from '../lib/reviews'
import { useTurnstile } from '../lib/useTurnstile'

/**
 * Avis d’un produit : ce qui a été écrit, et de quoi écrire à son tour.
 *
 * Le droit d’écrire appartient aux acheteuses. La boutique ne le décide
 * pas — le serveur vérifie la commande, sa livraison et le fait que
 * l’article en faisait partie — mais elle le montre : proposer un
 * formulaire à tout le monde pour refuser à l’envoi est une promesse faite
 * pour rien.
 *
 * Un avis déposé n’apparaît pas tout de suite. La page le dit au moment de
 * l’envoi : sans cela, l’autrice cherche son texte, ne le trouve pas, et
 * l’écrit une seconde fois.
 */
export default function ProductReviews({ product }: { product: Product }) {
  const [avis, setAvis] = useState<ProductReview[] | null>(null)
  const [erreurChargement, setErreurChargement] = useState('')
  const [ouvert, setOuvert] = useState(false)
  const [recu, setRecu] = useState('')

  // Les commandes de cet appareil qui ouvrent le droit d’écrire.
  const commandes = useMemo(() => eligibleOrders(product.id), [product.id])

  useEffect(() => {
    let actif = true
    setAvis(null)
    setErreurChargement('')
    setOuvert(false)
    setRecu('')
    fetchReviews(product.id)
      .then((liste) => actif && setAvis(liste.items))
      .catch(() => actif && setErreurChargement('Les avis n’ont pas pu être chargés.'))
    return () => {
      actif = false
    }
  }, [product.id])

  const moyenne = product.reviews > 0 ? product.rating : 0
  const repartition = useMemo(() => compterParNote(avis ?? []), [avis])

  return (
    <section id="avis" className="relative isolate border-t border-[#f5f5f6] py-16">
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[url('https://i.pinimg.com/1200x/f5/66/41/f566413fdc374bced6d1a8e716f42b48.jpg')] bg-cover bg-center"
      />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-white/85" />

      <div className="mx-auto max-w-[1280px] px-6 max-md:px-4">
        <h2 className="text-[11px] uppercase tracking-[.2em] text-[#6b6b73]">Avis des clientes</h2>

        <div className="mt-8 grid gap-10 md:grid-cols-[260px_1fr]">
          <div>
            {product.reviews > 0 ? (
              <>
                <p className="text-[46px] leading-none text-[#111113]">
                  {moyenne.toFixed(1)}
                  <span className="text-[18px] text-[#6b6b73]">/5</span>
                </p>
                <div className="mt-3">
                  <Etoiles note={moyenne} taille={16} />
                </div>
                <p className="mt-2 text-xs text-[#6b6b73]">
                  Sur {product.reviews} avis publié{product.reviews === 1 ? '' : 's'}
                </p>
                {/* Répartition : une moyenne de 4 sur deux avis à 5 et à 3
                    ne décrit aucune des deux expériences. */}
                {avis && avis.length > 0 && (
                  <ul className="mt-5 flex flex-col gap-1.5">
                    {[5, 4, 3, 2, 1].map((note) => (
                      <li key={note} className="flex items-center gap-2 text-[11px] text-[#6b6b73]">
                        <span className="w-6 tabular-nums">{note}★</span>
                        <span className="h-1.5 flex-1 rounded-full bg-[#f5f5f6]">
                          <span
                            className="block h-1.5 rounded-full bg-[#111113]"
                            style={{ width: `${avis.length ? (repartition[note] / avis.length) * 100 : 0}%` }}
                          />
                        </span>
                        <span className="w-5 text-right tabular-nums">{repartition[note]}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <p className="text-[46px] leading-none text-[#d9d9de]">—</p>
                <p className="mt-3 text-xs leading-relaxed text-[#6b6b73]">
                  Aucun avis publié pour l’instant. Le premier sera celui d’une acheteuse.
                </p>
              </>
            )}

            <div className="mt-6">
              {commandes.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setOuvert((v) => !v)}
                  aria-expanded={ouvert}
                  className="h-11 w-full border border-[#111113] px-5 text-[11px] uppercase tracking-[.14em] text-[#111113] transition-colors hover:bg-[#111113] hover:text-white"
                >
                  {ouvert ? 'Fermer' : 'Donner mon avis'}
                </button>
              ) : (
                /*
                  Pas de bouton grisé : un bouton qu’on ne peut pas actionner
                  n’apprend rien. On dit la règle, et le chemin pour y venir.
                */
                <p className="border border-dashed border-[#d9d9de] px-4 py-4 text-[12px] leading-relaxed text-[#6b6b73]">
                  Seules les personnes ayant reçu ce produit peuvent le noter. Si vous l’avez commandé,
                  retrouvez la commande depuis{' '}
                  <Link to={ROUTES.trackOrder} className="underline underline-offset-4 hover:text-[#111113]">
                    Suivre ma commande
                  </Link>{' '}
                  — le lien s’ouvrira ici une fois la livraison constatée.
                </p>
              )}
            </div>
          </div>

          <div>
            {ouvert && commandes.length > 0 && (
              <Formulaire
                productId={product.id}
                commandes={commandes.map((o) => o.number)}
                onEnvoye={(message) => {
                  setRecu(message)
                  setOuvert(false)
                }}
              />
            )}

            {recu && (
              <p role="status" className="mb-6 border border-[#111113] bg-white px-4 py-3 text-[13px] leading-relaxed text-[#111113]">
                {recu}
              </p>
            )}

            {erreurChargement ? (
              <p role="alert" className="text-sm text-[#6b6b73]">
                {erreurChargement}
              </p>
            ) : avis === null ? (
              <p className="text-sm text-[#6b6b73]">Chargement des avis…</p>
            ) : avis.length === 0 ? (
              <div className="grid place-items-center border border-dashed border-[#d9d9de] px-6 py-14 text-center">
                <p className="max-w-[420px] text-sm leading-relaxed text-[#6b6b73]">
                  Aucun avis n’est encore publié sur ce produit.
                </p>
              </div>
            ) : (
              <ol className="flex flex-col gap-6">
                {avis.map((item) => (
                  <li key={item.id} className="border-b border-[#f5f5f6] pb-6 last:border-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <Etoiles note={item.rating} taille={14} />
                      <span className="text-[13px] font-medium text-[#111113]">{item.author}</span>
                      {/* Achat vérifié : c’est la règle du serveur, pas une
                          mention décorative — aucun avis ne peut être publié
                          sans commande livrée. */}
                      <span className="rounded-sm bg-[#f5f5f6] px-2 py-0.5 text-[10px] uppercase tracking-[.1em] text-[#6b6b73]">
                        Achat vérifié
                      </span>
                      <time dateTime={item.publishedAt ?? item.createdAt} className="text-[11px] text-[#6b6b73]">
                        {reviewDate(item.publishedAt ?? item.createdAt)}
                      </time>
                    </div>
                    {item.title && <p className="mt-2 text-[15px] text-[#111113]">{item.title}</p>}
                    <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#2a2a2e]">{item.body}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function Formulaire({
  productId,
  commandes,
  onEnvoye,
}: {
  productId: string
  commandes: string[]
  onEnvoye: (message: string) => void
}) {
  const [commande, setCommande] = useState(commandes[0])
  const [note, setNote] = useState(0)
  const [survol, setSurvol] = useState(0)
  const [auteur, setAuteur] = useState('')
  const [titre, setTitre] = useState('')
  const [texte, setTexte] = useState('')
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const turnstile = useTurnstile()

  const restants = REVIEW_LIMITS.bodyMin - texte.trim().length

  const envoyer = async (event: FormEvent) => {
    event.preventDefault()
    if (note < 1) {
      setErreur('Choisissez une note, de une à cinq étoiles.')
      return
    }
    if (auteur.trim() === '') {
      setErreur('Indiquez le nom qui signera votre avis.')
      return
    }
    if (restants > 0) {
      setErreur(`Encore ${restants} caractère${restants === 1 ? '' : 's'} : un avis trop court n’aide personne.`)
      return
    }
    if (!turnstile.token) {
      setErreur('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setErreur('')
    setEnvoi(true)
    try {
      const recu = await submitReview(productId, {
        orderNumber: commande,
        author: auteur,
        rating: note,
        title: titre,
        body: texte,
      }, turnstile.token)
      onEnvoye(recu.message)
    } catch (error: unknown) {
      setErreur(error instanceof Error ? error.message : 'Votre avis n’a pas pu être envoyé.')
    } finally {
      setEnvoi(false)
      turnstile.reset()
    }
  }

  const CHAMP =
    'w-full border border-[#d9d9de] bg-white px-3 py-2.5 text-sm text-[#111113] outline-none transition-colors placeholder:text-[#d9d9de] focus:border-[#111113]'

  return (
    <form onSubmit={envoyer} noValidate className="mb-8 border border-[#111113] bg-white p-5">
      <p className="text-[11px] uppercase tracking-[.14em] text-[#6b6b73]">Votre avis</p>

      {commandes.length > 1 && (
        <div className="mt-4">
          <label htmlFor="avis-commande" className="mb-1.5 block text-[12px] text-[#6b6b73]">
            Commande concernée
          </label>
          <select
            id="avis-commande"
            value={commande}
            onChange={(e) => setCommande(e.target.value)}
            className={CHAMP}
          >
            {commandes.map((numero) => (
              <option key={numero} value={numero}>
                {numero}
              </option>
            ))}
          </select>
        </div>
      )}

      <fieldset className="mt-4">
        <legend className="mb-1.5 text-[12px] text-[#6b6b73]">Votre note</legend>
        {/* Cinq boutons radio déguisés en étoiles : le clavier et les
            lecteurs d’écran voient un vrai choix, pas cinq icônes. */}
        <div className="flex items-center gap-1" onMouseLeave={() => setSurvol(0)}>
          {[1, 2, 3, 4, 5].map((valeur) => (
            <label
              key={valeur}
              className="cursor-pointer p-0.5"
              onMouseEnter={() => setSurvol(valeur)}
              title={`${valeur} sur 5`}
            >
              <input
                type="radio"
                name="note"
                value={valeur}
                checked={note === valeur}
                onChange={() => setNote(valeur)}
                className="sr-only"
              />
              <Star
                size={26}
                strokeWidth={1.4}
                aria-hidden="true"
                className={valeur <= (survol || note) ? 'fill-[#111113] text-[#111113]' : 'text-[#d9d9de]'}
              />
              <span className="sr-only">{valeur} étoile{valeur === 1 ? '' : 's'}</span>
            </label>
          ))}
          {note > 0 && <span className="ml-2 text-[12px] text-[#6b6b73]">{note}/5</span>}
        </div>
      </fieldset>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="avis-auteur" className="mb-1.5 block text-[12px] text-[#6b6b73]">
            Votre nom, tel qu’il s’affichera
          </label>
          <input
            id="avis-auteur"
            value={auteur}
            onChange={(e) => setAuteur(e.target.value)}
            maxLength={REVIEW_LIMITS.authorMax}
            placeholder="Awa K."
            autoComplete="nickname"
            className={CHAMP}
          />
        </div>
        <div>
          <label htmlFor="avis-titre" className="mb-1.5 block text-[12px] text-[#6b6b73]">
            Titre <span className="text-[#d9d9de]">(facultatif)</span>
          </label>
          <input
            id="avis-titre"
            value={titre}
            onChange={(e) => setTitre(e.target.value)}
            maxLength={REVIEW_LIMITS.titleMax}
            placeholder="Tenue remarquable"
            className={CHAMP}
          />
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor="avis-texte" className="mb-1.5 block text-[12px] text-[#6b6b73]">
          Votre expérience
        </label>
        <textarea
          id="avis-texte"
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          maxLength={REVIEW_LIMITS.bodyMax}
          rows={5}
          placeholder="Tenue, sillage, texture, ce que vous en avez pensé à l’usage…"
          aria-describedby="avis-compteur"
          className={`${CHAMP} resize-y`}
        />
        <p id="avis-compteur" className="mt-1.5 text-[11px] text-[#6b6b73]">
          {restants > 0
            ? `Encore ${restants} caractère${restants === 1 ? '' : 's'} avant de pouvoir envoyer.`
            : `${texte.trim().length} / ${REVIEW_LIMITS.bodyMax} caractères.`}
        </p>
      </div>

      <div className="mt-5">
        <TurnstileWidget action="review" onToken={turnstile.setToken} resetKey={turnstile.resetKey} />
      </div>
      {erreur && (
        <p role="alert" className="mt-3 text-[13px] leading-snug text-[#b11c47]">
          {erreur}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={envoi || !turnstile.token}
          className="h-11 border border-[#111113] bg-[#111113] px-6 text-[11px] uppercase tracking-[.14em] text-white transition-opacity hover:opacity-85 disabled:opacity-40"
        >
          {envoi ? 'Envoi…' : 'Envoyer mon avis'}
        </button>
        <p className="text-[11px] leading-relaxed text-[#6b6b73]">
          Relu par la maison avant publication. Votre adresse n’est jamais affichée.
        </p>
      </div>
    </form>
  )
}

function Etoiles({ note, taille = 14 }: { note: number; taille?: number }) {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label={`${note.toFixed(1)} sur 5`}>
      {Array.from({ length: 5 }).map((_, index) => (
        <Star
          key={index}
          size={taille}
          strokeWidth={1.4}
          aria-hidden="true"
          className={index < Math.round(note) ? 'fill-[#111113] text-[#111113]' : 'text-[#d9d9de]'}
        />
      ))}
    </span>
  )
}

function compterParNote(avis: ProductReview[]): Record<number, number> {
  const total: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const item of avis) {
    const note = Math.min(5, Math.max(1, Math.round(item.rating)))
    total[note] += 1
  }
  return total
}
