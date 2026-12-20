import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Graphiques du back-office, en SVG écrit à la main.
 *
 * Pas de bibliothèque : six formes dessinées une fois ne valent pas une
 * dépendance de 90 Ko dans un outil interne, et surtout pas la perte de
 * contrôle sur le rendu — la plupart des bibliothèques imposent leur
 * palette, leurs étiquettes à chaque point et leurs axes bavards, soit
 * exactement ce qu’on cherche à éviter.
 *
 * Partis pris, tenus dans toutes les formes :
 *
 * — **Un seul axe de valeurs.** Jamais deux échelles dans un cadre : deux
 *   grandeurs d’ordres différents font deux graphiques.
 * — **Traits fins, grille effacée.** La donnée est le seul élément noir ;
 *   axes et repères sont en gris clair, pour ne pas concurrencer la courbe.
 * — **Étiquettes choisies, pas systématiques.** Un nombre sur chaque point
 *   fait un tableau mal composé. Les extrémités suffisent, le survol donne
 *   le reste.
 * — **La couleur ne porte jamais seule l’identité.** La charte est
 *   monochrome : les deux séries se distinguent par le trait (plein contre
 *   pointillé) et par une étiquette posée au bout, pas par leur teinte.
 * — **Un tableau existe toujours.** Chaque carte offre « Voir les
 *   données » : c’est la version lisible au lecteur d’écran, à l’impression
 *   et en vision déficiente.
 */

/* ------------------------------------------------------------------ */
/* Mesure                                                              */
/* ------------------------------------------------------------------ */

/**
 * Largeur réelle du conteneur.
 *
 * Un `viewBox` élastique serait plus court, mais `preserveAspectRatio` y
 * étire les traits : une ligne de 2 px devient 5 px de large et 1 px de
 * haut. On mesure donc, et on dessine en pixels.
 */
function useLargeur<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [largeur, setLargeur] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new ResizeObserver(([entree]) => setLargeur(entree.contentRect.width))
    obs.observe(el)
    setLargeur(el.clientWidth)
    return () => obs.disconnect()
  }, [])
  return [ref, largeur]
}

export const ENCRE = '#1b1b1f'
export const FILET = '#dadce0'
export const ARDOISE = '#5f6368'

/* ------------------------------------------------------------------ */
/* Courbe d’évolution                                                  */
/* ------------------------------------------------------------------ */

export interface PointCourbe {
  label: string
  valeur: number
  /** Valeur de la période précédente, alignée sur le même rang. */
  reference?: number
  /** Détail affiché au survol, sous le montant. */
  detail?: string
}

/**
 * Courbe de magnitude dans le temps : aire sous la ligne, car l’intérêt
 * est le volume cumulé autant que la forme.
 *
 * La série de comparaison est en pointillé gris : elle est un repère, pas
 * un sujet, et ne doit pas se lire aussi fort que la période en cours.
 */
