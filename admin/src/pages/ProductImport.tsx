import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileDown,
  FileSpreadsheet,
  ImagePlus,
  RefreshCw,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { COLONNES, enCellules, enObjet, enProduit, estVide, ligneVide } from '../lib/columns'
import Sheet, { parseDelimited } from '../ui/Sheet'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, MUTED } from '../ui/tokens'
import { adminApi, chargerCouts, chargerReglagesFinance, deposerImages, fetchAdminProducts } from '../lib/api'
import { mapProductWorkbookRows, readProductWorkbook, writeProductWorkbook } from '../lib/productWorkbook'
import { completerPrix } from '../lib/productPricing'
import {
  PARITE_EUR_XOF,
  REGLAGES_FINANCE,
  type Cout,
  type ReglagesFinance,
} from '../lib/finance'
import { PRODUCTS, replaceProducts, slugify, type Product } from '../domain/data/products'

/** Nombre de lignes vides à l’ouverture : assez pour commencer, pas de quoi décourager. */
const LIGNES_INITIALES = 8

const COL_ID = COLONNES.findIndex((c) => c.cle === 'id')
const COL_NOM = COLONNES.findIndex((c) => c.cle === 'name')
/**
 * Remplit l’identifiant à partir du nom, là où il manque.
 *
 * Même règle que la fiche unitaire : il se déduit du nom tant qu’on ne l’a
 * pas écrit à la main, et un identifiant saisi n’est jamais réécrit — c’est
 * l’adresse publique de la fiche, elle ne doit pas bouger toute seule.
 *
 * Le suffixe numérique évite deux lignes homonymes : « Rouge Velours » deux
 * fois donne rouge-velours puis rouge-velours-2. Les identifiants déjà au
 * catalogue comptent comme pris, sans quoi une création tomberait par
 * hasard sur un produit existant et l’écraserait en mode « mettre à jour ».
 */
