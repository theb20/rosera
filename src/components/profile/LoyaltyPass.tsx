import { useId, useState } from 'react'
import { LOGO_SRC } from '../Logo'
import { SHOP, formatPrice } from '../../config'
import { cardNumber, type LoyaltyState } from '../../lib/loyalty'
import { CARD_PHOTO } from '../../data/loyalty'
import { shareableUrl } from '../../lib/seo'
import { ROUTES } from '../../routes'
import QrCode from './QrCode'

/**
 * Carte de fidélité.
 *
 * Elle est dessinée comme un bon cadeau imprimé : fond bordeaux, un seul mot
 * en très grandes capitales dorées, et par-dessus une écriture manuscrite
 * posée de biais. Le mot est le palier atteint — c’est la seule information
 * qui mérite d’être lue de loin, et elle change avec les achats.
 *
 * Le grand mot est tracé en SVG plutôt qu’en texte mis à l’échelle : un
 * `textLength` le fait occuper exactement la largeur de la carte, que le
 * palier s’écrive « Rosée » ou « Rosera Or ». La dorure est un dégradé
 * appliqué au remplissage, comme une vraie feuille d’or, qui s’éclaire d’un
 * côté et se ternit de l’autre.
 *
 * Elle se retourne : le dos, crème, porte les mentions sur filets — à qui,
 * quel numéro, combien de points. Pour qui a demandé moins d’animations, la
 * bascule est sèche et aucune information ne se perd. Les deux faces
 * existent aussi en texte à plat, sans quoi un lecteur d’écran ne lirait
 * qu’une face pivotée en 3D.
 *
 * Aucune valeur n’est inventée : les points viennent des commandes passées,
 * et tant qu’il n’y en a aucune, la carte le dit.
 */
export default function LoyaltyPass({
  state,
  name,
  email,
}: {
  state: LoyaltyState
  /** Nom de la titulaire. Vide tant que la fiche n’est pas remplie. */
  name: string
  email: string
}) {
  const [flipped, setFlipped] = useState(false)
  const id = useId()

  return (
    <div className="w-full max-w-[520px]">
      {/* La perspective vit sur le parent : posée sur la carte elle-même,
          elle serait recalculée à chaque degré de rotation. */}
      <div className="[perspective:1600px]">
        <div
          className={`relative aspect-[1.9] w-full transition-transform duration-700 ease-out [transform-style:preserve-3d] motion-reduce:transition-none ${
            flipped ? '[transform:rotateY(180deg)]' : ''
          }`}
        >
          <Face hidden={flipped} className="bg-bordeaux">
            <Front state={state} />
          </Face>
          <Face back hidden={!flipped} className="bg-[#f7f5f3]">
            <Back state={state} name={name} email={email} />
          </Face>
        </div>
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-4">
        <button
          type="button"
          onClick={() => setFlipped((v) => !v)}
          aria-expanded={flipped}
          aria-controls={id}
          className="min-h-[44px] text-[12px] uppercase tracking-[.18em] text-[#2a2a2e] underline-offset-4 transition-colors hover:text-[#111113] hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#111113]"
        >
          {flipped ? 'Voir le recto' : 'Voir le détail'}
        </button>
        {!state.pristine && (
          <p className="text-[13px] text-[#6b6b73]">
            {state.points} point{state.points > 1 ? 's' : ''}
          </p>
        )}
      </div>

      <p id={id} className="sr-only">
        {state.pristine
          ? 'Votre carte s’active à votre première commande.'
          : `Palier ${state.tier.name}, ${state.points} points cumulés sur ${state.orders} commande${
              state.orders > 1 ? 's' : ''
            }.${state.next ? ` Encore ${state.remaining} points pour le palier ${state.next.name}.` : ''}`}
      </p>
    </div>
  )
}

/** Une face de la carte : absolue, adossée, masquée au lecteur quand elle est au dos. */
function Face({
  back = false,
  hidden,
  className,
  children,
}: {
  back?: boolean
  hidden: boolean
  className: string
  children: React.ReactNode
}) {
  return (
    <div
      aria-hidden={hidden}
      className={`absolute inset-0 overflow-hidden rounded-[6px] [backface-visibility:hidden] ${className} ${
        back ? '[transform:rotateY(180deg)]' : ''
      }`}
    >
      {children}
    </div>
  )
}

