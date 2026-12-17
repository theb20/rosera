import { MARGE_PAR_DEFAUT } from './analyses'
import type { Category, Product } from '../domain/data/products'

/**
 * Prix d’achat, change et marge.
 *
 * Trois règles tenues ici :
 *
 * 1. **Le prix d’achat ne sort jamais vers la boutique.** Il est servi par
 *    une route réservée (`/v1/catalog/costs`) et rangé en base à part du
 *    produit. Rien de ce fichier n’est importé par `src/` côté client.
 * 2. **L’argent se compte en entiers.** Les euros circulent en centimes, les
 *    francs en unités. Aucun total ne repose sur un flottant accumulé.
 * 3. **Une valeur estimée le dit.** Un produit sans prix d’achat n’est pas
 *    compté comme ayant coûté zéro : il est mis de côté et dénombré.
 */

/**
 * Parité du franc CFA (XOF) avec l’euro : fixe, et non un cours du jour.
 *
 * 1 EUR = 655,957 XOF depuis le 1ᵉʳ janvier 1999, garantie par le Trésor
 * français. Il n’y a donc pas de taux à rafraîchir, et une boutique qui
 * facture en francs n’a aucun risque de change sur ses achats en euros.
 * Ce qui varie, et que le gérant règle, ce sont les frais d’approche.
 */
export const PARITE_EUR_XOF = 655.957

export interface ReglagesFinance {
  /**
   * Transport, douane, frais bancaires : ce qui s’ajoute au prix facturé par
   * le fournisseur avant que la marchandise soit en rayon, en pourcentage.
   */
  fraisApproche: number
  /** Taux de marge visé par rayon, en pourcentage du prix de vente. */
  margeParDefaut: Record<Category, number>
  /** Les prix conseillés tombent sur un multiple de cette somme, en francs. */
  arrondi: number
}

export const REGLAGES_FINANCE: ReglagesFinance = {
  fraisApproche: 0,
  margeParDefaut: { ...MARGE_PAR_DEFAUT },
  arrondi: 500,
}

/** Prix d’achat rendu en francs, frais d’approche compris. */
export function coutEnFrancs(centimesEuro: number, fraisApproche: number): number {
  if (!Number.isFinite(centimesEuro) || centimesEuro <= 0) return 0
  const frais = Number.isFinite(fraisApproche) ? Math.max(fraisApproche, 0) : 0
  return Math.round((centimesEuro / 100) * PARITE_EUR_XOF * (1 + frais / 100))
}

/**
 * Prix de vente qui laisse la marge visée.
 *
 * La marge est exprimée en pourcentage du **prix de vente**, pas du coût —
 * c’est la convention du commerce de détail, et celle déjà retenue par
 * l’écran des statistiques. Vendre avec 40 % de marge un article acheté
 * 6 000 F veut donc dire le vendre 10 000 F, pas 8 400 F.
 *
 * L’arrondi se fait vers le haut : arrondir au plus proche ferait passer la
 * moitié des références sous la marge visée, ce que personne ne décide
 * volontairement article par article.
 */
export function prixConseille(coutFrancs: number, marge: number, arrondi: number): number {
  if (coutFrancs <= 0) return 0
  const taux = Number.isFinite(marge) ? Math.min(Math.max(marge, 0), 95) : 0
  const brut = coutFrancs / (1 - taux / 100)
  const pas = Number.isFinite(arrondi) && arrondi > 0 ? arrondi : 1
  return Math.ceil(brut / pas) * pas
}

/** Marge réellement obtenue au prix affiché, en pourcentage du prix de vente. */
export function margeConstatee(prix: number, coutFrancs: number): number | null {
  if (prix <= 0 || coutFrancs <= 0) return null
  return ((prix - coutFrancs) / prix) * 100
}

export interface Cout {
  productId: string
  /** Prix d’achat unitaire, en centimes d’euro. */
  costEur: number | null
  /** Marge visée propre au produit ; sinon celle du rayon s’applique. */
  margin: number | null
  updatedAt?: string
}

/** Taux de marge retenu pour un produit : le sien, sinon celui de son rayon. */
export function tauxRetenu(produit: Product, cout: Cout | undefined, reglages: ReglagesFinance): number {
  if (cout?.margin != null && cout.margin > 0) return cout.margin
  return reglages.margeParDefaut[produit.category] ?? 0
}

export interface LigneValeur {
  produit: Product
  /** Unités en stock ; 0 si le stock n’est pas renseigné. */
  unites: number
  /** Le stock est-il renseigné ? Sinon la ligne ne pèse rien, et on le dit. */
  stockConnu: boolean
  coutUnitaire: number
  prix: number
  valeurAchat: number
  valeurVente: number
  marge: number | null
}

