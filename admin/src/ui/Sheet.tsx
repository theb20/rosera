import { useCallback, useEffect, useRef, useState } from 'react'
import { COLONNES, enObjet, ligneVide, optionsPour } from '../lib/columns'

/**
 * Grille de saisie, à la manière d’un tableur.
 *
 * Pourquoi pas un simple formulaire répété : on importe quarante produits
 * d’un coup, souvent depuis un classeur déjà tenu par le fournisseur. Le
 * geste attendu est un copier-coller, pas quarante formulaires.
 *
 * Ce que la grille sait faire, et qui en fait un outil plutôt qu’un
 * tableau de champs :
 *
 *   — Coller une sélection Excel. Le presse-papiers d’un tableur est du
 *     texte tabulé : colonnes séparées par des tabulations, lignes par des
 *     retours. On le lit tel quel, on crée les lignes manquantes, et on
 *     écrit à partir de la cellule courante. Les cellules contenant un
 *     retour à la ligne, qu’Excel entoure de guillemets, sont respectées.
 *   — Se parcourir au clavier seul : flèches, Tab, Entrée, Échap, Suppr.
 *     Une saisie de masse à la souris est une saisie lente.
 *   — Recopier vers le bas (Ctrl+D), comme dans un tableur : la marque est
 *     la même pour quarante lignes, on ne la retape pas quarante fois.
 *   — Contrôler chaque cellule à la frappe, et le dire sur la cellule.
 *     Un import qui échoue en bloc à la fin ne dit pas quelle ligne
 *     corriger ; ici la faute est sous les yeux, au moment où on la fait.
 *
 * L’état est tenu par le parent : c’est lui qui sait quoi faire des
 * lignes valides.
 */
export interface SheetProps {
  rows: string[][]
  onChange: (rows: string[][]) => void
  /** Erreurs par cellule, calculées par le parent : « r:c » → message. */
  erreurs: Map<string, string>
  /** Cellule à mettre au jour, demandée depuis le panneau des erreurs. */
  cible?: [number, number] | null
}

const cle = (r: number, c: number) => `${r}:${c}`

/**
 * Découpe un presse-papiers de tableur.
 *
 * Les guillemets d’Excel protègent les tabulations et les retours à la
 * ligne contenus dans une cellule ; un simple `split('\t')` couperait au
 * milieu d’une description. D’où l’automate caractère par caractère.
 */
export function parseClipboard(texte: string): string[][] {
  const lignes: string[][] = []
  let ligne: string[] = []
  let cellule = ''
  let entreGuillemets = false

  for (let i = 0; i < texte.length; i++) {
    const c = texte[i]
    if (entreGuillemets) {
      if (c === '"') {
        if (texte[i + 1] === '"') {
          cellule += '"'
          i++
        } else entreGuillemets = false
      } else cellule += c
      continue
    }
    if (c === '"' && cellule === '') entreGuillemets = true
    else if (c === '\t') {
      ligne.push(cellule)
      cellule = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texte[i + 1] === '\n') i++
      ligne.push(cellule)
      lignes.push(ligne)
      ligne = []
      cellule = ''
    } else cellule += c
  }
  if (cellule !== '' || ligne.length) {
    ligne.push(cellule)
    lignes.push(ligne)
  }
  // Un classeur se termine souvent par une ligne vide : on l’écarte.
  return lignes.filter((l) => l.some((c) => c !== ''))
}

