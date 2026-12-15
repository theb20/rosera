import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react'
import { COLONNES, enObjet, estVide, ligneVide } from '../lib/columns'
import Sheet from '../ui/Sheet'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, MUTED } from '../ui/tokens'

/** Nombre de lignes vides à l’ouverture : assez pour commencer, pas de quoi décourager. */
const LIGNES_INITIALES = 8

interface Faute {
  ligne: number
  colonne: number
  message: string
  titre: string
}

export default function ProductImport() {
  const [rows, setRows] = useState<string[][]>(() =>
    Array.from({ length: LIGNES_INITIALES }, () => ligneVide()),
  )
  const [historique, setHistorique] = useState<string[][][]>([])
  const [cible, setCible] = useState<[number, number] | null>(null)
  const [importees, setImportees] = useState<number | null>(null)

  /**
   * Contrôle de toute la grille.
   *
   * Recalculé à chaque frappe plutôt qu’au moment d’importer : une faute
   * signalée trois minutes après avoir été commise oblige à retrouver où
   * l’on en était.
   */
  const { erreurs, fautes, valides, remplies } = useMemo(() => {
    const erreurs = new Map<string, string>()
    const fautes: Faute[] = []
    let valides = 0
    let remplies = 0
    const vus = new Map<string, number>()

    rows.forEach((ligne, i) => {
      if (estVide(ligne)) return
      remplies++
      const objet = enObjet(ligne)
      let saine = true

      COLONNES.forEach((col, j) => {
        const message = col.controle?.(ligne[j] ?? '', objet) ?? null
        if (message) {
          erreurs.set(`${i}:${j}`, message)
          fautes.push({ ligne: i, colonne: j, message, titre: col.titre })
          saine = false
        }
      })

      // Doublon à l’intérieur du lot lui-même : deux lignes qui portent le
      // même identifiant. Le contrôle de colonne ne peut pas le voir, il
      // ne regarde qu’une ligne à la fois.
      const id = (objet.id ?? '').trim()
      if (id) {
        const premier = vus.get(id)
        if (premier !== undefined) {
          const message = `Identifiant déjà utilisé à la ligne ${premier + 1}`
          erreurs.set(`${i}:0`, message)
          fautes.push({ ligne: i, colonne: 0, message, titre: 'Identifiant' })
          saine = false
        } else vus.set(id, i)
      }

      if (saine) valides++
    })

    return { erreurs, fautes, valides, remplies }
  }, [rows])

  const changer = (suivantes: string[][]) => {
    setHistorique((h) => [...h.slice(-19), rows])
    setRows(suivantes)
    setImportees(null)
  }

  const annuler = () => {
    const precedent = historique.at(-1)
    if (!precedent) return
    setHistorique((h) => h.slice(0, -1))
    setRows(precedent)
  }

  const ajouterLignes = (n: number) =>
    changer([...rows, ...Array.from({ length: n }, () => ligneVide())])

  const viderFautives = () => changer(rows.filter((l, i) => estVide(l) || !fautes.some((f) => f.ligne === i)))

  const toutEffacer = () => changer(Array.from({ length: LIGNES_INITIALES }, () => ligneVide()))

  /**
   * Modèle de classeur, en CSV séparé par des points-virgules.
   *
   * Point-virgule et non virgule : c’est ce qu’attend Excel dans un
   * environnement francophone, où la virgule est le séparateur décimal.
   * Le BOM en tête fait lire l’UTF-8 correctement par Excel — sans lui,
   * « Contenance » s’affiche « Contenanceâ€¯».
   */
  const telechargerModele = () => {
    const entetes = COLONNES.map((c) => c.titre).join(';')
    const exemple = COLONNES.map((c) => {
      if (c.cle === 'id') return 'rose-de-minuit'
      if (c.cle === 'name') return 'Eau de Parfum Rose de Minuit'
      if (c.cle === 'brand') return 'ROSERA'
      if (c.cle === 'category') return 'parfum'
      if (c.cle === 'subcategory') return 'parfum-femme'
      if (c.cle === 'type') return 'eau-de-parfum-femme'
      if (c.cle === 'price') return '42000'
      if (c.cle === 'volume') return '50 ml'
      if (c.cle === 'description') return 'Un sillage de rose poivrée, tenu du matin au soir.'
      if (c.cle === 'tint1') return '#6b1230'
      if (c.cle === 'tint2') return '#d9a987'
      return ''
    }).join(';')

    const blob = new Blob([`﻿${entetes}\n${exemple}\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'modele-import-produits.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const importer = () => {
    // ⚠️ Il n’y a pas de service pour recevoir ces produits : le catalogue
    // vit dans un fichier TypeScript du dépôt. On ne feint donc pas
    // d’enregistrer — on compte, et on le dit.
    setImportees(valides)
  }

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader
        title="Ajout en masse"
        subtitle="Collez une sélection depuis Excel, ou saisissez directement dans la grille."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={telechargerModele} className={BTN_GHOST}>
              <Download size={15} aria-hidden="true" />
              Modèle Excel
            </button>
            <button type="button" onClick={annuler} disabled={!historique.length} className={BTN_GHOST}>
              <RotateCcw size={15} aria-hidden="true" />
              Annuler
            </button>
            <button type="button" onClick={importer} disabled={valides === 0} className={BTN}>
              <Upload size={15} aria-hidden="true" />
              Importer {valides > 0 && `(${valides})`}
            </button>
          </div>
        }
      />

      {/* Mode d’emploi, court. Une grille de tableur n’est évidente que
          pour qui en a déjà utilisé une au clavier. */}
      <Card className="mb-4" title="Comment remplir">
        <div className="grid grid-cols-4 gap-5 max-xl:grid-cols-2 max-sm:grid-cols-1">
          {[
            {
              icone: ClipboardPaste,
              titre: 'Coller depuis Excel',
              texte: 'Sélectionnez vos cellules dans le classeur, revenez ici, cliquez une case et collez. Les lignes manquantes sont créées.',
            },
            {
              icone: Plus,
              titre: 'Au clavier',
              texte: 'Flèches pour se déplacer, Entrée pour modifier, Tab pour la colonne suivante, Suppr pour vider. Taper remplace directement.',
            },
            {
              icone: RotateCcw,
              titre: 'Recopier vers le bas',
              texte: 'Ctrl+D (⌘D) recopie la cellule sur toutes les lignes en dessous. La marque ne se retape pas quarante fois.',
            },
            {
              icone: AlertTriangle,
              titre: 'Les fautes se voient',
              texte: 'Une cellule fautive devient rose et porte un coin rouge. Le détail est listé sous la grille, cliquable.',
            },
          ].map(({ icone: Icone, titre, texte }) => (
            <div key={titre} className="flex gap-3">
              <Icone size={18} className="mt-0.5 shrink-0 text-ardoise" aria-hidden="true" />
              <div>
                <p className="text-[13px] font-medium text-encre">{titre}</p>
                <p className="mt-1 text-[12px] leading-relaxed text-ardoise">{texte}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Barre d’état, toujours visible au-dessus de la grille. */}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Chip tone="noir">{remplies} ligne{remplies === 1 ? '' : 's'} remplie{remplies === 1 ? '' : 's'}</Chip>
        {valides > 0 && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[#137333]">
            <CheckCircle2 size={15} aria-hidden="true" />
            {valides} prête{valides === 1 ? '' : 's'} à importer
          </span>
        )}
        {fautes.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-[#c5221f]">
            <AlertTriangle size={15} aria-hidden="true" />
            {fautes.length} point{fautes.length === 1 ? '' : 's'} à corriger
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => ajouterLignes(5)} className={BTN_TEXT}>
            <Plus size={15} aria-hidden="true" />
            5 lignes
          </button>
          {fautes.length > 0 && (
            <button type="button" onClick={viderFautives} className={BTN_TEXT}>
              <Trash2 size={15} aria-hidden="true" />
              Retirer les lignes fautives
            </button>
          )}
          <button type="button" onClick={toutEffacer} className={BTN_TEXT}>
            Tout effacer
          </button>
        </div>
      </div>

      <Sheet rows={rows} onChange={changer} erreurs={erreurs} cible={cible} />

      {fautes.length > 0 && (
        <Card
          className="mt-4"
          flush
          title={`À corriger (${fautes.length})`}
          subtitle="Cliquez une ligne pour aller à la cellule."
        >
          <ul className="max-h-[260px] overflow-y-auto">
            {fautes.map((f, i) => (
              <li key={`${f.ligne}-${f.colonne}-${i}`}>
                <button
                  type="button"
                  onClick={() => setCible([f.ligne, f.colonne])}
                  className="flex w-full items-center gap-3 border-b border-filet-clair px-6 py-2.5 text-left transition-colors hover:bg-[#fef3f2]"
                >
                  <span className="w-16 shrink-0 text-[12px] text-ardoise">Ligne {f.ligne + 1}</span>
                  <span className="w-28 shrink-0 truncate text-[12px] font-medium text-encre">{f.titre}</span>
                  <span className="text-[13px] text-[#c5221f]">{f.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {importees !== null && (
        <Card className="mt-4" title="Résultat">
          <p className="text-[13px] leading-relaxed text-encre">
            <strong className="font-medium">{importees} produit{importees === 1 ? '' : 's'} contrôlé{importees === 1 ? '' : 's'} et prêt{importees === 1 ? '' : 's'}.</strong>
          </p>
          {/*
            Le moment de vérité d’un écran d’import : ne pas afficher
            « Importé avec succès » quand rien n’a été enregistré. Le
            catalogue vit dans un fichier du dépôt, il n’y a aucun service
            pour recevoir ces lignes.
          */}
          <p className={`${MUTED} mt-2 leading-relaxed`}>
            Rien n’a été enregistré : le catalogue est écrit dans{' '}
            <code className="rounded bg-fond px-1.5 py-0.5 text-[12px] text-encre">src/data/products.ts</code> et
            aucun service ne peut recevoir ces produits. Le contrôle, lui, est réel — ces lignes passeraient. Le jour
            où un service existera, ce bouton l’appellera sans que l’écran change.
          </p>
        </Card>
      )}
    </>
  )
}
