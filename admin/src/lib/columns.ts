import { CATEGORIES, PRODUCTS } from '../domain/data/products'

/**
 * Colonnes de l’import en masse.
 *
 * Une colonne n’est pas qu’un intitulé : elle porte sa règle de contrôle.
 * Rassembler les deux ici évite le travers habituel des imports — une
 * grille qui accepte tout, un serveur qui refuse tout, et personne qui
 * sache quelle ligne pose problème.
 *
 * Chaque règle rend un message en français, destiné à la personne qui
 * saisit : « Prix manquant » et non « price: required ».
 */
export type ChampType = 'texte' | 'nombre' | 'liste' | 'booleen' | 'couleur' | 'long'

export interface Colonne {
  /** Clé du champ Produit. */
  cle: string
  /** Intitulé affiché en tête de colonne. */
  titre: string
  type: ChampType
  /** Largeur de la colonne, en pixels. */
  largeur: number
  /** Obligatoire pour qu’une ligne soit importable. */
  requis?: boolean
  /** Valeurs admises, pour les listes. */
  options?: string[]
  /** Aide affichée au survol de l’en-tête. */
  aide: string
  /**
   * Contrôle. Rend `null` quand tout va bien, sinon le message à afficher.
   * `ligne` donne accès aux autres cellules — le sous-rayon dépend du rayon.
   */
  controle?: (valeur: string, ligne: Record<string, string>) => string | null
}

const nombre = (valeur: string): number | null => {
  if (!valeur.trim()) return null
  // Espaces fines, espaces insécables et virgule décimale : ce que produit
  // un copier-coller depuis un tableur français.
  const propre = valeur.replace(/[\s  ]/g, '').replace(',', '.')
  const n = Number(propre)
  return Number.isFinite(n) ? n : null
}

