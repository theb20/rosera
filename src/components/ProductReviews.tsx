import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Star } from 'lucide-react'
import TurnstileWidget from './TurnstileWidget'
import { resolveMediaUrl } from '../lib/api'
import type { Product } from '../data/products'
import { ROUTES } from '../routes'
import {
  REVIEW_LIMITS,
  eligibleOrders,
  fetchReviews,
  reviewDate,
  submitReview,
  uploadReviewPhotos,
  voteReviewHelpful,
  type ProductReview,
  type ReviewSort,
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

  // Tri et filtres. Ils vivent ici et non dans l’URL : la fiche produit a
  // déjà son adresse, et un tri d’avis n’est pas un état qu’on partage.
  const [tri, setTri] = useState<ReviewSort>('recent')
  const [noteFiltre, setNoteFiltre] = useState(0)
  const [page, setPage] = useState(1)
  const [chargeSuite, setChargeSuite] = useState(false)

  // Répartition et total viennent du serveur : ils décrivent le produit
  // entier, là où la page n’en montre qu’une tranche.
  const [repartition, setRepartition] = useState<Record<string, number>>({})
  const [total, setTotal] = useState(0)
  const [moyenneServeur, setMoyenneServeur] = useState(0)
  const [correspondants, setCorrespondants] = useState(0)
  const [encore, setEncore] = useState(false)

  // Les commandes de cet appareil qui ouvrent le droit d’écrire.
  const commandes = useMemo(() => eligibleOrders(product.id), [product.id])

  // Changer de produit remet tout à zéro, y compris le tri : garder
  // « les plus utiles » d’un parfum sur le suivant n’a aucun sens.
  useEffect(() => {
    setTri('recent')
    setNoteFiltre(0)
    setPage(1)
    setOuvert(false)
    setRecu('')
  }, [product.id])

  useEffect(() => {
    let actif = true
    if (page === 1) setAvis(null)
    setErreurChargement('')
    fetchReviews(product.id, { tri, note: noteFiltre, page })
      .then((liste) => {
        if (!actif) return
        // Page 1 remplace, les suivantes s’ajoutent : « Voir plus » doit
        // allonger la liste, pas la remplacer.
        setAvis((precedents) => (page === 1 ? liste.items : [...(precedents ?? []), ...liste.items]))
        setRepartition(liste.distribution)
        setTotal(liste.count)
        setMoyenneServeur(liste.average)
        setCorrespondants(liste.matching)
        setEncore(liste.hasMore)
      })
      .catch(() => actif && setErreurChargement('Les avis n’ont pas pu être chargés.'))
      .finally(() => actif && setChargeSuite(false))
    return () => {
      actif = false
    }
  }, [product.id, tri, noteFiltre, page])

  /* La moyenne vient du serveur quand il en donne une : le produit porte
     une copie dénormalisée, qui peut dater d’avant la dernière
     modération. */
  const moyenne = total > 0 ? moyenneServeur : 0
  const nombreAvis = total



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
            {nombreAvis > 0 ? (
              <>
                <p className="text-[46px] leading-none text-[#111113]">
                  {moyenne.toFixed(1)}
                  <span className="text-[18px] text-[#6b6b73]">/5</span>
                </p>
                <div className="mt-3">
                  <Etoiles note={moyenne} taille={16} />
                </div>
                <p className="mt-2 text-xs text-[#6b6b73]">
                  Sur {nombreAvis} avis publié{nombreAvis === 1 ? '' : 's'}
                </p>
                {/* Répartition : une moyenne de 4 sur deux avis à 5 et à 3
                    ne décrit aucune des deux expériences.

                    Chaque barre filtre, parce que c’est le geste qu’on a
                    en la regardant : on cherche ce que disent celles qui
                    ont mis deux étoiles. */}
                <ul className="mt-5 flex flex-col gap-1.5">
                  {[5, 4, 3, 2, 1].map((note) => {
                    const combien = repartition[String(note)] ?? 0
                    const actif = noteFiltre === note
                    return (
                      <li key={note}>
                        <button
                          type="button"
                          disabled={combien === 0}
                          aria-pressed={actif}
                          onClick={() => {
                            setNoteFiltre(actif ? 0 : note)
                            setPage(1)
                          }}
                          className={`flex w-full items-center gap-2 text-[11px] transition-colors disabled:cursor-default ${
                            actif ? 'text-[#111113]' : 'text-[#6b6b73]'
                          } ${combien > 0 ? 'hover:text-[#111113]' : 'opacity-50'}`}
                        >
                          <span className="w-6 tabular-nums">{note}★</span>
                          <span className="h-1.5 flex-1 rounded-full bg-[#f5f5f6]">
                            <span
                              className={`block h-1.5 rounded-full ${actif ? 'bg-[#111113]' : 'bg-[#6b6b73]'}`}
                              style={{ width: `${nombreAvis ? (combien / nombreAvis) * 100 : 0}%` }}
                            />
                          </span>
                          <span className="w-5 text-right tabular-nums">{combien}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {noteFiltre > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setNoteFiltre(0)
                      setPage(1)
                    }}
                    className="mt-3 text-[11px] text-[#6b6b73] underline underline-offset-4 hover:text-[#111113]"
                  >
                    Afficher toutes les notes
                  </button>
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
              <>
                {/* Le tri n’apparaît qu’avec de quoi trier : trois avis
                    rangés de six façons donnent six fois la même liste. */}
                {nombreAvis > 2 && (
                  <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-[#f5f5f6] pb-4">
                    {(
                      [
                        ['recent', 'Les plus récents'],
                        ['utile', 'Les plus utiles'],
                        ['meilleur', 'Les mieux notés'],
                        ['severe', 'Les plus sévères'],
                        ['photos', 'Avec photo'],
                      ] as Array<[ReviewSort, string]>
                    ).map(([cle, libelle]) => (
                      <button
                        key={cle}
                        type="button"
                        aria-pressed={tri === cle}
                        onClick={() => {
                          setTri(cle)
                          setPage(1)
                        }}
                        className={`border px-3 py-1.5 text-[11px] uppercase tracking-[.1em] transition-colors ${
                          tri === cle
                            ? 'border-[#111113] bg-[#111113] text-white'
                            : 'border-[#d9d9de] text-[#6b6b73] hover:border-[#111113] hover:text-[#111113]'
                        }`}
                      >
                        {libelle}
                      </button>
                    ))}
                  </div>
                )}

                {noteFiltre > 0 && (
                  <p className="mb-5 text-[12px] text-[#6b6b73]">
                    {correspondants} avis à {noteFiltre}★ sur {nombreAvis}.
                  </p>
                )}

                <ol className="flex flex-col gap-6">
                  {avis.map((item) => (
                    <AvisPublie key={item.id} avis={item} productId={product.id} />
                  ))}
                </ol>

                {encore && (
                  <button
                    type="button"
                    disabled={chargeSuite}
                    onClick={() => {
                      setChargeSuite(true)
                      setPage((p) => p + 1)
                    }}
                    className="mt-8 h-11 w-full border border-[#111113] px-5 text-[11px] uppercase tracking-[.14em] text-[#111113] transition-colors hover:bg-[#111113] hover:text-white disabled:opacity-50"
                  >
                    {chargeSuite ? 'Chargement…' : 'Voir plus d’avis'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/*
Un avis publié.

Trois choses s’ajoutent au texte, et chacune répond à une question que se
pose celle qui hésite : à quoi ça ressemble vraiment (les photos), est-ce
que ça a aidé quelqu’un d’autre (le vote), et qu’en dit la maison (la
réponse).
*/
function AvisPublie({ avis, productId }: { avis: ProductReview; productId: string }) {
  const [utiles, setUtiles] = useState(avis.helpful)
  const [vote, setVote] = useState(false)
  const [envoi, setEnvoi] = useState(false)
  const [agrandie, setAgrandie] = useState<string | null>(null)

  const voter = async () => {
    if (vote || envoi) return
    setEnvoi(true)
    try {
      // On affiche le compte rendu par le serveur, jamais `utiles + 1` :
      // un vote déjà enregistré depuis un autre onglet ferait afficher un
      // nombre faux, qui se corrigerait au prochain chargement.
      setUtiles(await voteReviewHelpful(productId, avis.id))
      setVote(true)
    } catch {
      // Un vote perdu ne mérite pas d’alerte : rien n’est en jeu pour
      // celle qui lit, et le bouton reste disponible.
    } finally {
      setEnvoi(false)
    }
  }

  const quand = avis.publishedAt ?? avis.createdAt

  return (
    <li className="border-b border-[#f5f5f6] pb-6 last:border-0">
      <div className="flex flex-wrap items-center gap-3">
        <Etoiles note={avis.rating} taille={14} />
        <span className="text-[13px] font-medium text-[#111113]">{avis.author}</span>
        {/* Achat vérifié : c’est la règle du serveur, pas une mention
            décorative — aucun avis ne peut être publié sans commande
            livrée. */}
        <span className="rounded-sm bg-[#f5f5f6] px-2 py-0.5 text-[10px] uppercase tracking-[.1em] text-[#6b6b73]">
          Achat vérifié
        </span>
        <time dateTime={quand} className="text-[11px] text-[#6b6b73]">
          {reviewDate(quand)}
        </time>
      </div>

      {avis.title && <p className="mt-2 text-[15px] text-[#111113]">{avis.title}</p>}
      <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#2a2a2e]">{avis.body}</p>

      {avis.photos.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {avis.photos.map((photo) => (
            <li key={photo}>
              <button
                type="button"
                onClick={() => setAgrandie(resolveMediaUrl(photo))}
                className="block h-20 w-20 overflow-hidden border border-[#f5f5f6] transition-opacity hover:opacity-80"
              >
                <img
                  src={resolveMediaUrl(photo)}
                  alt={`Photo envoyée par ${avis.author}`}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}

      {avis.reply && (
        /* La réponse est en retrait et marquée : sans cela, on la lit comme
           la suite de l’avis, et la maison semble se donner raison
           elle-même. */
        <div className="mt-4 border-l-2 border-[#111113] bg-white/70 py-3 pl-4">
          <p className="text-[11px] uppercase tracking-[.14em] text-[#6b6b73]">
            Réponse de ROSERA
            {avis.replyAt && <span className="normal-case tracking-normal"> · {reviewDate(avis.replyAt)}</span>}
          </p>
          <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#2a2a2e]">{avis.reply}</p>
        </div>
      )}

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void voter()}
          disabled={vote || envoi}
          className="text-[11px] text-[#6b6b73] underline underline-offset-4 transition-colors hover:text-[#111113] disabled:no-underline disabled:opacity-70"
        >
          {vote ? 'Merci' : 'Cet avis m’a été utile'}
        </button>
        {utiles > 0 && (
          <span className="text-[11px] text-[#6b6b73]">
            {utiles} personne{utiles === 1 ? '' : 's'} l’ont trouvé utile
          </span>
        )}
      </div>

      {agrandie && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Photo en grand"
          onClick={() => setAgrandie(null)}
          className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-black/80 p-6"
        >
          <img src={agrandie} alt="" className="max-h-full max-w-full object-contain" />
        </div>
      )}
    </li>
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
  // Photos : les adresses rendues par le serveur, et les aperçus locaux.
  // Les deux listes avancent ensemble, l’aperçu n’étant qu’un objectURL.
  const [photos, setPhotos] = useState<string[]>([])
  const [apercus, setApercus] = useState<string[]>([])
  const [envoiPhoto, setEnvoiPhoto] = useState(false)
  const turnstile = useTurnstile()

  // Les aperçus sont des objectURL : sans révocation, chaque image reste
  // en mémoire jusqu’au rechargement de la page.
  useEffect(() => () => apercus.forEach((url) => URL.revokeObjectURL(url)), [apercus])

  const ajouterPhotos = async (fichiers: FileList | null) => {
    if (!fichiers || fichiers.length === 0) return
    const choisies = Array.from(fichiers)
    if (photos.length + choisies.length > REVIEW_LIMITS.photosMax) {
      setErreur(`${REVIEW_LIMITS.photosMax} photos au maximum.`)
      return
    }
    const tropLourde = choisies.find((f) => f.size > REVIEW_LIMITS.photoOctetsMax)
    if (tropLourde) {
      // Refusé ici plutôt qu’après l’envoi : inutile de faire monter
      // 20 Mo sur une connexion mobile pour s’entendre dire non.
      setErreur(`« ${tropLourde.name} » dépasse 5 Mo.`)
      return
    }
    setErreur('')
    setEnvoiPhoto(true)
    try {
      const adresses = await uploadReviewPhotos(productId, commande, choisies)
      setPhotos((p) => [...p, ...adresses])
      setApercus((p) => [...p, ...choisies.map((f) => URL.createObjectURL(f))])
    } catch (error: unknown) {
      setErreur(error instanceof Error ? error.message : 'La photo n’a pas pu être envoyée.')
    } finally {
      setEnvoiPhoto(false)
    }
  }

  const retirerPhoto = (index: number) => {
    URL.revokeObjectURL(apercus[index])
    setPhotos((p) => p.filter((_, i) => i !== index))
    setApercus((p) => p.filter((_, i) => i !== index))
  }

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
        photos,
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

      {/* Photos. Facultatives, et dites comme telles : une acheteuse qui
          croit devoir en joindre une n’écrira rien depuis son ordinateur. */}
      <div className="mt-4">
        <p className="mb-1.5 text-[12px] text-[#6b6b73]">
          Photos (facultatif) — jusqu’à {REVIEW_LIMITS.photosMax}, 5 Mo chacune
        </p>
        <ul className="flex flex-wrap items-center gap-2">
          {apercus.map((apercu, index) => (
            <li key={apercu} className="relative">
              <img src={apercu} alt="" className="h-16 w-16 border border-[#d9d9de] object-cover" />
              <button
                type="button"
                onClick={() => retirerPhoto(index)}
                aria-label={`Retirer la photo ${index + 1}`}
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-[#111113] bg-white text-[11px] leading-none text-[#111113]"
              >
                ×
              </button>
            </li>
          ))}
          {photos.length < REVIEW_LIMITS.photosMax && (
            <li>
              <label
                className={`grid h-16 w-16 cursor-pointer place-items-center border border-dashed border-[#d9d9de] text-[11px] text-[#6b6b73] transition-colors hover:border-[#111113] hover:text-[#111113] ${
                  envoiPhoto ? 'opacity-50' : ''
                }`}
              >
                {envoiPhoto ? '…' : '+'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
                  multiple
                  disabled={envoiPhoto}
                  onChange={(e) => {
                    void ajouterPhotos(e.target.files)
                    // Le champ est vidé pour que choisir deux fois la même
                    // image déclenche bien un second `change`.
                    e.target.value = ''
                  }}
                  className="sr-only"
                />
              </label>
            </li>
          )}
        </ul>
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

