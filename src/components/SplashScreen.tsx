import { useEffect, useRef, useState } from 'react'
import { SHOP } from '../config'
import { markAppReady } from '../lib/appReady'
import { LOGO_FILL, LOGO_STROKES, LOGO_VIEWBOX } from '../data/logoPaths'

/**
 * Écran de chargement : le monogramme se dessine, puis se remplit.
 *
 * Le trait est obtenu par `stroke-dasharray` / `stroke-dashoffset` — le
 * tireté fait la longueur du tracé, et on le décale jusqu’à zéro, si bien
 * que la ligne paraît avancer. `pathLength="1"` normalise chaque boucle :
 * sans lui, il faudrait mesurer chaque chemin en JavaScript et les longues
 * boucles iraient plus vite que les courtes.
 *
 * Deux calques superposés : les huit boucles en trait, qui s’écrivent l’une
 * après l’autre, puis une seule forme pleine en `evenodd` qui apparaît par
 * dessus — c’est elle qui creuse les vides du bouton de rose, ce que des
 * chemins séparés ne savent pas faire.
 *
 * Ce qu’il ne fait pas, volontairement :
 *   — il ne retient pas la page. Le contenu est là derrière, et l’écran
 *     s’efface dès que la police d’affichage est prête, sans attendre un
 *     temps rond. Un chargement inventé est du temps volé.
 *   — il ne revient pas à chaque page. Une fois par session : revoir
 *     l’animation en revenant de la page d’aide serait une punition.
 *   — il ne piège pas la lecture : `aria-hidden`, et un `role="status"`
 *     discret annonce simplement « Chargement ».
 */

/** Durée du tracé, en ms. Au-delà on n’attend plus : on efface. */
const TRACE_MS = 1700
const SECURITE_MS = 4000
const CLE = 'rosera-splash'

export default function SplashScreen() {
  // L’état initial se décide avant le premier rendu : afficher puis cacher
  // ferait clignoter l’écran chez qui l’a déjà vu.
  const [visible, setVisible] = useState(() => {
    if (typeof window === 'undefined') return false
    let montrer = true
    try {
      montrer = sessionStorage.getItem(CLE) !== 'vu'
    } catch {
      /* stockage refusé : on montre */
    }
    // Déjà vu : rien ne masque la boutique, elle est prête tout de suite.
    if (!montrer) markAppReady()
    return montrer
  })
  const [sortie, setSortie] = useState(false)
  const minuteurs = useRef<number[]>([])

  useEffect(() => {
    if (!visible) return

    try {
      sessionStorage.setItem(CLE, 'vu')
    } catch {
      /* stockage refusé : l’écran se reverra, sans conséquence */
    }

    // Mouvement réduit : on montre le monogramme fini, brièvement, sans
    // le tracé. L’écran reste — c’est un repère de chargement — mais il
    // ne bouge pas.
    const reduit = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const duree = reduit ? 400 : TRACE_MS

    const effacer = () => {
      setSortie(true)
      // Le signal part avec le début du fondu, pas à la fin : la fenêtre
      // de consentement apparaît ainsi dans le même mouvement, sans
      // temps mort entre les deux.
      markAppReady()
      minuteurs.current.push(window.setTimeout(() => setVisible(false), 420))
    }

    // La police d’affichage est ce qui se voit arriver en retard : tant
    // qu’elle manque, le nom s’affiche dans une autre fonte puis saute.
    const prete = document.fonts?.ready ?? Promise.resolve()
    let fini = false
    const termine = () => {
      if (fini) return
      fini = true
      effacer()
    }

    Promise.all([prete, new Promise((r) => minuteurs.current.push(window.setTimeout(r, duree)))])
      .then(termine)
      .catch(termine)

    // Filet : une police qui n’arrive jamais ne doit pas retenir l’écran.
    minuteurs.current.push(window.setTimeout(termine, SECURITE_MS))

    const liste = minuteurs.current
    return () => liste.forEach(clearTimeout)
  }, [visible])

  if (!visible) return null

  return (
    <div
      className={`ecran-chargement ${sortie ? 'ecran-chargement--sort' : ''}`}
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">Chargement</span>

      <div className="flex flex-col items-center gap-6">
        <svg
          viewBox={LOGO_VIEWBOX}
          className="h-[132px] w-[132px] max-md:h-[104px] max-md:w-[104px]"
          aria-hidden="true"
          focusable="false"
        >
          <g className="trace-logo">
            {LOGO_STROKES.map((d, i) => (
              <path
                key={i}
                d={d}
                fill="none"
                stroke="#1b1b1f"
                strokeWidth={6}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
                // Chaque boucle part un peu après la précédente : la
                // silhouette d’abord, les détails ensuite.
                style={{ animationDelay: `${i * 110}ms` }}
              />
            ))}
          </g>
          {/* Le plein arrive quand le trait est posé. */}
          <path className="plein-logo" d={LOGO_FILL} fill="#1b1b1f" fillRule="evenodd" />
        </svg>

        <p className="nom-chargement font-display text-[13px] uppercase text-[#1b1b1f]">{SHOP.name}</p>
      </div>
    </div>
  )
}