const COULEUR = /^#[0-9a-f]{6}$/i
const IDENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const COLONNES: Colonne[] = [
  {
    cle: 'id',
    titre: 'Identifiant',
    type: 'texte',
    largeur: 180,
    requis: true,
    aide: 'Identifiant d’URL, en minuscules et tirets. Il devient l’adresse de la fiche : /produit/oud-satin.',
    controle: (v) => {
      if (!v.trim()) return 'Identifiant manquant'
      if (!IDENT.test(v.trim())) return 'Minuscules, chiffres et tirets seulement'
      if (PRODUCTS.some((p) => p.id === v.trim())) return 'Cet identifiant existe déjà au catalogue'
      return null
    },
  },
  {
    cle: 'name',
    titre: 'Nom',
    type: 'texte',
    largeur: 220,
    requis: true,
    aide: 'Nom affiché sur la fiche et dans les listes.',
    controle: (v) => (v.trim() ? (v.trim().length < 3 ? 'Nom trop court' : null) : 'Nom manquant'),
  },
  {
    cle: 'brand',
    titre: 'Marque',
    type: 'texte',
    largeur: 160,
    requis: true,
    aide: 'Maison qui signe le produit. Une marque inconnue sera créée.',
    controle: (v) => (v.trim() ? null : 'Marque manquante'),
  },
  {
    cle: 'category',
    titre: 'Rayon',
    type: 'liste',
    largeur: 150,
    requis: true,
    options: CATEGORIES.map((c) => c.id),
    aide: 'Rayon du catalogue. Il détermine les sous-rayons admis.',
    controle: (v) => {
      if (!v.trim()) return 'Rayon manquant'
      return CATEGORIES.some((c) => c.id === v.trim()) ? null : `Rayon inconnu : ${v}`
    },
  },
  {
    cle: 'subcategory',
    titre: 'Sous-rayon',
    type: 'liste',
    largeur: 200,
    requis: true,
    aide: 'Doit appartenir au rayon choisi : la liste se restreint toute seule.',
    controle: (v, ligne) => {
      if (!v.trim()) return 'Sous-rayon manquant'
      const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
      if (!rayon) return null // Le rayon signale déjà son propre défaut.
      return rayon.subcategories.some((s) => s.id === v.trim())
        ? null
        : `« ${v} » n’appartient pas au rayon ${rayon.label}`
    },
  },
  {
    cle: 'type',
    titre: 'Type',
    type: 'liste',
    largeur: 180,
    requis: true,
    aide: 'Type de produit, à l’intérieur du sous-rayon.',
    controle: (v, ligne) => {
      if (!v.trim()) return 'Type manquant'
      const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
      const sous = rayon?.subcategories.find((s) => s.id === ligne.subcategory?.trim())
      if (!sous) return null
      return sous.types.some((t) => t.id === v.trim()) ? null : `« ${v} » n’est pas un type de ${sous.label}`
    },
  },
  {
    cle: 'price',
    titre: 'Prix',
    type: 'nombre',
    largeur: 120,
    requis: true,
    aide: 'Prix de vente, dans la devise de la boutique. Sans séparateur.',
    controle: (v) => {
      const n = nombre(v)
      if (n === null) return v.trim() ? 'Prix illisible' : 'Prix manquant'
      if (n <= 0) return 'Le prix doit être positif'
      return null
    },
  },
  {
    cle: 'oldPrice',
    titre: 'Prix barré',
    type: 'nombre',
    largeur: 120,
    aide: 'Ancien prix, affiché barré. Laisser vide s’il n’y a pas de baisse.',
    controle: (v, ligne) => {
      if (!v.trim()) return null
      const n = nombre(v)
      if (n === null) return 'Prix barré illisible'
      const prix = nombre(ligne.price ?? '')
      if (prix !== null && n <= prix) return 'Le prix barré doit dépasser le prix de vente'
      return null
    },
  },
  {
    cle: 'volume',
    titre: 'Contenance',
    type: 'texte',
    largeur: 120,
    aide: 'Telle qu’affichée sous le nom, par exemple « 50 ml ».',
  },
  {
    cle: 'stock',
    titre: 'Stock',
    type: 'nombre',
    largeur: 100,
    aide: 'Unités disponibles. Vide signifie « non renseigné », ce qui n’est pas zéro.',
    controle: (v) => {
      if (!v.trim()) return null
      const n = nombre(v)
      if (n === null || !Number.isInteger(n)) return 'Nombre entier attendu'
      return n < 0 ? 'Stock négatif' : null
    },
  },
  {
    cle: 'rating',
    titre: 'Note',
    type: 'nombre',
    largeur: 90,
    aide: 'Note sur 5. À ne renseigner que si elle repose sur de vrais avis.',
    controle: (v) => {
      if (!v.trim()) return null
      const n = nombre(v)
      if (n === null) return 'Note illisible'
      return n < 0 || n > 5 ? 'Entre 0 et 5' : null
    },
  },
  {
    cle: 'reviews',
    titre: 'Avis',
    type: 'nombre',
    largeur: 90,
    aide: 'Nombre d’avis reçus.',
    controle: (v) => {
      if (!v.trim()) return null
      const n = nombre(v)
      return n === null || !Number.isInteger(n) || n < 0 ? 'Nombre entier positif attendu' : null
    },
  },
  {
    cle: 'description',
    titre: 'Description',
    type: 'long',
    largeur: 320,
    requis: true,
    aide: 'Deux ou trois phrases. C’est le texte lu sous le nom, sur la fiche.',
    controle: (v) => (v.trim().length >= 20 ? null : v.trim() ? 'Description trop courte' : 'Description manquante'),
  },
  {
    cle: 'highlights',
    titre: 'Points forts',
    type: 'texte',
    largeur: 240,
    aide: 'Trois au plus, séparés par un point-virgule. Trois mots chacun : ils sont lus en diagonale.',
    controle: (v) => {
      if (!v.trim()) return null
      const items = v.split(';').map((s) => s.trim()).filter(Boolean)
      return items.length > 3 ? 'Trois points forts au plus' : null
    },
  },
  {
    cle: 'tint1',
    titre: 'Teinte 1',
    type: 'couleur',
    largeur: 110,
    requis: true,
    aide: 'Première couleur du visuel de remplacement, au format #rrggbb.',
    controle: (v) => (COULEUR.test(v.trim()) ? null : v.trim() ? 'Format attendu : #rrggbb' : 'Teinte manquante'),
  },
  {
    cle: 'tint2',
    titre: 'Teinte 2',
    type: 'couleur',
    largeur: 110,
    requis: true,
    aide: 'Seconde couleur du dégradé, au format #rrggbb.',
    controle: (v) => (COULEUR.test(v.trim()) ? null : v.trim() ? 'Format attendu : #rrggbb' : 'Teinte manquante'),
  },
  {
    cle: 'engravable',
    titre: 'Gravable',
    type: 'booleen',
    largeur: 100,
    options: ['oui', 'non'],
    aide: 'Éligible à la gravure offerte.',
  },
  {
    cle: 'noPromo',
    titre: 'Hors promo',
    type: 'booleen',
    largeur: 110,
    options: ['oui', 'non'],
    aide: 'Exclu des codes de réduction. Le panier le signale sur la ligne.',
  },
  {
    cle: 'isNew',
    titre: 'Nouveauté',
    type: 'booleen',
    largeur: 110,
    options: ['oui', 'non'],
    aide: 'Apparaît dans le rayon « Nouveautés ».',
  },
  {
    cle: 'isBestSeller',
    titre: 'Best-seller',
    type: 'booleen',
    largeur: 110,
    options: ['oui', 'non'],
    aide: 'Apparaît dans « Meilleures ventes ».',
  },
]

/** Valeurs admises pour une cellule, en tenant compte des autres colonnes. */
export function optionsPour(colonne: Colonne, ligne: Record<string, string>): string[] {
  if (colonne.cle === 'subcategory') {
    const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
    return rayon ? rayon.subcategories.map((s) => s.id) : []
  }
  if (colonne.cle === 'type') {
    const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
    const sous = rayon?.subcategories.find((s) => s.id === ligne.subcategory?.trim())
    return sous ? sous.types.map((t) => t.id) : []
  }
  return colonne.options ?? []
}

/** Ligne vide, dans l’ordre des colonnes. */
export const ligneVide = (): string[] => COLONNES.map(() => '')

/** Une ligne de cellules devient un objet, pour les contrôles croisés. */
export const enObjet = (cellules: string[]): Record<string, string> =>
  Object.fromEntries(COLONNES.map((c, i) => [c.cle, cellules[i] ?? '']))

/** Une ligne est-elle entièrement vide ? Elle ne compte alors ni comme valide ni comme fautive. */
export const estVide = (cellules: string[]) => cellules.every((c) => !c.trim())
