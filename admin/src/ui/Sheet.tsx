import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  onUndo?: () => void
  onRedo?: () => void
  /** Erreurs par cellule, calculées par le parent : « r:c » → message. */
  erreurs: Map<string, string>
  /** Cellule à mettre au jour, demandée depuis le panneau des erreurs. */
  cible?: [number, number] | null
  recherche?: string
}

const cle = (r: number, c: number) => `${r}:${c}`

function delimiterOf(texte: string): string {
  const premiereLigne = texte.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const compter = (delimiter: string) => {
    let count = 0
    let quotes = false
    for (let i = 0; i < premiereLigne.length; i++) {
      if (premiereLigne[i] === '"') {
        if (quotes && premiereLigne[i + 1] === '"') i++
        else quotes = !quotes
      } else if (!quotes && premiereLigne[i] === delimiter) count++
    }
    return count
  }
  return ['\t', ';', ','].sort((a, b) => compter(b) - compter(a))[0] ?? '\t'
}

/**
 * Parses Excel clipboard text and delimited files without splitting quoted
 * delimiters or newlines inside product descriptions.
 */
export function parseDelimited(texte: string, separator = delimiterOf(texte)): string[][] {
  texte = texte.replace(/^\uFEFF/, '')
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
    else if (c === separator) {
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
  // Ignore only trailing empty records. Blank rows inside a copied selection
  // retain their position, as they do when pasted into Excel.
  while (lignes.length && !lignes.at(-1)?.some((cell) => cell !== '')) lignes.pop()
  return lignes
}

/** Découpe un presse-papiers Excel, où les colonnes sont séparées par des tabulations. */
export const parseClipboard = (texte: string): string[][] => parseDelimited(texte, '\t')

export default function Sheet({ rows, onChange, onUndo, onRedo, erreurs, cible, recherche = '' }: SheetProps) {
  const [actif, setActif] = useState<[number, number]>([0, 0])
  const [ancre, setAncre] = useState<[number, number]>([0, 0])
  const [edition, setEdition] = useState(false)
  const [brouillon, setBrouillon] = useState('')
  const [tri, setTri] = useState<{ colonne: number; sens: 1 | -1 } | null>(null)
  const grille = useRef<HTMLDivElement>(null)
  const champ = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const glissement = useRef(false)

  const [r, c] = actif
  const ordre = useMemo(() => {
    const needle = recherche
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLocaleLowerCase('fr')
    const indexes = rows
      .map((ligne, index) => ({ ligne, index }))
      .filter(({ ligne }) =>
        !needle || ligne.some((value) =>
          value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').includes(needle),
        ),
      )
    if (!tri) return indexes.map(({ index }) => index)
    const column = COLONNES[tri.colonne]
    return indexes
      .sort((a, b) => {
        const left = a.ligne[tri.colonne] ?? ''
        const right = b.ligne[tri.colonne] ?? ''
        let comparison: number
        if (column?.type === 'nombre') {
          const number = (value: string) => Number(value.replace(/[\s\u202f\u00a0]/g, '').replace(',', '.'))
          const x = number(left)
          const y = number(right)
          comparison = Number.isFinite(x) && Number.isFinite(y)
            ? x - y
            : left.localeCompare(right, 'fr', { sensitivity: 'base' })
        } else {
          comparison = left.localeCompare(right, 'fr', { sensitivity: 'base', numeric: true })
        }
        return comparison * tri.sens || a.index - b.index
      })
      .map(({ index }) => index)
  }, [rows, recherche, tri])
  const positions = useMemo(() => new Map(ordre.map((index, position) => [index, position])), [ordre])

  /** Donne le focus à la cellule courante, sans faire sauter la page. */
  const viser = useCallback((ligne: number, colonne: number) => {
    const el = grille.current?.querySelector<HTMLElement>(`[data-cell="${cle(ligne, colonne)}"]`)
    el?.focus({ preventScroll: false })
  }, [])

  useEffect(() => {
    if (cible) {
      setActif(cible)
      setAncre(cible)
      setEdition(false)
      viser(cible[0], cible[1])
    }
  }, [cible, viser])

  useEffect(() => {
    if (ordre.length && !ordre.includes(r)) {
      setActif([ordre[0], c])
      setAncre([ordre[0], c])
      setEdition(false)
    }
  }, [ordre, r, c])

  useEffect(() => {
    if (edition) champ.current?.focus()
  }, [edition])

  useEffect(() => {
    const terminerGlissement = () => {
      glissement.current = false
    }
    window.addEventListener('mouseup', terminerGlissement)
    return () => window.removeEventListener('mouseup', terminerGlissement)
  }, [])

  const ecrire = (ligne: number, colonne: number, valeur: string) => {
    const copie = rows.map((l) => [...l])
    while (copie.length <= ligne) copie.push(ligneVide())
    const ancienneValeur = copie[ligne][colonne]
    copie[ligne][colonne] = valeur
    if (ancienneValeur !== valeur && COLONNES[colonne]?.cle === 'category') {
      const sousRayon = COLONNES.findIndex((column) => column.cle === 'subcategory')
      const type = COLONNES.findIndex((column) => column.cle === 'type')
      copie[ligne][sousRayon] = ''
      copie[ligne][type] = ''
    } else if (ancienneValeur !== valeur && COLONNES[colonne]?.cle === 'subcategory') {
      const type = COLONNES.findIndex((column) => column.cle === 'type')
      copie[ligne][type] = ''
    }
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

  const bouger = (dl: number, dc: number, etendre = false) => {
    const position = Math.max(0, positions.get(r) ?? 0)
    const ligne = ordre[Math.max(0, Math.min(ordre.length - 1, position + dl))] ?? r
    const colonne = Math.max(0, Math.min(COLONNES.length - 1, c + dc))
    setActif([ligne, colonne])
    if (!etendre) setAncre([ligne, colonne])
    setEdition(false)
    requestAnimationFrame(() => viser(ligne, colonne))
  }

  const lignesSelectionnees = () => {
    const debut = positions.get(ancre[0]) ?? -1
    const fin = positions.get(r) ?? -1
    if (debut < 0 || fin < 0) return [r]
    return ordre.slice(Math.min(debut, fin), Math.max(debut, fin) + 1)
  }

  const colonnesSelectionnees = () =>
    Array.from(
      { length: Math.abs(c - ancre[1]) + 1 },
      (_, index) => Math.min(c, ancre[1]) + index,
    )

  const clipboardText = () =>
    lignesSelectionnees()
      .map((index) =>
        colonnesSelectionnees()
          .map((column) => {
            const value = rows[index]?.[column] ?? ''
            return /[\t\r\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
          })
          .join('\t'),
      )
      .join('\n')

  const viderSelection = () => {
    const selectedRows = new Set(lignesSelectionnees())
    const selectedColumns = new Set(colonnesSelectionnees())
    onChange(rows.map((line, index) =>
      selectedRows.has(index)
        ? line.map((value, column) => selectedColumns.has(column) ? '' : value)
        : [...line],
    ))
  }

  /**
   * Recopie la sélection vers le bas, comme Ctrl+D dans un tableur.
   *
   * « Jusqu’à la fin des données », et non jusqu’au bas de la grille : les
   * lignes vides du dessous sont là pour accueillir la suite, les remplir
   * les transformerait en autant de lignes incomplètes à corriger.
   * Vérifié : recopier la marque sur une grille de huit lignes dont trois
   * remplies fabriquait cinq lignes fautives.
   */
  const recopierVersLeBas = () => {
    let selectedRows = lignesSelectionnees()
    if (selectedRows.length === 1) {
      const position = ordre.indexOf(r)
      let dernier = position
      for (let i = position + 1; i < ordre.length; i++) {
        if (rows[ordre[i]]?.some((value) => value.trim())) dernier = i
      }
      selectedRows = ordre.slice(position, dernier + 1)
    }
    if (selectedRows.length < 2) return
    const columns = colonnesSelectionnees()
    const source = rows[selectedRows[0]] ?? []
    const copies = new Map(selectedRows.slice(1).map((index) => [
      index,
      (rows[index] ?? ligneVide()).map((value, column) =>
        columns.includes(column) ? source[column] ?? '' : value,
      ),
    ]))
    const copie = rows.map((line, index) => copies.get(index) ?? [...line])
    onChange(copie)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest('button')) return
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
    if (combo && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) onRedo?.()
      else onUndo?.()
      return
    }
    if (combo && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      onRedo?.()
      return
    }
    if (combo && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      if (ordre.length) {
        setAncre([ordre[0], 0])
        setActif([ordre[ordre.length - 1], COLONNES.length - 1])
      }
      return
    }
    if (combo && e.key === 'Home') {
      e.preventDefault()
      if (ordre.length) {
        const first: [number, number] = [ordre[0], 0]
        setActif(first)
        setAncre(first)
        setEdition(false)
        requestAnimationFrame(() => viser(...first))
      }
      return
    }
    if (combo && e.key === 'End') {
      e.preventDefault()
      if (ordre.length) {
        const last: [number, number] = [ordre[ordre.length - 1], COLONNES.length - 1]
        setActif(last)
        setAncre(last)
        setEdition(false)
        requestAnimationFrame(() => viser(...last))
      }
      return
    }
    // Le collage est traité par onPaste : on laisse passer.
    if (combo && ['v', 'c', 'x'].includes(e.key.toLowerCase())) return

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault()
        bouger(-1, 0, e.shiftKey)
        break
      case 'ArrowDown':
        e.preventDefault()
        bouger(1, 0, e.shiftKey)
        break
      case 'ArrowLeft':
        e.preventDefault()
        bouger(0, -1, e.shiftKey)
        break
      case 'ArrowRight':
      case 'Tab':
        e.preventDefault()
        bouger(0, e.shiftKey ? -1 : 1, e.shiftKey && e.key !== 'Tab')
        break
      case 'Enter':
      case 'F2':
        e.preventDefault()
        ouvrir()
        break
      case 'Delete':
      case 'Backspace':
        e.preventDefault()
        viderSelection()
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
    const position = Math.max(0, positions.get(r) ?? 0)
    const destinations = Array.from({ length: bloc.length }, (_, offset) =>
      ordre[position + offset] ?? copie.length + Math.max(0, position + offset - ordre.length),
    )
    while (copie.length <= Math.max(...destinations)) copie.push(ligneVide())

    bloc.forEach((ligne, dl) => {
      ligne.forEach((valeur, dc) => {
        const colonne = c + dc
        if (colonne < COLONNES.length) copie[destinations[dl]][colonne] = valeur.trim()
      })
    })
    onChange(copie)
    const destination = destinations[destinations.length - 1]
    setAncre([destinations[0], c])
    setActif([destination, Math.min(c + bloc[0].length - 1, COLONNES.length - 1)])
  }

  return (
    <div
      ref={grille}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onCopy={(event) => {
        if (edition) return
        event.clipboardData.setData('text/plain', clipboardText())
        event.preventDefault()
      }}
      onCut={(event) => {
        if (edition) return
        event.clipboardData.setData('text/plain', clipboardText())
        event.preventDefault()
        viderSelection()
      }}
      role="grid"
      aria-label="Feuille de produits"
      className="overflow-auto rounded-lg border border-filet bg-white"
      style={{ maxHeight: '60vh' }}
    >
      <div className="inline-block min-w-full">
        {/* En-têtes. Collantes : sur quarante lignes, on perd sinon de vue
            quelle colonne on remplit. */}
        <div className="sticky top-0 z-20 flex bg-[#f8f9fa]">
          <div className="sticky left-0 z-30 w-12 shrink-0 border-b border-r border-filet bg-[#f8f9fa]" />
          {COLONNES.map((col, columnIndex) => (
            <div
              key={col.cle}
              title={col.aide}
              style={{ width: col.largeur }}
              className="shrink-0 border-b border-r border-filet"
            >
              <button
                type="button"
                onClick={() => setTri((current) =>
                  current?.colonne === columnIndex
                    ? { colonne: columnIndex, sens: current.sens === 1 ? -1 : 1 }
                    : { colonne: columnIndex, sens: 1 },
                )}
                aria-sort={tri?.colonne === columnIndex ? (tri.sens === 1 ? 'ascending' : 'descending') : 'none'}
                className="w-full px-3 py-2 text-left hover:bg-[#eef0f2]"
              >
                <span className="block truncate text-[12px] font-medium text-encre">
                  {col.titre}
                  {col.requis && <span className="text-[#c5221f]" aria-label="obligatoire"> *</span>}
                  {tri?.colonne === columnIndex ? (tri.sens === 1 ? ' ↑' : ' ↓') : ''}
                </span>
                <span className="block truncate text-[11px] text-ardoise">{col.type}</span>
              </button>
            </div>
          ))}
        </div>

        {ordre.map((i) => {
          const ligne = rows[i] ?? ligneVide()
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
                const rowPosition = positions.get(i) ?? -1
                const anchorPosition = positions.get(ancre[0]) ?? -1
                const activePosition = positions.get(r) ?? -1
                const ligneSelectionnee = rowPosition >= Math.min(anchorPosition, activePosition) &&
                  rowPosition <= Math.max(anchorPosition, activePosition)
                const colonneSelectionnee = j >= Math.min(ancre[1], c) && j <= Math.max(ancre[1], c)
                const selectionnee = ligneSelectionnee && colonneSelectionnee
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
                    onMouseDown={(event) => {
                      if (event.button !== 0) return
                      if (
                        event.target instanceof HTMLElement &&
                        event.target.closest('input, select, textarea')
                      ) return
                      event.preventDefault()
                      glissement.current = true
                      setActif([i, j])
                      if (!event.shiftKey) setAncre([i, j])
                      setEdition(false)
                      requestAnimationFrame(() => viser(i, j))
                    }}
                    onMouseEnter={() => {
                      if (glissement.current) setActif([i, j])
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
                        setAncre([i, j])
                        setEdition(false)
                      }
                    }}
                    onDoubleClick={() => {
                      setActif([i, j])
                      setAncre([i, j])
                      setBrouillon(valeur)
                      setEdition(true)
                    }}
                    style={{ width: col.largeur }}
                    className={`relative shrink-0 border-b border-r px-0 outline-none ${
                      courante ? 'z-10 border-noir ring-2 ring-inset ring-noir' : 'border-filet'
                    } ${faute ? 'bg-[#fef3f2]' : selectionnee ? 'bg-[#e8f0fe]' : 'bg-white'}`}
                  >
                    {courante && edition ? (
                      col.type === 'long' || col.type === 'images' || col.type === 'blocs' ? (
                        <textarea
                          ref={champ as React.Ref<HTMLTextAreaElement>}
                          value={brouillon}
                          onChange={(e) => setBrouillon(e.target.value)}
                          onBlur={() => valider()}
                          rows={3}
                          className="absolute left-0 top-0 z-30 min-h-[80px] w-[320px] resize-none bg-white px-3 py-2 text-[13px] shadow-lg outline-none ring-2 ring-noir"
                        />
                      ) : col.type === 'liste' ? (
                        <select
                          ref={champ as React.Ref<HTMLSelectElement>}
                          value={brouillon}
                          disabled={choix.length === 0}
                          onChange={(e) => {
                            setBrouillon(e.target.value)
                            ecrire(i, j, e.target.value)
                            setEdition(false)
                            viser(i, j)
                          }}
                          onBlur={() => setEdition(false)}
                          className="h-8 w-full bg-white px-2 text-[13px] outline-none"
                        >
                          <option value="">
                            {choix.length > 0
                              ? '—'
                              : col.cle === 'subcategory'
                                ? 'Choisir d’abord le rayon'
                                : 'Choisir rayon et sous-rayon'}
                          </option>
                          {choix.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label}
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
        {ordre.length === 0 && (
          <div className="px-4 py-8 text-center text-[13px] text-ardoise">Aucune ligne ne correspond au filtre.</div>
        )}
      </div>
    </div>
  )
}
