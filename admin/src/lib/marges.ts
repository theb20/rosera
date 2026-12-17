import type { Category } from '../domain/data/products'
import { MARGE_PAR_DEFAUT } from './analyses'

/**
 * Taux de marge saisis par le gérant.
 *
 * Gardés dans le navigateur : ce sont des hypothèses de pilotage, pas des
 * données de la boutique. Le jour où le catalogue portera un prix d’achat
 * par référence, ce module disparaît — le bénéfice se calculera au lieu de
 * s’estimer.
 */
const CLE = 'rosera-admin-marges'

export function lireMarges(): Record<Category, number> {
  try {
    const brut: unknown = JSON.parse(localStorage.getItem(CLE) ?? 'null')
    if (!brut || typeof brut !== 'object') return { ...MARGE_PAR_DEFAUT }
    const lu = brut as Partial<Record<Category, unknown>>
    const sortie = { ...MARGE_PAR_DEFAUT }
    for (const rayon of Object.keys(MARGE_PAR_DEFAUT) as Category[]) {
      const v = lu[rayon]
      // Une valeur hors bornes vient d’une saisie ancienne ou d’un
      // bidouillage : on retombe sur la valeur par défaut plutôt que de
      // propager une marge de 400 %.
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 95) sortie[rayon] = v
    }
    return sortie
  } catch {
    return { ...MARGE_PAR_DEFAUT }
  }
}

export function ecrireMarges(marges: Record<Category, number>): void {
  try {
    localStorage.setItem(CLE, JSON.stringify(marges))
  } catch {
    // Navigation privée, quota plein : la saisie reste valable pour la
    // session en cours, il n’y a rien à signaler au gérant.
  }
}

export const margesParDefaut = () => ({ ...MARGE_PAR_DEFAUT })
