import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Logo from './Logo'
import { ROUTES } from '../routes'
import { onAppReady } from '../lib/appReady'
import {
  ALL_ACCEPTED,
  ALL_REFUSED,
  REOPEN_EVENT,
  readConsent,
  saveConsent,
} from '../lib/consent'

/**
 * Fenêtre de choix sur les informations gardées dans le navigateur.
 *
 * Trois sorties, de même poids visuel que chez les maisons qui font cela
 * correctement : refuser tient en un clic, au même titre qu’accepter. Un
 * « Tout accepter » voyant à côté d’un refus caché en petit gris serait un
 * consentement arraché, pas donné.
 *
 * `<dialog>.showModal()` apporte le piège à focus, la touche Échap et
 * l’inertie de la page derrière, sans une ligne de script.
 *
 * Échap vaut « Continuer sans accepter ». Essayer de l’empêcher ne marche
 * pas — Chrome accorde une fermeture libre tant que la page n’a reçu aucune
 * interaction, et `preventDefault()` sur `cancel` y reste sans effet
 * (vérifié : la fenêtre se refermait sans que rien ne soit enregistré, et
 * ne revenait qu’au rechargement). Plutôt que de lutter, on donne à la
 * touche le sens le plus protecteur : rien d’optionnel n’est autorisé, le
 * refus est enregistré, et la question ne revient pas harceler le visiteur.
 * Le choix reste modifiable depuis la page Confidentialité.
 */
const CATEGORIES = [
  {
    id: 'necessaire',
    titre: 'Informations nécessaires',
    texte:
      'Votre panier, vos favoris, et vos coordonnées si vous nous avez demandé de les garder. Sans elles la boutique ne fonctionne pas : elles ne peuvent pas être refusées.',
  },
  {
    id: 'personnalisation',
    titre: 'Personnalisation',
    texte:
      'Les fiches que vous venez de consulter, pour vous les remettre sous la main et vous proposer ce qui s’en rapproche.',
  },
  {
    id: 'audience',
    titre: 'Mesure d’audience',
    texte:
      'Le compte des pages vues et des étapes de commande franchies, pour savoir ce qui bloque. Ces mesures sont transmises à Google Analytics, qui dépose un identifiant dans votre navigateur. Refusées, elles ne sont ni collectées ni envoyées.',
  },
] as const

type Reglable = 'personnalisation' | 'audience'

