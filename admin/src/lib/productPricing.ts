import { COLONNES } from './columns'
import { coutEnFrancs, prixConseille, type ReglagesFinance } from './finance'

const COL_PRIX = COLONNES.findIndex((colonne) => colonne.cle === 'price')
const COL_COUT = COLONNES.findIndex((colonne) => colonne.cle === 'costEur')
const COL_MARGE = COLONNES.findIndex((colonne) => colonne.cle === 'margin')
const COL_RAYON = COLONNES.findIndex((colonne) => colonne.cle === 'category')

const enNombre = (cellule: string) => {
  const propre = (cellule ?? '').replace(/[\s\u202f\u00a0]/g, '').replace(',', '.')
  const valeur = Number(propre)
  return propre && Number.isFinite(valeur) ? valeur : null
}

/**
 * Fills only blank sale prices; purchase costs stay private to the admin.
 */
export function completerPrix(lignes: string[][], reglages: ReglagesFinance): string[][] {
  if ([COL_PRIX, COL_COUT, COL_MARGE, COL_RAYON].some((index) => index < 0)) return lignes
  return lignes.map((ligne) => {
    if ((ligne[COL_PRIX] ?? '').trim()) return ligne
    const cout = enNombre(ligne[COL_COUT] ?? '')
    if (cout === null || cout <= 0) return ligne
    const rayon = (ligne[COL_RAYON] ?? '').trim() as keyof ReglagesFinance['margeParDefaut']
    if (!Object.prototype.hasOwnProperty.call(reglages.margeParDefaut, rayon)) return ligne
    const marge = enNombre(ligne[COL_MARGE] ?? '') ?? reglages.margeParDefaut[rayon]
    const francs = coutEnFrancs(Math.round(cout * 100), reglages.fraisApproche)
    const conseille = prixConseille(francs, marge, reglages.arrondi)
    if (conseille <= 0) return ligne
    const copie = [...ligne]
    copie[COL_PRIX] = String(conseille)
    return copie
  })
}