export interface Portefeuille {
  lignes: LigneValeur[]
  /** Références dont le prix d’achat manque : hors de tous les totaux. */
  sansCout: Product[]
  /** Références au prix d’achat connu mais au stock non renseigné. */
  sansStock: Product[]
  /** Références vendues sous leur prix d’achat. */
  aPerte: LigneValeur[]
  valeurAchat: number
  valeurVente: number
  margeTheorique: number
  tauxMoyen: number | null
  unites: number
  parRayon: {
    category: Category
    valeurAchat: number
    valeurVente: number
    margeTheorique: number
    unites: number
  }[]
}

/**
 * Valeur théorique du stock, au prix d’achat et au prix de vente.
 *
 * « Théorique » n’est pas une précaution de style : ce que vaut un stock
 * dépend de ce qui se vendra, et un invendu ne vaut pas son prix affiché.
 * Le chiffre répond à une question précise — *si tout partait au prix du
 * catalogue, qu’est-ce qui resterait* — et à aucune autre.
 *
 * Les variantes portent leur propre stock et leur propre prix. Leur coût
 * n’est pas saisi séparément : il est réparti au prorata du prix de vente,
 * une contenance double coûtant rarement le double mais rarement autant que
 * la simple. L’approximation est signalée à l’écran.
 */
export function portefeuille(
  produits: Product[],
  couts: Map<string, Cout>,
  reglages: ReglagesFinance,
): Portefeuille {
  const lignes: LigneValeur[] = []
  const sansCout: Product[] = []
  const sansStock: Product[] = []
  const parRayon = new Map<Category, Portefeuille['parRayon'][number]>()

  for (const produit of produits) {
    if (produit.active === false) continue
    const cout = couts.get(produit.id)
    if (!cout || cout.costEur == null || cout.costEur <= 0) {
      sansCout.push(produit)
      continue
    }
    const coutUnitaire = coutEnFrancs(cout.costEur, reglages.fraisApproche)

    // Une référence à contenances multiples se compte contenance par
    // contenance : additionner le stock du produit et celui de ses variantes
    // compterait deux fois les mêmes flacons.
    const postes =
      produit.variants && produit.variants.length > 0
        ? produit.variants.map((v) => ({
            prix: v.price,
            stock: v.stock,
            // Prorata du prix : la contenance la plus chère porte la plus
            // grande part du coût.
            cout: Math.round(coutUnitaire * (produit.price > 0 ? v.price / produit.price : 1)),
          }))
        : [{ prix: produit.price, stock: produit.stock, cout: coutUnitaire }]

    let unites = 0
    let valeurAchat = 0
    let valeurVente = 0
    let stockConnu = false
    for (const poste of postes) {
      if (poste.stock == null) continue
      stockConnu = true
      unites += poste.stock
      valeurAchat += poste.cout * poste.stock
      valeurVente += poste.prix * poste.stock
    }
    if (!stockConnu) sansStock.push(produit)

    const ligne: LigneValeur = {
      produit,
      unites,
      stockConnu,
      coutUnitaire,
      prix: produit.price,
      valeurAchat,
      valeurVente,
      marge: margeConstatee(produit.price, coutUnitaire),
    }
    lignes.push(ligne)

    const vu = parRayon.get(produit.category) ?? {
      category: produit.category,
      valeurAchat: 0,
      valeurVente: 0,
      margeTheorique: 0,
      unites: 0,
    }
    vu.valeurAchat += valeurAchat
    vu.valeurVente += valeurVente
    vu.margeTheorique += valeurVente - valeurAchat
    vu.unites += unites
    parRayon.set(produit.category, vu)
  }

  const valeurAchat = lignes.reduce((s, l) => s + l.valeurAchat, 0)
  const valeurVente = lignes.reduce((s, l) => s + l.valeurVente, 0)
  const unites = lignes.reduce((s, l) => s + l.unites, 0)

  return {
    lignes,
    sansCout,
    sansStock,
    aPerte: lignes.filter((l) => l.marge != null && l.marge <= 0),
    valeurAchat,
    valeurVente,
    margeTheorique: valeurVente - valeurAchat,
    tauxMoyen: valeurVente > 0 ? ((valeurVente - valeurAchat) / valeurVente) * 100 : null,
    unites,
    parRayon: [...parRayon.values()].sort((a, b) => b.margeTheorique - a.margeTheorique),
  }
}
