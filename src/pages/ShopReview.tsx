import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import Seo from '../components/Seo'
import TurnstileWidget from '../components/TurnstileWidget'
import { useTurnstile } from '../lib/useTurnstile'
import { ROUTES } from '../routes'
import {
  AVIS_AUTEUR_MAX,
  AVIS_CORPS_MAX,
  AVIS_CORPS_MIN,
  AVIS_TITRE_MAX,
  fetchInvitation,
  submitShopReview,
  type InvitationRefus,
} from '../lib/shopReviews'

/**
 * La page du lien unique : « comment s’est passé votre achat ? »
 *
 * Elle n’est atteignable que par le lien du courrier de livraison, qui porte
 * un jeton propre à la commande. Rien n’y est protégé par un compte : il n’y
 * en a pas, et en demander un ici ferait perdre les trois quarts des
 * réponses.
 *
 * Le jeton est lu dans l’adresse, jamais affiché, et l’état de l’invitation
 * est demandé avant d’ouvrir le formulaire. C’est ce qui permet de dire
 * « vous avez déjà répondu » plutôt que de laisser écrire trois paragraphes
 * pour un refus à l’envoi.
 *
 * La page porte `noindex` : une adresse par commande, sans contenu public,
 * n’a rien à faire dans un index — et un moteur qui l’explorerait ferait
 * connaître la forme des liens.
 */