function completerIdentifiants(lignes: string[][]): string[][] {
  const pris = new Set(PRODUCTS.map((produit) => produit.id))
  for (const ligne of lignes) {
    const id = (ligne[COL_ID] ?? '').trim()
    if (id) pris.add(id)
  }

  return lignes.map((ligne) => {
    if ((ligne[COL_ID] ?? '').trim()) return ligne
    const base = slugify(ligne[COL_NOM] ?? '')
    if (!base) return ligne
    let candidat = base
    for (let n = 2; pris.has(candidat); n++) candidat = `${base}-${n}`
    pris.add(candidat)
    const copie = [...ligne]
    copie[COL_ID] = candidat
    return copie
  })
}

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
  const [redoHistory, setRedoHistory] = useState<string[][][]>([])
  const [cible, setCible] = useState<[number, number] | null>(null)
  const [importees, setImportees] = useState<number | null>(null)
  const [importErreur, setImportErreur] = useState('')
  const [fichierErreur, setFichierErreur] = useState('')
  const [fichierSucces, setFichierSucces] = useState('')
  const [importing, setImporting] = useState(false)
  const [catalogueLoading, setCatalogueLoading] = useState(false)
  /**
   * « creer » refuse les identifiants déjà au catalogue ; « remplacer » les
   * met à jour. Le défaut est le refus : écraser un produit par accident se
   * répare mal, alors que la création refusée se corrige en un clic.
   */
  const [mode, setMode] = useState<'creer' | 'remplacer'>('creer')
  const [depot, setDepot] = useState('')
  const [deposant, setDeposant] = useState(false)
  const [reglages, setReglages] = useState<ReglagesFinance>(REGLAGES_FINANCE)
  const [reglagesCharges, setReglagesCharges] = useState(false)
  const [couts, setCouts] = useState<Map<string, Cout>>(() => new Map())
  const [coutsCharges, setCoutsCharges] = useState(false)
  const [erreursFinance, setErreursFinance] = useState<string[]>([])
  const [recherche, setRecherche] = useState('')
  const inputFichier = useRef<HTMLInputElement>(null)

  // Les prix d'achat ne sont pas dans le catalogue : ils arrivent d'une route
  // réservée, et sont rapprochés par identifiant.
  useEffect(() => {
    let active = true
    const signalerErreur = (message: string) =>
      setErreursFinance((erreurs) => (erreurs.includes(message) ? erreurs : [...erreurs, message]))

    void chargerCouts()
      .then((listeCouts) => {
        if (active) setCouts(new Map(listeCouts.items.map((cout) => [cout.productId, cout])))
      })
      .catch(() => {
        if (active) signalerErreur('Les prix d’achat enregistrés n’ont pas pu être chargés.')
      })
      .finally(() => {
        if (active) setCoutsCharges(true)
      })

    void chargerReglagesFinance()
      .then((listeReglages) => {
        if (!active) return
        const prochainsReglages: ReglagesFinance = listeReglages.value
          ? {
              ...REGLAGES_FINANCE,
              ...listeReglages.value,
              margeParDefaut: {
                ...REGLAGES_FINANCE.margeParDefaut,
                ...listeReglages.value.margeParDefaut,
              },
            }
          : REGLAGES_FINANCE
        setReglages(prochainsReglages)
        setReglagesCharges(true)
        setRows((current) =>
          completerPrix(completerIdentifiants(current), prochainsReglages),
        )
      })
      .catch(() => {
        if (!active) return
        signalerErreur('Les réglages de marge n’ont pas pu être chargés; les valeurs par défaut sont utilisées.')
        setReglagesCharges(true)
        setRows((current) =>
          completerPrix(completerIdentifiants(current), REGLAGES_FINANCE),
        )
      })

    return () => {
      active = false
    }
  }, [])

  /**
   * Contrôle de toute la grille.
   *
   * Recalculé à chaque frappe plutôt qu’au moment d’importer : une faute
   * signalée trois minutes après avoir été commise oblige à retrouver où
   * l’on en était.
   */
  const { erreurs, fautes, valides, remplies, miseAJour } = useMemo(() => {
    const erreurs = new Map<string, string>()
    const fautes: Faute[] = []
    const miseAJour = new Set<number>()
    let valides = 0
    let remplies = 0
    const vus = new Map<string, number>()
    const auCatalogue = new Set(PRODUCTS.map((p) => p.id))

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

        // Déjà au catalogue : faute en création, mise à jour en remplacement.
        if (auCatalogue.has(id)) {
          if (mode === 'creer') {
            const message = 'Cet identifiant existe déjà. Choisissez « Mettre le produit à jour » ci-dessus.'
            erreurs.set(`${i}:0`, message)
            fautes.push({ ligne: i, colonne: 0, message, titre: 'Identifiant' })
            saine = false
          } else {
            miseAJour.add(i)
          }
        }
      }

      if (saine) valides++
    })

    return { erreurs, fautes, valides, remplies, miseAJour }
  }, [rows, mode])

  const lignesVisibles = useMemo(() => {
    const needle = recherche
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLocaleLowerCase('fr')
    return rows.filter((row) =>
      !needle || row.some((value) =>
        value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').includes(needle),
      ),
    ).length
  }, [rows, recherche])

  const changer = (suivantes: string[][]) => {
    setHistorique((h) => [...h.slice(-19), rows])
    setRedoHistory([])
    const avecIdentifiants = completerIdentifiants(suivantes)
    setRows(reglagesCharges ? completerPrix(avecIdentifiants, reglages) : avecIdentifiants)
    setImportees(null)
  }

  const annuler = () => {
    const precedent = historique.at(-1)
    if (!precedent) return
    setHistorique((h) => h.slice(0, -1))
    setRedoHistory((h) => [...h.slice(-19), rows])
    setRows(precedent)
    setImportees(null)
  }

  const retablir = () => {
    const suivante = redoHistory.at(-1)
    if (!suivante) return
    setRedoHistory((h) => h.slice(0, -1))
    setHistorique((h) => [...h.slice(-19), rows])
    setRows(suivante)
    setImportees(null)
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
    setFichierErreur('')
    setFichierSucces('')
    void writeProductWorkbook([], 'modele-import-produits.xlsx')
      .then(() => setFichierSucces('Le modèle Excel a été téléchargé.'))
      .catch((error: unknown) => setFichierErreur(error instanceof Error ? error.message : 'Le modèle Excel n’a pas pu être créé.'))
  }

  const exporterExcel = () => {
    setFichierErreur('')
    setFichierSucces('')
    void writeProductWorkbook(rows, `catalogue-${new Date().toISOString().slice(0, 10)}.xlsx`)
      .then(() => setFichierSucces('Le classeur Excel du catalogue a été téléchargé.'))
      .catch((error: unknown) => setFichierErreur(error instanceof Error ? error.message : 'Le fichier Excel n’a pas pu être créé.'))
  }

  const ouvrirFichier = async (file: File | undefined) => {
    if (!file) return
    setFichierErreur('')
    setFichierSucces('')
    try {
      const extension = file.name.split('.').at(-1)?.toLowerCase()
      const imported = extension === 'xlsx'
        ? await readProductWorkbook(file)
        : extension === 'csv' || extension === 'tsv' || extension === 'txt'
          ? mapProductWorkbookRows(parseDelimited(await file.text()))
          : (() => { throw new Error('Formats acceptés : .xlsx, .csv et .tsv.') })()
      const existing = rows.filter((row) => !estVide(row))
      if (existing.length + imported.length > 500) {
        throw new Error('Le lot dépasserait la limite de 500 produits. Importez-le en plusieurs fichiers.')
      }
      changer([
        ...existing,
        ...imported,
        ...Array.from({ length: LIGNES_INITIALES }, () => ligneVide()),
      ])
      setFichierSucces(`${imported.length} ligne${imported.length === 1 ? '' : 's'} ajoutée${imported.length === 1 ? '' : 's'} à la grille.`)
    } catch (error) {
      setFichierErreur(error instanceof Error ? error.message : 'Le fichier n’a pas pu être lu.')
    }
  }

  const importer = async () => {
    if (remplies > 500) {
      setImportErreur('Le lot dépasse la limite de 500 produits. Importez-le en plusieurs fois.')
      return
    }
    setImporting(true)
    setImportErreur('')
    setImportees(null)
    const produits = rows
      .map((row, index) => ({ row, index }))
      .filter(({ row, index }) => !estVide(row) && !fautes.some((faute) => faute.ligne === index))
      .map(({ row }) => enProduit(enObjet(row)))

    try {
      const response = await adminApi<{ items: Product[]; total: number }>('/v1/catalog/products/bulk', {
        method: 'POST',
        body: JSON.stringify(mode === 'remplacer' ? { mode: 'remplacer', products: produits } : produits),
      })
      // Un produit mis à jour remplace le sien dans le catalogue en mémoire ;
      // un produit neuf s'ajoute. Sans cela, la liste afficherait deux fois
      // le même identifiant jusqu'au prochain rechargement.
      const parId = new Map(PRODUCTS.map((p) => [p.id, p]))
      for (const produit of response.items) parId.set(produit.id, produit)
      replaceProducts([...parId.values()])
      setImportees(response.total)
    } catch (error) {
      setImportErreur(error instanceof Error ? error.message : 'L’import a échoué.')
    } finally {
      setImporting(false)
    }
  }

  /**
   * Exporte le catalogue dans la grille, prêt à être corrigé puis réimporté.
   *
   * C'est la moitié manquante de l'import en masse : sans elle, modifier
   * trente produits obligeait à les ressaisir de mémoire.
   */
  const chargerCatalogue = async () => {
    setCatalogueLoading(true)
    setImportErreur('')
    try {
      const { items } = await fetchAdminProducts()
      if (items.length === 0) {
        setImportErreur('Le catalogue est vide : rien à charger.')
        return
      }
      replaceProducts(items)
      setMode('remplacer')
      changer([...items.map((produit) => enCellules(produit, couts.get(produit.id))), ligneVide()])
    } catch (error) {
      setImportErreur(error instanceof Error ? error.message : 'Le catalogue n’a pas pu être chargé.')
    } finally {
      setCatalogueLoading(false)
    }
  }

  /** Enregistre la grille en CSV, pour la retravailler dans un tableur. */
  const exporterCsv = () => {
    const echapper = (cellule: string) => `"${cellule.replace(/"/g, '""')}"`
    const lignes = [
      COLONNES.map((c) => c.titre).join(';'),
      ...rows.filter((ligne) => !estVide(ligne)).map((ligne) => ligne.map(echapper).join(';')),
    ]
    const blob = new Blob([`\ufeff${lignes.join('\n')}\n`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `catalogue-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  /**
   * Dépose des images sur le serveur et rend leurs adresses, prêtes à coller.
   *
   * Les adresses ne sont pas placées d'office dans une cellule : on ne sait
   * pas laquelle, ni s'il s'agit d'une photo ou d'une image de récit. Elles
   * sont donc affichées et copiées dans le presse-papiers.
   */
  const deposer = async (fichiers: FileList | null) => {
    if (!fichiers || fichiers.length === 0) return
    setDeposant(true)
    setDepot('')
    setImportErreur('')
    try {
      const deposees = await deposerImages([...fichiers])
      const adresses = deposees.map((image) => image.url).join(' ; ')
      setDepot(adresses)
      try {
        await navigator.clipboard.writeText(adresses)
      } catch {
        /* presse-papiers refusé : les adresses restent affichées */
      }
    } catch (error) {
      setImportErreur(error instanceof Error ? error.message : 'Le dépôt des images a échoué.')
    } finally {
      setDeposant(false)
    }
  }

  return (
    <>
      <Link to="/produits" className={`${BTN_TEXT} -ml-3 mb-2`}>
        <ArrowLeft size={16} aria-hidden="true" />
        Produits
      </Link>

      <PageHeader
        title="Produits en masse"
        subtitle="Un tableur de produits connecté au catalogue : Excel, sélection au clavier, contrôles et mise à jour en lot."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => inputFichier.current?.click()} className={BTN_GHOST}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              Ouvrir Excel / CSV
            </button>
            <input
              ref={inputFichier}
              type="file"
              accept=".xlsx,.csv,.tsv,.txt"
              className="sr-only"
              onChange={(event) => {
                void ouvrirFichier(event.target.files?.[0])
                event.target.value = ''
              }}
            />
            <button type="button" onClick={chargerCatalogue} disabled={!coutsCharges || catalogueLoading} className={BTN_GHOST}>
              <RefreshCw size={15} aria-hidden="true" />
              {catalogueLoading ? 'Chargement du catalogue…' : coutsCharges ? 'Charger le catalogue' : 'Chargement des prix d’achat…'}
            </button>
            <button type="button" onClick={telechargerModele} className={BTN_GHOST}>
              <Download size={15} aria-hidden="true" />
              Modèle XLSX
            </button>
            <button type="button" onClick={exporterExcel} className={BTN_GHOST}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              Exporter Excel
            </button>
            <button type="button" onClick={exporterCsv} disabled={remplies === 0} className={BTN_GHOST}>
              <FileDown size={15} aria-hidden="true" />
              Exporter en CSV
            </button>
            <button type="button" onClick={annuler} disabled={!historique.length} className={BTN_GHOST}>
              <RotateCcw size={15} aria-hidden="true" />
              Annuler
            </button>
            <button type="button" onClick={retablir} disabled={!redoHistory.length} className={BTN_GHOST}>
              <Redo2 size={15} aria-hidden="true" />
              Rétablir
            </button>
            <button type="button" onClick={importer} disabled={valides === 0 || importing} className={BTN}>
              <Upload size={15} aria-hidden="true" />
              {importing ? 'Enregistrement…' : `${mode === 'remplacer' ? 'Enregistrer' : 'Importer'} ${valides > 0 ? `(${valides})` : ''}`}
            </button>
          </div>
        }
      />

      {/* Mode d’emploi, court. Une grille de tableur n’est évidente que
          pour qui en a déjà utilisé une au clavier. */}
      <Card className="mb-4" title="Comment remplir">
        <div className="grid grid-cols-5 gap-5 max-xl:grid-cols-2 max-sm:grid-cols-1">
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
                titre: 'Plages et historique',
                texte: 'Maj + flèches sélectionne une plage. Copiez, coupez ou collez; Ctrl+Z annule et Ctrl+Y rétablit.',
              },
            {
              icone: Search,
              titre: 'Trier et rechercher',
              texte: 'La recherche filtre toutes les colonnes. Cliquez sur un en-tête pour trier la feuille.',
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

      {/* Deux réglages qui changent ce que fait le bouton « Importer » :
          ce qu’il advient d’un identifiant déjà connu, et d’où viennent les
          images. Ils sont côte à côte parce qu’on les touche au même moment. */}
      <Card className="mb-4" title="Avant d’importer">
        <div className="grid grid-cols-3 gap-6 max-lg:grid-cols-1">
          <div>
            <p className="text-[13px] font-medium text-encre">Si l’identifiant existe déjà</p>
            <div className="mt-2 flex flex-col gap-2">
              {([
                ['creer', 'Refuser l’import', 'Rien n’est écrasé. À utiliser pour ajouter de nouvelles références.'],
                ['remplacer', 'Mettre le produit à jour', 'Les champs de la grille remplacent ceux du catalogue, variantes comprises.'],
              ] as const).map(([valeur, titre, texte]) => (
                <label
                  key={valeur}
                  className={`flex cursor-pointer gap-2.5 rounded border px-3 py-2.5 transition-colors ${
                    mode === valeur ? 'border-noir bg-[#faf9f7]' : 'border-filet hover:border-ardoise'
                  }`}
                >
                  <input
                    type="radio"
                    name="mode-import"
                    value={valeur}
                    checked={mode === valeur}
                    onChange={() => setMode(valeur)}
                    className="mt-0.5 accent-noir"
                  />
                  <span>
                    <span className="block text-[13px] text-encre">{titre}</span>
                    <span className={`${MUTED} mt-0.5 block leading-relaxed`}>{texte}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[13px] font-medium text-encre">Images</p>
            <p className={`${MUTED} mt-2 leading-relaxed`}>
              Dans les colonnes <strong className="font-medium text-encre">Images</strong> et{' '}
              <strong className="font-medium text-encre">Récit</strong>, une adresse peut être un fichier déjà
              présent (<code className="text-[12px]">/imgs/parfum.jpg</code>), une adresse complète
              (<code className="text-[12px]">https://…</code>), ou un fichier déposé ici. Séparez-les par une virgule.
            </p>
            <label className={`${BTN_GHOST} mt-3 cursor-pointer`}>
              <ImagePlus size={15} aria-hidden="true" />
              {deposant ? 'Dépôt en cours…' : 'Déposer des images'}
              <input
                type="file"
                multiple
                accept="image/*"
                disabled={deposant}
                onChange={(e) => {
                  void deposer(e.target.files)
                  e.target.value = ''
                }}
                className="sr-only"
              />
            </label>
            {depot && (
              <div className="mt-3 rounded border border-filet bg-[#faf9f7] px-3 py-2.5">
                <p className={MUTED}>Adresses copiées dans le presse-papiers. Collez-les dans une cellule.</p>
                <p className="mt-1.5 break-all text-[12px] text-encre">{depot}</p>
              </div>
            )}
          </div>

          <div>
            <p className="text-[13px] font-medium text-encre">Prix d’achat et marge</p>
            <p className={`${MUTED} mt-2 leading-relaxed`}>
              La colonne <strong className="font-medium text-encre">Prix d’achat (€)</strong> reste au
              back-office : elle n’atteint jamais la boutique. Laissez la colonne{' '}
              <strong className="font-medium text-encre">Prix</strong> vide et elle se remplit toute
              seule — le prix d’achat converti à {PARITE_EUR_XOF.toLocaleString('fr-FR')} F pour 1 €,
              augmenté de la marge visée, arrondi au-dessus.
            </p>
            <p className={`${MUTED} mt-2 leading-relaxed`}>
              Marge appliquée pour {Object.keys(reglages.margeParDefaut).length} rayons, frais d’approche à{' '}
              {reglages.fraisApproche} %. Le taux EUR/XOF est fixe; seuls les frais, marges et arrondis se règlent
              dans le{' '}
              <Link to="/portefeuille" className="underline">Portefeuille</Link>.
            </p>
            {erreursFinance.map((erreur) => (
              <p key={erreur} role="alert" className="mt-2 text-[12px] text-[#8c1d18]">
                {erreur}
              </p>
            ))}
          </div>
        </div>
        <div className="mt-4 border-t border-filet-clair pt-4">
          <p className="text-[13px] font-medium text-encre">Teintes liées au produit</p>
          <p className={`${MUTED} mt-1 leading-relaxed`}>
            La colonne <strong className="font-medium text-encre">Teintes du produit</strong> appartient à la fiche de
            la même ligne. Pour une nouvelle fiche, laissez l’identifiant vide : le produit et ses teintes seront créés
            ensemble. Pour une fiche existante, gardez son identifiant et choisissez « Mettre le produit à jour ».
          </p>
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
        {miseAJour.size > 0 && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-ardoise">
            <RefreshCw size={15} aria-hidden="true" />
            {miseAJour.size} mettra{miseAJour.size === 1 ? '' : 'ont'} à jour un produit existant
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

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <label className="flex h-9 min-w-[240px] flex-1 items-center gap-2 rounded border border-filet bg-white px-3 text-ardoise focus-within:border-noir">
          <Search size={15} aria-hidden="true" />
          <input
            value={recherche}
            onChange={(event) => setRecherche(event.target.value)}
            placeholder="Rechercher dans toutes les colonnes…"
            aria-label="Rechercher dans la feuille produit"
            className="w-full bg-transparent text-[13px] text-encre outline-none placeholder:text-[#80868b]"
          />
          {recherche && (
            <button type="button" onClick={() => setRecherche('')} className="text-[12px] text-ardoise hover:text-encre">
              Effacer
            </button>
          )}
        </label>
        <span className="text-[12px] text-ardoise">
          {recherche
            ? `${lignesVisibles} ligne(s) filtrée(s)`
            : 'Tri : cliquez sur un en-tête'}
        </span>
      </div>

      <Sheet
        rows={rows}
        onChange={changer}
        onUndo={annuler}
        onRedo={retablir}
        erreurs={erreurs}
        cible={cible}
        recherche={recherche}
      />

      {fichierErreur && (
        <p role="alert" className="mt-3 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Fichier non traité : {fichierErreur}
        </p>
      )}
      {fichierSucces && (
        <p role="status" className="mt-3 rounded border border-[#b7dfc0] bg-[#e6f4ea] px-4 py-3 text-[13px] text-[#137333]">
          {fichierSucces}
        </p>
      )}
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
            <strong className="font-medium">
              {importees} produit{importees === 1 ? '' : 's'} enregistré{importees === 1 ? '' : 's'} dans le catalogue partagé
              {miseAJour.size > 0 ? `, dont ${miseAJour.size} mis à jour` : ''}.
            </strong>
          </p>
          <p className={`${MUTED} mt-2 leading-relaxed`}>Ils sont maintenant disponibles dans l’API et sur la boutique.</p>
        </Card>
      )}
      {importErreur && (
        <p role="alert" className="mt-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          Import impossible : {importErreur}. Aucun produit du lot n’a été enregistré.
        </p>
      )}
    </>
  )
}