/* ------------------------------------------------------------------ recto */

function Front({ state }: { state: LoyaltyState }) {
  const gold = useId()

  return (
    <div className="relative h-full w-full">
      {/* Le flanc droit : une photographie fondue dans le bordeaux, ou, tant
          qu’il n’y en a pas, un drapé dessiné en CSS. Dans les deux cas le
          masque l’efface progressivement vers la gauche, pour que le texte
          se pose toujours sur une couleur pleine. */}
      <PhotoFlank />

      {/* Filigrane : le monogramme agrandi jusqu’à sortir du cadre, presque
          éteint. Il donne une matière au fond sans se faire lire comme un
          second logo. */}
      <img
        src={LOGO_SRC.light}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[26%] left-[4%] h-[115%] opacity-[.07]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(110%_85%_at_8%_0%,var(--color-bordeaux-clair)_0%,transparent_58%)]"
      />

      <div className="relative flex h-full flex-col justify-between p-6 md:p-7">
        <div className="flex items-center gap-2.5">
          <img src={LOGO_SRC.light} alt="" aria-hidden="true" className="h-[34px] w-auto md:h-[38px]" />
          <p className="text-[8px] uppercase leading-[1.8] tracking-[.24em] text-white/55 md:text-[9px]">
            {SHOP.name}
            <span className="block text-white/35">Les Amis de la Rosera</span>
          </p>
        </div>

        {/* Le bloc central : manuscrit posé de biais, puis le palier en très
            grandes capitales dorées. Le manuscrit chevauche volontairement le
            haut des lettres — c’est ce léger désordre qui fait imprimé. */}
        <div className="relative">
          <p className="font-script relative z-10 ml-[6%] -rotate-[5deg] text-[38px] leading-none text-[#ebebee] md:text-[48px]">
            votre palier
          </p>
          <svg
            viewBox="0 0 300 58"
            role="img"
            aria-label={`Palier ${state.tier.name}`}
            className="-mt-[2%] block w-full"
          >
            <defs>
              {/* Dorure : claire d’un côté, ternie de l’autre, un éclat au
                  milieu. Un aplat doré paraît jaune ; c’est le dégradé qui
                  fait le métal. */}
              <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#6b6b73" />
                <stop offset="35%" stopColor="#ebebee" />
                <stop offset="55%" stopColor="#ebebee" />
                <stop offset="100%" stopColor="#6b6b73" />
              </linearGradient>
            </defs>
            <text
              x="0"
              y="46"
              textLength="300"
              lengthAdjust="spacing"
              fill={`url(#${gold})`}
              className="font-serif-display"
              style={{ fontSize: '56px', fontWeight: 400, letterSpacing: '0.02em' }}
            >
              {state.tier.name.toUpperCase()}
            </text>
          </svg>
        </div>

        <p className="text-[8px] uppercase tracking-[.24em] text-white/40 md:text-[9px]">Carte de fidélité</p>
      </div>
    </div>
  )
}

/**
 * Le flanc photographique.
 *
 * La photographie n’est pas posée en vignette : elle est fondue dans le
 * bordeaux par un masque qui la dissout vers la gauche et par un voile de
 * couleur, de sorte qu’elle appartienne à la carte au lieu d’y être collée.
 *
 * Sans photographie, un drapé dessiné en dégradés tient la même place. Il ne
 * cherche pas à imiter une étoffe : il apporte la profondeur qu’un aplat n’a
 * pas, ce qui est tout ce qu’on demande à cette zone.
 */