export default function ShopReview() {
  const { numero = '' } = useParams()
  const [parametres] = useSearchParams()
  const jeton = parametres.get('jeton') ?? ''
  const turnstile = useTurnstile()

  const [etat, setEtat] = useState<'chargement' | 'formulaire' | 'refus' | 'merci'>('chargement')
  const [motif, setMotif] = useState<InvitationRefus>('lien-invalide')
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const [note, setNote] = useState(0)
  const [auteur, setAuteur] = useState('')
  const [titre, setTitre] = useState('')
  const [corps, setCorps] = useState('')

  useEffect(() => {
    let vivant = true
    if (!numero || !jeton) {
      setMotif('lien-invalide')
      setEtat('refus')
      return
    }
    fetchInvitation(numero, jeton)
      .then((reponse) => {
        if (!vivant) return
        if (reponse.eligible) {
          setEtat('formulaire')
          return
        }
        setMotif(reponse.reason)
        setEtat('refus')
      })
      .catch(() => {
        if (!vivant) return
        // Une panne réseau n’est pas un lien mort : le dire éviterait à la
        // cliente de jeter un lien parfaitement valable.
        setErreur('La page n’a pas pu vérifier votre lien. Réessayez dans un instant.')
        setMotif('lien-invalide')
        setEtat('refus')
      })
    return () => {
      vivant = false
    }
  }, [numero, jeton])

  const envoyer = async (evenement: FormEvent<HTMLFormElement>) => {
    evenement.preventDefault()
    setErreur('')
    if (note < 1) {
      setErreur('Choisissez une note, de une à cinq étoiles.')
      return
    }
    setEnvoi(true)
    try {
      await submitShopReview(
        {
          orderNumber: numero,
          author: auteur.trim(),
          rating: note,
          title: titre.trim() || undefined,
          body: corps.trim(),
          turnstileToken: turnstile.token,
        },
        jeton,
      )
      setEtat('merci')
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'Votre avis n’a pas pu être transmis.')
      // Un jeton Cloudflare ne sert qu’une fois : on en redemande un.
      turnstile.reset()
    } finally {
      setEnvoi(false)
    }
  }

  const seo = (
    <Seo
      title="Votre avis sur la commande"
      description="Racontez comment s’est passée votre commande ROSERA."
      path={`/avis/${numero}`}
      noindex
    />
  )

  const cadre = (enfants: React.ReactNode) => (
    <main className="mx-auto w-full max-w-[640px] px-6 py-16">
      {seo}
      {enfants}
    </main>
  )

  if (etat === 'chargement') {
    return cadre(<p className="text-center text-sm text-[#6b6b73]">Vérification de votre lien…</p>)
  }

  if (etat === 'merci') {
    return cadre(
      <div className="text-center">
        <h1 className="dancing text-[42px] font-normal text-[#2a2a2e]">Merci</h1>
        <p className="mt-4 text-[14px] leading-relaxed text-[#4a4a52]">
          Votre avis nous est parvenu. Il sera publié après relecture — nous ne retouchons
          jamais un texte, nous vérifions seulement qu’il ne comporte rien d’illégal ni
          d’offensant.
        </p>
        <Link
          to={ROUTES.home}
          className="mt-8 inline-block border-b border-[#2a2a2e] pb-1 text-[11px] uppercase tracking-[0.12em] text-[#2a2a2e]"
        >
          Retour à la boutique
        </Link>
      </div>,
    )
  }

  if (etat === 'refus') {
    const textes: Record<InvitationRefus, { titre: string; corps: string }> = {
      'lien-invalide': {
        titre: 'Ce lien n’est plus valable',
        corps:
          'Il se peut qu’il ait été tronqué par votre messagerie. Ouvrez-le depuis le courrier d’origine, ou écrivez-nous et nous vous en enverrons un autre.',
      },
      'non-livree': {
        titre: 'Votre commande n’est pas encore arrivée',
        corps:
          'Nous préférons attendre que vous l’ayez entre les mains : un avis demandé trop tôt ne dit rien de l’essentiel. Ce lien fonctionnera dès la livraison.',
      },
      'deja-donne': {
        titre: 'Vous avez déjà répondu',
        corps:
          'Un avis par commande, pour que la moyenne garde un sens. Si vous souhaitez corriger le vôtre, écrivez-nous.',
      },
    }
    const texte = textes[motif]
    return cadre(
      <div className="text-center">
        <h1 className="dancing text-[38px] font-normal text-[#2a2a2e]">{texte.titre}</h1>
        <p className="mt-4 text-[14px] leading-relaxed text-[#4a4a52]">{erreur || texte.corps}</p>
        <Link
          to={ROUTES.contact}
          className="mt-8 inline-block border-b border-[#2a2a2e] pb-1 text-[11px] uppercase tracking-[0.12em] text-[#2a2a2e]"
        >
          Nous écrire
        </Link>
      </div>,
    )
  }

  const corpsRestant = AVIS_CORPS_MIN - corps.trim().length

  return cadre(
    <>
      <h1 className="dancing text-[42px] font-normal leading-tight text-[#2a2a2e]">
        Comment cela s’est-il passé&nbsp;?
      </h1>
      <p className="mt-3 text-[14px] leading-relaxed text-[#4a4a52]">
        Commande <span className="font-semibold">{numero}</span>. Parlez du délai, de
        l’emballage, de la remise du colis — ce que vous auriez aimé lire avant de commander.
      </p>

      <form className="mt-10 grid gap-7" onSubmit={(evenement) => void envoyer(evenement)}>
        <fieldset className="grid gap-3">
          <legend className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#2a2a2e]">
            Votre note
          </legend>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((rang) => (
              <button
                key={rang}
                type="button"
                onClick={() => setNote(rang)}
                aria-pressed={note === rang}
                aria-label={`${rang} étoile${rang > 1 ? 's' : ''}`}
                className={`grid h-11 w-11 place-items-center border text-[18px] transition-colors ${
                  note >= rang
                    ? 'border-[#b8860b] bg-[#fdf8ec] text-[#b8860b]'
                    : 'border-[#dcd8d0] text-[#c9c5bc] hover:border-[#2a2a2e]'
                }`}
              >
                ★
              </button>
            ))}
          </div>
        </fieldset>

        <label className="grid gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#2a2a2e]">
            Votre prénom, ou le nom que vous voulez voir affiché
          </span>
          <input
            required
            maxLength={AVIS_AUTEUR_MAX}
            value={auteur}
            onChange={(evenement) => setAuteur(evenement.target.value)}
            placeholder="Awa K."
            className="border-b border-[#2a2a2e] bg-transparent pb-2 text-[15px] outline-none focus:border-[#66002c]"
          />
        </label>

        <label className="grid gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#2a2a2e]">
            Un titre <span className="font-normal normal-case text-[#6b6b73]">(facultatif)</span>
          </span>
          <input
            maxLength={AVIS_TITRE_MAX}
            value={titre}
            onChange={(evenement) => setTitre(evenement.target.value)}
            placeholder="Rapide et bien emballé"
            className="border-b border-[#2a2a2e] bg-transparent pb-2 text-[15px] outline-none focus:border-[#66002c]"
          />
        </label>

        <label className="grid gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#2a2a2e]">
            Votre récit
          </span>
          <textarea
            required
            rows={6}
            maxLength={AVIS_CORPS_MAX}
            value={corps}
            onChange={(evenement) => setCorps(evenement.target.value)}
            placeholder="Colis reçu en deux jours, emballage soigné…"
            className="border border-[#dcd8d0] bg-transparent p-3 text-[15px] leading-relaxed outline-none focus:border-[#66002c]"
          />
          <span className="text-[11px] text-[#6b6b73]">
            {corpsRestant > 0
              ? `Encore ${corpsRestant} caractère${corpsRestant > 1 ? 's' : ''} avant de pouvoir envoyer.`
              : `${corps.trim().length} / ${AVIS_CORPS_MAX} caractères.`}
          </span>
        </label>

        {erreur && (
          <p role="alert" className="border-l-2 border-[#66002c] pl-3 text-[13px] text-[#66002c]">
            {erreur}
          </p>
        )}

        <div className="flex flex-wrap items-end gap-5">
          <button
            disabled={envoi || corpsRestant > 0 || note < 1}
            className="h-12 bg-[#111113] px-8 text-[11px] font-medium uppercase tracking-[0.14em] text-white transition-colors disabled:bg-[#b4b0a8]"
          >
            {envoi ? 'Envoi…' : 'Envoyer mon avis'}
          </button>
          <TurnstileWidget
            onToken={turnstile.setToken}
            resetKey={turnstile.resetKey}
            action="shop-review"
          />
        </div>

        <p className="text-[12px] leading-relaxed text-[#6b6b73]">
          Votre avis est relu avant publication. Seuls votre nom affiché, votre note et votre
          texte apparaissent sur le site&nbsp;: ni votre adresse, ni le détail de la commande.
        </p>
      </form>
    </>,
  )
}