export default function CookieBanner() {
  const dialog = useRef<HTMLDialogElement>(null)
  // Vrai dès qu’une réponse est enregistrée : évite que la fermeture que
  // nous demandons nous-mêmes ne soit relue comme un abandon.
  const repondu = useRef(false)
  const [ouvert, setOuvert] = useState(false)
  const [detail, setDetail] = useState(false)
  const [choix, setChoix] = useState<Record<Reglable, boolean>>(ALL_REFUSED)

  // Premier affichage : la question n’a jamais été tranchée, et la
  // boutique est visible. Voir `lib/appReady` pour la seconde condition.
  useEffect(() => {
    if (readConsent()) return
    return onAppReady(() => setOuvert(true))
  }, [])

  // Réouverture depuis le pied de page ou la page Confidentialité.
  useEffect(() => {
    const rouvrir = () => {
      const actuel = readConsent()
      setChoix(
        actuel
          ? { personnalisation: actuel.personnalisation, audience: actuel.audience }
          : ALL_REFUSED,
      )
      // On rouvre sur le détail : quelqu’un qui revient veut régler, pas
      // relire l’introduction.
      setDetail(Boolean(actuel))
      repondu.current = false
      setOuvert(true)
    }
    window.addEventListener(REOPEN_EVENT, rouvrir)
    return () => window.removeEventListener(REOPEN_EVENT, rouvrir)
  }, [])

  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (ouvert && !node.open) node.showModal()
    if (!ouvert && node.open) node.close()
  }, [ouvert])

  const repondre = (valeurs: { personnalisation: boolean; audience: boolean }) => {
    repondu.current = true
    saveConsent(valeurs)
    setOuvert(false)
  }

  return (
    <dialog
      ref={dialog}
      className="dialogue-consentement"
      aria-labelledby="consentement-titre"
      // Fermeture par Échap : elle vaut refus, et doit être enregistrée
      // comme telle. Sans cela le visiteur garderait une fenêtre fermée
      // mais une question non tranchée, qui reviendrait à chaque page.
      onClose={() => {
        if (!repondu.current) repondre(ALL_REFUSED)
        setOuvert(false)
      }}
    >
      {/* Le cadre noir épais de la maquette : une bordure, pas une image. */}
      <div className="border-[6px] border-[#111113] bg-white">
        <div className="px-10 py-9 max-md:px-5 max-md:py-6">
          <div className="flex items-start justify-between gap-6">
            <Logo variant="wordmark" tone="rose" size={44} mobileSize={36} asLink={false} />
            {/* Refuser est un lien de même lisibilité que les boutons :
                c’est la condition d’un choix libre. */}
            <button
              type="button"
              onClick={() => repondre(ALL_REFUSED)}
              className="shrink-0 pt-1 text-[15px] text-[#111113] underline underline-offset-4 outline-none transition-opacity hover:opacity-60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#66002C] max-md:text-[13px]"
            >
              Continuer sans accepter
            </button>
          </div>

          <h2 id="consentement-titre" className="mt-7 text-[17px] font-semibold text-[#111113] max-md:text-[15px]">
            Vous choisissez ce que ce site garde dans votre navigateur.
          </h2>

          <p className="mt-3 text-[15px] leading-[1.6] text-[#2a2a2e] max-md:text-[13px]">
            ROSERA ne charge aucun script publicitaire, n’a aucun partenaire de ciblage et ne revend aucune
            donnée. Trois catégories seulement, dont une que vous ne pouvez pas refuser :
          </p>

          {/* Liste des catégories. Repliée, elle informe ; dépliée, elle règle. */}
          <ul className="flex flex-col">
            {CATEGORIES.map((c) => {
              const reglable = c.id !== 'necessaire'
              return (
                <li key={c.id} className="text-[15px] leading-[1.6] text-[#2a2a2e] max-md:text-[13px]">
                  <span className="font-semibold text-[#111113]">{c.titre} : </span>
                  {c.texte}
                  {detail && reglable && (
                    <label className=" flex w-fit cursor-pointer items-center gap-3 text-[#111113]">
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={choix[c.id as Reglable]}
                        onChange={(e) =>
                          setChoix((p) => ({ ...p, [c.id as Reglable]: e.target.checked }))
                        }
                      />
                      {/*
                        Interrupteur : le fond s’assombrit et la pastille glisse.

                        `peer-checked:` s’appuie sur le sélecteur frère `~` :
                        il n’atteint donc que le rail, pas la pastille qui est
                        son enfant. Écrit sur la pastille elle-même, il restait
                        sans effet — le fond passait au noir tandis que la
                        pastille ne bougeait pas, et l’interrupteur paraissait
                        cassé. D’où la variante posée sur le rail, qui vise son
                        enfant.
                      */}
                      <span className="relative h-6 w-11 rounded-full bg-[#ebebee] transition-colors peer-checked:bg-[#111113] peer-checked:[&>span]:translate-x-5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#111113]">
                        <span className="absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-white transition-transform" />
                      </span>
                      <span className="text-[13px] uppercase tracking-[.08em]">
                        {choix[c.id as Reglable] ? 'Autorisé' : 'Refusé'}
                      </span>
                    </label>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
            <Link
              to={`${ROUTES.privacy}#cookies`}
              // Aller lire n’est pas accepter : on ferme sans rien
              // autoriser, et le bouton de la page rouvrira le choix.
              onClick={() => repondre(ALL_REFUSED)}
              className="text-[13px] tracking-[.1em] text-[#111113]  transition-opacity hover:opacity-60"
            >
              En savoir plus
            </Link>

            <div className="flex flex-wrap items-center gap-3 max-md:w-full">
              <button
                type="button"
                onClick={() => (detail ? repondre(choix) : setDetail(true))}
                className="h-[52px] border border-[#111113] px-7 text-[13px] uppercase tracking-[.1em] text-[#111113] transition-colors hover:bg-[#f7f5f3] max-md:h-12 max-md:flex-1 max-md:px-4"
              >
                {detail ? 'Enregistrer mes choix' : 'Personnaliser mes choix'}
              </button>
              <button
                type="button"
                onClick={() => repondre(ALL_ACCEPTED)}
                className="h-[52px] bg-bordeaux px-9 text-[13px] uppercase tracking-[.1em] text-white transition-colors hover:bg-bordeaux-clair max-md:h-12 max-md:flex-1 max-md:px-4"
              >
                Tout accepter
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  )
}