function PhotoFlank() {
  if (!CARD_PHOTO) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-[52%] [mask-image:linear-gradient(to_left,black_30%,transparent_100%)]"
      >
        <div className="absolute inset-0 bg-[conic-gradient(from_210deg_at_75%_35%,#8a2345_0deg,#510d23_90deg,#9c2f52_180deg,#4a0b1f_270deg,#8a2345_360deg)] opacity-70" />
        <div className="absolute inset-0 bg-[repeating-linear-gradient(116deg,rgba(255,255,255,.045)_0px,rgba(255,255,255,0)_22px,rgba(0,0,0,.06)_40px,rgba(255,255,255,0)_64px)]" />
        <div className="absolute inset-0 bg-[radial-gradient(70%_55%_at_70%_30%,rgba(255,228,196,.16)_0%,transparent_70%)]" />
      </div>
    )
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 right-0 w-[52%] [mask-image:linear-gradient(to_left,black_30%,transparent_100%)]"
    >
      <img src={CARD_PHOTO} alt="" className="h-full w-full object-cover" />
      {/* Voile bordeaux : la photographie garde ses reliefs et perd ses
          couleurs propres, qui jureraient avec le fond. */}
      <div className="absolute inset-0 bg-bordeaux/65 mix-blend-multiply" />
      <div className="absolute inset-0 bg-bordeaux/25" />
    </div>
  )
}

/* ------------------------------------------------------------------ verso */

function Back({ state, name, email }: { state: LoyaltyState; name: string; email: string }) {
  const account = shareableUrl(ROUTES.account)

  return (
    <div className="relative h-full w-full text-[#111113]">
      <img
        src={LOGO_SRC.dark}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[18%] -left-[6%] h-[105%] opacity-[.05]"
      />

      <div className="relative flex h-full flex-col justify-between p-6 md:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img src={LOGO_SRC.dark} alt="" aria-hidden="true" className="h-[30px] w-auto md:h-[34px]" />
            <p className="text-[8px] uppercase leading-[1.8] tracking-[.24em] text-[#6b6b73] md:text-[9px]">
              {SHOP.name}
              <span className="block">Les Amis de la Rosera</span>
            </p>
          </div>
          <p className="shrink-0 bg-or/15 px-2.5 py-1 text-[9px] uppercase tracking-[.18em] text-[#2a2a2e] md:text-[10px]">
            {state.tier.name}
          </p>
        </div>

        {/* Mentions sur filets, comme les lignes à compléter d’un bon cadeau.
            Elles sont déjà remplies ; le trait reste parce qu’il sépare sans
            avoir à poser une bordure de tableau. */}
        <dl className="flex flex-col gap-2">
          <Line label="Titulaire" value={name || 'À votre nom'} />
          <Line label="Numéro" value={cardNumber(email)} mono />
          <Line
            label="Points"
            value={
              state.pristine
                ? 'Carte à activer'
                : `${state.points} · ${state.orders} commande${state.orders > 1 ? 's' : ''} · ${formatPrice(state.spent)}`
            }
          />
        </dl>

        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="font-script text-[17px] leading-tight text-[#2a2a2e] md:text-[21px]">
              {state.pristine
                ? 'à vous, dès la première commande…'
                : state.next
                  ? `encore ${state.remaining} points…`
                  : 'au sommet du programme…'}
            </p>
            <p className="mt-1 text-[9px] uppercase tracking-[.18em] text-[#6b6b73] md:text-[10px]">
              1 point par 100 FCFA
            </p>
          </div>

          {/* Le code mène à l’espace compte, sur le domaine réellement servi :
              pas de réglage à faire pour qu’il fonctionne. L’adresse est aussi
              écrite dessous, pour qui n’a pas de téléphone sous la main. */}
          <div className="shrink-0 text-center">
            <QrCode
              value={account}
              label="Code à scanner : ouvre votre espace compte Rosera"
              color="#b11c47"
              className="h-[58px] w-[58px] md:h-[66px] md:w-[66px]"
            />
            <p className="mt-1 text-[7px] uppercase tracking-[.16em] text-[#6b6b73] md:text-[8px]">
              Mon compte
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Une mention posée sur son filet : intitulé à gauche, valeur à droite. */
function Line({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 pb-1">
      <dt className="shrink-0 text-[9px] uppercase tracking-[.2em] text-[#6b6b73] md:text-[10px]">{label}</dt>
      <dd
        className={`min-w-0 truncate text-right text-[12px] text-[#111113] md:text-[13px] ${
          mono ? 'font-mono tracking-[.1em]' : ''
        }`}
      >
        {value}
      </dd>
    </div>
  )
}