export default function Sheet({ rows, onChange, erreurs, cible }: SheetProps) {
  const [actif, setActif] = useState<[number, number]>([0, 0])
  const [edition, setEdition] = useState(false)
  const [brouillon, setBrouillon] = useState('')
  const grille = useRef<HTMLDivElement>(null)
  const champ = useRef<HTMLInputElement | HTMLTextAreaElement>(null)

  const [r, c] = actif

  /** Donne le focus à la cellule courante, sans faire sauter la page. */
  const viser = useCallback((ligne: number, colonne: number) => {
    const el = grille.current?.querySelector<HTMLElement>(`[data-cell="${cle(ligne, colonne)}"]`)
    el?.focus({ preventScroll: false })
  }, [])

  useEffect(() => {
    if (cible) {
      setActif(cible)
      setEdition(false)
      viser(cible[0], cible[1])
    }
  }, [cible, viser])

  useEffect(() => {
    if (edition) champ.current?.focus()
  }, [edition])

  const ecrire = (ligne: number, colonne: number, valeur: string) => {
    const copie = rows.map((l) => [...l])
    while (copie.length <= ligne) copie.push(ligneVide())
    copie[ligne][colonne] = valeur
    onChange(copie)
  }

  const ouvrir = (valeurInitiale?: string) => {
    setBrouillon(valeurInitiale ?? rows[r]?.[c] ?? '')
    setEdition(true)
  }

  const valider = (deplacement: 'bas' | 'droite' | 'aucun' = 'aucun') => {
    ecrire(r, c, brouillon)
    setEdition(false)
    if (deplacement === 'bas') bouger(1, 0)
    if (deplacement === 'droite') bouger(0, 1)
    else if (deplacement === 'aucun') viser(r, c)
  }

  const bouger = (dl: number, dc: number) => {
    const ligne = Math.max(0, Math.min(rows.length - 1, r + dl))
    const colonne = Math.max(0, Math.min(COLONNES.length - 1, c + dc))
    setActif([ligne, colonne])
    setEdition(false)
    requestAnimationFrame(() => viser(ligne, colonne))
  }

  /**
   * Recopie la cellule courante vers le bas, jusqu’à la fin des données.
   *
   * « Jusqu’à la fin des données », et non jusqu’au bas de la grille : les
   * lignes vides du dessous sont là pour accueillir la suite, les remplir
   * les transformerait en autant de lignes incomplètes à corriger.
   * Vérifié : recopier la marque sur une grille de huit lignes dont trois
   * remplies fabriquait cinq lignes fautives.
   */
  const recopierVersLeBas = () => {
    const valeur = rows[r]?.[c] ?? ''
    let dernier = r
    rows.forEach((ligne, i) => {
      if (i > r && ligne.some((v) => v.trim())) dernier = i
    })
    if (dernier === r) return
    const copie = rows.map((l, i) => (i > r && i <= dernier ? l.map((v, j) => (j === c ? valeur : v)) : [...l]))
    onChange(copie)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (edition) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setEdition(false)
        viser(r, c)
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        valider('bas')
      } else if (e.key === 'Tab') {
        e.preventDefault()
        valider('droite')
      }
      return
    }

    const combo = e.metaKey || e.ctrlKey

    if (combo && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      recopierVersLeBas()
      return
    }
    // Le collage est traité par onPaste : on laisse passer.
    if (combo && (e.key.toLowerCase() === 'v' || e.key.toLowerCase() === 'c')) return

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault()
        bouger(-1, 0)
        break
      case 'ArrowDown':
        e.preventDefault()
        bouger(1, 0)
        break
      case 'ArrowLeft':
        e.preventDefault()
        bouger(0, -1)
        break
      case 'ArrowRight':
      case 'Tab':
        e.preventDefault()
        bouger(0, e.shiftKey ? -1 : 1)
        break
      case 'Enter':
      case 'F2':
        e.preventDefault()
        ouvrir()
        break
      case 'Delete':
      case 'Backspace':
        e.preventDefault()
        ecrire(r, c, '')
        break
      default:
        // Une frappe imprimable ouvre l’édition et la remplace, comme
        // dans un tableur : on n’a pas à appuyer sur Entrée d’abord.
        if (e.key.length === 1 && !combo) {
          e.preventDefault()
          ouvrir(e.key)
        }
    }
  }

  const onPaste = (e: React.ClipboardEvent) => {
    const texte = e.clipboardData.getData('text/plain')
    if (!texte) return
    e.preventDefault()

    const bloc = parseClipboard(texte)
    if (!bloc.length) return

    const copie = rows.map((l) => [...l])
    while (copie.length < r + bloc.length) copie.push(ligneVide())

    bloc.forEach((ligne, dl) => {
      ligne.forEach((valeur, dc) => {
        const colonne = c + dc
        if (colonne < COLONNES.length) copie[r + dl][colonne] = valeur.trim()
      })
    })
    onChange(copie)
    setActif([r + bloc.length - 1, Math.min(c + bloc[0].length - 1, COLONNES.length - 1)])
  }

  return (
    <div
      ref={grille}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      className="overflow-auto rounded-lg border border-filet bg-white"
      style={{ maxHeight: '60vh' }}
    >
      <div className="inline-block min-w-full">
        {/* En-têtes. Collantes : sur quarante lignes, on perd sinon de vue
            quelle colonne on remplit. */}
        <div className="sticky top-0 z-20 flex bg-[#f8f9fa]">
          <div className="sticky left-0 z-30 w-12 shrink-0 border-b border-r border-filet bg-[#f8f9fa]" />
          {COLONNES.map((col) => (
            <div
              key={col.cle}
              title={col.aide}
              style={{ width: col.largeur }}
              className="shrink-0 border-b border-r border-filet px-3 py-2"
            >
              <p className="truncate text-[12px] font-medium text-encre">
                {col.titre}
                {col.requis && (
                  <span className="text-[#c5221f]" aria-label="obligatoire">
                    {' '}
                    *
                  </span>
                )}
              </p>
              <p className="truncate text-[11px] text-ardoise">{col.type}</p>
            </div>
          ))}
        </div>

        {rows.map((ligne, i) => {
          const objet = enObjet(ligne)
          return (
            <div key={i} className="flex">
              {/* Numéro de ligne, collant à gauche. */}
              <div
                className={`sticky left-0 z-10 grid w-12 shrink-0 place-items-center border-b border-r border-filet text-[11px] ${
                  i === r ? 'bg-fond font-medium text-encre' : 'bg-[#fcfcfd] text-ardoise'
                }`}
              >
                {i + 1}
              </div>

              {COLONNES.map((col, j) => {
                const faute = erreurs.get(cle(i, j))
                const courante = i === r && j === c
                const valeur = ligne[j] ?? ''
                const choix = optionsPour(col, objet)

                return (
                  <div
                    key={col.cle}
                    data-cell={cle(i, j)}
                    tabIndex={courante ? 0 : -1}
                    role="gridcell"
                    aria-invalid={Boolean(faute)}
                    aria-label={`${col.titre}, ligne ${i + 1}${faute ? `. ${faute}` : ''}`}
                    onMouseDown={() => {
                      setActif([i, j])
                      setEdition(false)
                    }}
                    /*
                      Le focus peut arriver autrement que par la souris —
                      au Tab depuis la barre d’outils, ou appelé par le
                      panneau des erreurs. Sans cette synchronisation, la
                      cellule éclairée n’est pas celle que vise le clavier :
                      on tape dans une case et le texte apparaît dans une
                      autre. Vérifié : la frappe partait vers la dernière
                      cellule collée.
                    */
                    onFocus={() => {
                      if (i !== r || j !== c) {
                        setActif([i, j])
                        setEdition(false)
                      }
                    }}
                    onDoubleClick={() => {
                      setActif([i, j])
                      setBrouillon(valeur)
                      setEdition(true)
                    }}
                    style={{ width: col.largeur }}
                    className={`relative shrink-0 border-b border-r px-0 outline-none ${
                      courante ? 'z-10 border-noir ring-2 ring-inset ring-noir' : 'border-filet'
                    } ${faute ? 'bg-[#fef3f2]' : 'bg-white'}`}
                  >
                    {courante && edition ? (
                      col.type === 'long' ? (
                        <textarea
                          ref={champ as React.Ref<HTMLTextAreaElement>}
                          value={brouillon}
                          onChange={(e) => setBrouillon(e.target.value)}
                          onBlur={() => valider()}
                          rows={3}
                          className="absolute left-0 top-0 z-30 min-h-[80px] w-[320px] resize-none bg-white px-3 py-2 text-[13px] shadow-lg outline-none ring-2 ring-noir"
                        />
                      ) : choix.length > 0 ? (
                        <select
                          ref={champ as React.Ref<HTMLSelectElement>}
                          value={brouillon}
                          onChange={(e) => {
                            setBrouillon(e.target.value)
                            ecrire(i, j, e.target.value)
                            setEdition(false)
                            viser(i, j)
                          }}
                          onBlur={() => valider()}
                          className="h-8 w-full bg-white px-2 text-[13px] outline-none"
                        >
                          <option value="">—</option>
                          {choix.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          ref={champ as React.Ref<HTMLInputElement>}
                          value={brouillon}
                          onChange={(e) => setBrouillon(e.target.value)}
                          onBlur={() => valider()}
                          className="h-8 w-full bg-white px-3 text-[13px] outline-none"
                        />
                      )
                    ) : (
                      <div className="flex h-8 items-center gap-2 px-3">
                        {col.type === 'couleur' && /^#[0-9a-f]{6}$/i.test(valeur) && (
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-sm"
                            style={{ background: valeur }}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`truncate text-[13px] ${
                            valeur ? 'text-encre' : 'text-[#bdc1c6]'
                          } ${col.type === 'nombre' ? 'ml-auto tabular-nums' : ''}`}
                        >
                          {valeur || (col.requis ? '—' : '')}
                        </span>
                      </div>
                    )}

                    {/* Coin rouge : la faute se voit sans survol, et le
                        message vient au survol. */}
                    {faute && !edition && (
                      <span
                        title={faute}
                        className="absolute right-0 top-0 h-0 w-0 border-l-[7px] border-t-[7px] border-l-transparent border-t-[#c5221f]"
                      />
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