export function Courbe({
  points,
  format,
  formatAxe,
  titreComparaison,
  titreSerie = 'Période en cours',
  labelFin = 'Aujourd’hui',
  hauteur = 230,
}: {
  points: PointCourbe[]
  format: (v: number) => string
  /** Format abrégé des graduations : un montant complet déborde de la marge. */
  formatAxe?: (v: number) => string
  titreComparaison?: string
  titreSerie?: string
  labelFin?: string
  hauteur?: number
}) {
  const [ref, largeur] = useLargeur<HTMLDivElement>()
  const [actif, setActif] = useState<number | null>(null)

  const marge = { haut: 16, droite: 14, bas: 26, gauche: 56 }
  const axe = formatAxe ?? format
  const l = Math.max(largeur, 240)
  const dedansL = Math.max(l - marge.gauche - marge.droite, 10)
  const dedansH = hauteur - marge.haut - marge.bas

  const avecRef = points.some((p) => typeof p.reference === 'number')
  const sommetBrut = Math.max(...points.map((p) => Math.max(p.valeur, p.reference ?? 0)), 0)
  const sommet = sommetBrut === 0 ? 1 : paliers(sommetBrut)

  const x = (i: number) => marge.gauche + (points.length === 1 ? dedansL / 2 : (i / (points.length - 1)) * dedansL)
  const y = (v: number) => marge.haut + dedansH - (v / sommet) * dedansH

  const ligne = (cle: 'valeur' | 'reference') =>
    points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y((p[cle] as number | undefined) ?? 0).toFixed(1)}`)
      .join(' ')

  const aire = `${ligne('valeur')} L${x(points.length - 1).toFixed(1)} ${marge.haut + dedansH} L${x(0).toFixed(1)} ${marge.haut + dedansH} Z`

  // Trois graduations : zéro, milieu, sommet. Davantage encombre sans rien
  // apprendre, l’ordre de grandeur se lisant d’un coup d’œil.
  const graduations = [0, sommet / 2, sommet]

  const dernier = points.length - 1
  const vu = actif === null ? null : points[actif]

  return (
    <div ref={ref} className="relative">
      {largeur > 0 && (
        <svg
          width={l}
          height={hauteur}
          role="img"
          aria-label={`Évolution sur ${points.length} jours. Du ${points[0]?.label} au ${points[dernier]?.label}. Maximum ${format(sommetBrut)}.`}
          tabIndex={0}
          className="outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noir"
          onMouseLeave={() => setActif(null)}
          onMouseMove={(e) => {
            const boite = e.currentTarget.getBoundingClientRect()
            const rel = e.clientX - boite.left - marge.gauche
            const pas = points.length > 1 ? dedansL / (points.length - 1) : dedansL
            setActif(Math.min(Math.max(Math.round(rel / pas), 0), dernier))
          }}
          onFocus={() => setActif((a) => a ?? dernier)}
          onBlur={() => setActif(null)}
          onKeyDown={(e) => {
            // Au clavier, la courbe se parcourt point par point : sans cela
            // la valeur d’un jour précis ne serait lisible qu’à la souris.
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            setActif((a) => {
              const base = a ?? dernier
              return Math.min(Math.max(base + (e.key === 'ArrowRight' ? 1 : -1), 0), dernier)
            })
          }}
        >
          {/*
            En SVG, seules les formes peintes reçoivent la souris : sans ce
            rectangle transparent, survoler le vide entre la courbe et l’axe
            ne déclenchait rien, et l’infobulle n’apparaissait qu’en touchant
            le trait au pixel près.
          */}
          <rect x={marge.gauche} y={marge.haut} width={dedansL} height={dedansH} fill="transparent" />
          {graduations.map((g) => (
            <g key={g}>
              <line x1={marge.gauche} x2={l - marge.droite} y1={y(g)} y2={y(g)} stroke={g === 0 ? FILET : '#eef0f2'} strokeWidth={1} />
              <text x={marge.gauche - 10} y={y(g) + 4} textAnchor="end" fontSize={11} fill={ARDOISE}>
                {g === 0 ? '0' : axe(g)}
              </text>
            </g>
          ))}

          {avecRef && (
            <path d={ligne('reference')} fill="none" stroke={FILET} strokeWidth={2} strokeDasharray="4 4" strokeLinecap="round" />
          )}

          <path d={aire} fill="url(#degrade-aire)" />
          <defs>
            <linearGradient id="degrade-aire" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={ENCRE} stopOpacity="0.14" />
              <stop offset="100%" stopColor={ENCRE} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={ligne('valeur')} fill="none" stroke={ENCRE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

          {/* Dernier point marqué : c’est celui qu’on cherche en ouvrant l’écran. */}
          {points.length > 0 && (
            <circle cx={x(dernier)} cy={y(points[dernier].valeur)} r={4} fill={ENCRE} stroke="#fff" strokeWidth={2} />
          )}

          {actif !== null && (
            <g>
              <line x1={x(actif)} x2={x(actif)} y1={marge.haut} y2={marge.haut + dedansH} stroke={ENCRE} strokeWidth={1} strokeOpacity={0.25} />
              <circle cx={x(actif)} cy={y(points[actif].valeur)} r={4.5} fill={ENCRE} stroke="#fff" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}

      {vu && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded bg-noir px-2.5 py-1.5 text-[11px] leading-snug text-white shadow"
          style={{ left: Math.min(Math.max(x(actif as number), 70), l - 70), top: 0 }}
        >
          <span className="block font-medium">{vu.label}</span>
          <span className="block">{format(vu.valeur)}</span>
          {vu.detail && <span className="block text-white/70">{vu.detail}</span>}
          {typeof vu.reference === 'number' && (
            <span className="block text-white/70">{titreComparaison ?? 'Référence'} : {format(vu.reference)}</span>
          )}
        </div>
      )}

      <div className="mt-1 flex items-center justify-between text-[11px] text-ardoise">
        <span>{points[0]?.label}</span>
        <span>{labelFin}</span>
      </div>

      {avecRef && (
        <div className="mt-3 flex flex-wrap items-center gap-5 text-[12px] text-ardoise">
          <span className="inline-flex items-center gap-2">
            <svg width="22" height="2" aria-hidden="true">
              <line x1="0" y1="1" x2="22" y2="1" stroke={ENCRE} strokeWidth="2" />
            </svg>
            {titreSerie}
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="22" height="2" aria-hidden="true">
              <line x1="0" y1="1" x2="22" y2="1" stroke={FILET} strokeWidth="2" strokeDasharray="4 4" />
            </svg>
            {titreComparaison}
          </span>
        </div>
      )}
    </div>
  )
}

/** Sommet arrondi au palier supérieur lisible : 1, 2 ou 5 × 10ⁿ. */
function paliers(v: number): number {
  const ordre = 10 ** Math.floor(Math.log10(v))
  const reste = v / ordre
  const pas = reste <= 1 ? 1 : reste <= 2 ? 2 : reste <= 5 ? 5 : 10
  return pas * ordre
}

/* ------------------------------------------------------------------ */
/* Barres horizontales                                                 */
/* ------------------------------------------------------------------ */

export interface BarreH {
  cle: string
  label: ReactNode
  /** Texte brut du libellé, pour le résumé lu par les lecteurs d’écran. */
  texte: string
  valeur: number
  /** Chiffre posé au bout de la barre. */
  mesure: string
  /** Deuxième information, à droite du libellé. */
  note?: string
}

/**
 * Classement par magnitude : barres horizontales, parce que les libellés
 * sont des noms de produits — en vertical ils s’inclinent ou se tronquent.
 *
 * Une seule teinte : le rang est déjà porté par la longueur et par l’ordre.
 * Une couleur par barre laisserait croire à des catégories.
 */
export function Barres({ items }: { items: BarreH[] }) {
  const sommet = Math.max(...items.map((i) => i.valeur), 1)
  return (
    <ol className="flex flex-col gap-3">
      {items.map((it) => (
        <li key={it.cle}>
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate text-encre">{it.label}</span>
            <span className="shrink-0 tabular-nums text-ardoise">{it.mesure}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-2 flex-1 rounded-full bg-fond">
              <div
                className="h-2 rounded-full bg-noir"
                style={{ width: `${Math.max((it.valeur / sommet) * 100, it.valeur > 0 ? 2 : 0)}%` }}
                role="img"
                aria-label={`${it.texte} : ${it.mesure}`}
              />
            </div>
            {it.note && <span className="shrink-0 text-[11px] text-ardoise">{it.note}</span>}
          </div>
        </li>
      ))}
    </ol>
  )
}

/* ------------------------------------------------------------------ */
/* Barre composée                                                      */
/* ------------------------------------------------------------------ */

export interface Segment {
  cle: string
  label: string
  valeur: number
  /** Second segment : hachuré plutôt que gris plein, pour rester lisible
   *  en noir et blanc et en contrastes forcés. */
  hachure?: boolean
}

/**
 * Deux parts d’un même tout : coût et marge.
 *
 * Un camembert dirait la même chose moins bien — comparer deux angles est
 * plus difficile que comparer deux longueurs, et le total chiffré rend la
 * part exacte de toute façon. L’écart de 2 px entre les segments les
 * sépare sans trait de contour.
 */
export function BarreComposee({ segments, total }: { segments: Segment[]; total: number }) {
  const somme = total || segments.reduce((s, x) => s + x.valeur, 0) || 1
  return (
    <div className="flex h-7 w-full gap-[2px] overflow-hidden rounded">
      {segments.map((s) => (
        <div
          key={s.cle}
          className={s.hachure ? 'h-full bg-fond' : 'h-full bg-noir'}
          style={{
            width: `${(s.valeur / somme) * 100}%`,
            ...(s.hachure
              ? {
                  backgroundImage: `repeating-linear-gradient(45deg, ${FILET} 0 4px, transparent 4px 8px)`,
                }
              : {}),
          }}
          role="img"
          aria-label={`${s.label} : ${Math.round((s.valeur / somme) * 100)} %`}
        />
      ))}
    </div>
  )
}
