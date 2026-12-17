import { CATEGORIES, type Product, type ProductVariant, type StoryBlock } from '../domain/data/products'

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
export type ChampType = 'texte' | 'nombre' | 'liste' | 'booleen' | 'couleur' | 'long' | 'images' | 'blocs'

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

export interface OptionPour {
  id: string
  label: string
}

export const nombre = (valeur: string): number | null => {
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
    aide: 'Identifiant d’URL, en minuscules et tirets. Il devient l’adresse de la fiche : /produit/oud-satin. Laissé vide, il se déduit du nom.',
    controle: (v) => {
      if (!v.trim()) return 'Identifiant manquant'
      if (!IDENT.test(v.trim())) return 'Minuscules, chiffres et tirets seulement'
      // Un identifiant déjà au catalogue n'est plus une faute : c'est une
      // mise à jour. La grille le signale, et le mode d'import décide.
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
    cle: 'costEur',
    titre: 'Prix d’achat (€)',
    type: 'nombre',
    largeur: 130,
    aide: 'Ce que la référence vous coûte, en euros. Jamais affiché sur la boutique : il sert au prix conseillé et au portefeuille. Les centimes s’écrivent avec une virgule.',
    controle: (v) => {
      if (!v.trim()) return null
      const n = nombre(v)
      if (n === null) return 'Prix d’achat illisible'
      if (n < 0) return 'Le prix d’achat ne peut pas être négatif'
      if (n > 100000) return 'Prix d’achat invraisemblable en euros'
      return null
    },
  },
  {
    cle: 'margin',
    titre: 'Marge visée (%)',
    type: 'nombre',
    largeur: 130,
    aide: 'Part du prix de vente qui reste après le prix d’achat. Laissée vide, c’est le taux du rayon qui s’applique.',
    controle: (v) => {
      if (!v.trim()) return null
      const n = nombre(v)
      if (n === null) return 'Marge illisible'
      if (n < 0 || n >= 100) return 'La marge se situe entre 0 et 99'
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
  {
    cle: 'images',
    titre: 'Photos',
    type: 'images',
    largeur: 300,
    aide: 'Une ou plusieurs photos, séparées par un point-virgule. Chemin du site (/imgs/produits/oud-1.jpg), adresse complète (https://…) ou image déposée depuis le bouton « Déposer des images ». La première sert de vignette.',
    controle: (v) => {
      if (!v.trim()) return null
      const items = listeDe(v)
      if (items.length > 8) return 'Huit photos au plus'
      const fautive = items.find((url) => !imageValide(url))
      return fautive ? `Adresse d’image illisible : ${fautive}` : null
    },
  },
  {
    cle: 'story',
    titre: 'Récit illustré',
    type: 'blocs',
    largeur: 360,
    aide: 'Images dans la description, une par bloc. Un bloc = image | texte de remplacement | titre | texte, et deux barres verticales (||) entre les blocs. Le titre peut rester vide : /imgs/histoire/1.jpg|Flacon posé sur du marbre||Né d’un oud de Laos.',
    controle: (v) => {
      if (!v.trim()) return null
      const blocs = blocsDe(v)
      if (blocs.length > 6) return 'Six blocs au plus'
      for (const [i, bloc] of blocs.entries()) {
        if (!bloc.image.trim()) return `Bloc ${i + 1} : image manquante`
        if (!imageValide(bloc.image)) return `Bloc ${i + 1} : adresse d’image illisible`
        if (!bloc.text.trim()) return `Bloc ${i + 1} : texte manquant`
        // L'alternative textuelle n'est pas une formalité : sans elle, une
        // cliente qui navigue au lecteur d'écran n'a rien du tout.
        if (!bloc.alt.trim()) return `Bloc ${i + 1} : décrivez l’image pour les lecteurs d’écran`
      }
      return null
    },
  },
  {
    cle: 'variants',
    titre: 'Contenances',
    type: 'blocs',
    largeur: 280,
    aide: 'Une contenance par bloc : libellé | prix | stock, et deux barres verticales (||) entre les blocs. Exemple : 50 ml|45000|8||100 ml|72000|3. C’est la contenance qui est mise au panier, pas le produit seul.',
    controle: (v) => {
      if (!v.trim()) return null
      const items = v.split('||').map((b) => b.trim()).filter(Boolean)
      if (items.length > 8) return 'Huit contenances au plus'
      const vus = new Set<string>()
      for (const [i, brut] of items.entries()) {
        const [label, prix, stock] = brut.split('|').map((c) => c.trim())
        if (!label) return `Contenance ${i + 1} : libellé manquant`
        if (vus.has(label.toLowerCase())) return `Contenance « ${label} » en double`
        vus.add(label.toLowerCase())
        const n = nombre(prix ?? '')
        if (n === null || n <= 0) return `Contenance « ${label} » : prix manquant ou illisible`
        if (stock) {
          const s = nombre(stock)
          if (s === null || !Number.isInteger(s) || s < 0) return `Contenance « ${label} » : stock illisible`
        }
      }
      return null
    },
  },
  {
    cle: 'parentProductId',
    titre: 'Fiche produit parente',
    type: 'texte',
    largeur: 190,
    aide: 'Identifiant de la fiche produit à laquelle cette fiche de teinte est rattachée. Chaque teinte reste un produit distinct.',
    controle: (v, ligne) => {
      if (!v.trim()) return null
      if (!IDENT.test(v.trim())) return 'Identifiant parent invalide'
      return v.trim() === ligne.id?.trim() ? 'Un produit ne peut pas être son propre parent' : null
    },
  },
  {
    cle: 'shadeLabel',
    titre: 'Nom de la teinte',
    type: 'texte',
    largeur: 150,
    aide: 'Nom de la teinte de cette fiche, par exemple « Corail ». Obligatoire si une fiche parente est indiquée.',
    controle: (v, ligne) => {
      if (ligne.parentProductId?.trim() && !v.trim()) return 'Nom de teinte requis avec une fiche parente'
      return v.trim().length > 80 ? '80 caractères au maximum' : null
    },
  },
  {
    cle: 'shadeColor',
    titre: 'Couleur de la teinte',
    type: 'couleur',
    largeur: 130,
    aide: 'Couleur HEX de la teinte, par exemple #c77b6b. Obligatoire si une fiche parente est indiquée.',
    controle: (v, ligne) => {
      if (!v.trim() && ligne.parentProductId?.trim()) return 'Couleur HEX requise avec une fiche parente'
      if (v.trim() && !COULEUR.test(v.trim())) return 'Format attendu : #rrggbb'
      return null
    },
  },
  {
    cle: 'shades',
    titre: 'Ancien nuancier',
    type: 'texte',
    largeur: 220,
    aide: 'Ancien format : simple liste de couleurs HEX sans fiches produits dédiées. Pour créer des teintes vendables séparément, créez une ligne par fiche et renseignez Fiche produit parente, Nom de la teinte et Couleur de la teinte.',
    controle: (v) => {
      if (!v.trim()) return null
      const invalide = listeDe(v).find((teinte) => !COULEUR.test(teinte))
      return invalide ? `Teinte « ${invalide} » : code HEX attendu, par exemple #c77b6b` : null
    },
  },
  {
    cle: 'ingredients',
    titre: 'Composition',
    type: 'long',
    largeur: 320,
    aide: 'Liste INCI, affichée telle quelle sur la fiche.',
  },
  {
    cle: 'usage',
    titre: 'Mode d’emploi',
    type: 'long',
    largeur: 300,
    aide: 'Comment appliquer le produit.',
  },
  {
    cle: 'seoTitle',
    titre: 'Titre SEO',
    type: 'texte',
    largeur: 240,
    aide: 'Titre affiché dans les résultats de recherche. Vide, le nom du produit sert.',
    controle: (v, ligne) =>
      v.trim() === ligne.name?.trim() || v.trim().length <= 70
        ? null
        : 'Au-delà de 70 caractères, Google tronque',
  },
  {
    cle: 'seoDescription',
    titre: 'Description SEO',
    type: 'long',
    largeur: 300,
    aide: 'Résumé affiché sous le titre. Vide, la description du produit sert.',
    controle: (v, ligne) =>
      v.trim() === ligne.description?.trim() || v.trim().length <= 160
        ? null
        : 'Au-delà de 160 caractères, Google tronque',
  },
  {
    cle: 'active',
    titre: 'En ligne',
    type: 'booleen',
    largeur: 100,
    options: ['oui', 'non'],
    aide: 'Visible dans la boutique. « non » archive le produit sans le supprimer. Vide équivaut à oui.',
  },
]

/** Valeurs admises pour une cellule, en tenant compte des autres colonnes. */
export function optionsPour(colonne: Colonne, ligne: Record<string, string>): OptionPour[] {
  if (colonne.cle === 'category') {
    return CATEGORIES.map(({ id, label }) => ({ id, label }))
  }
  if (colonne.cle === 'subcategory') {
    const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
    return rayon ? rayon.subcategories.map(({ id, label }) => ({ id, label })) : []
  }
  if (colonne.cle === 'type') {
    const rayon = CATEGORIES.find((c) => c.id === ligne.category?.trim())
    const sous = rayon?.subcategories.find((s) => s.id === ligne.subcategory?.trim())
    return sous ? sous.types.map(({ id, label }) => ({ id, label })) : []
  }
  return (colonne.options ?? []).map((option) => ({ id: option, label: option }))
}

/** Ligne vide, dans l’ordre des colonnes. */
export const ligneVide = (): string[] => COLONNES.map(() => '')

/** Une ligne de cellules devient un objet, pour les contrôles croisés. */
export const enObjet = (cellules: string[]): Record<string, string> =>
  Object.fromEntries(COLONNES.map((c, i) => [c.cle, cellules[i] ?? '']))

/** Une ligne est-elle entièrement vide ? Elle ne compte alors ni comme valide ni comme fautive. */
export const estVide = (cellules: string[]) => cellules.every((c) => !c.trim())

/* --------------------------------------------------------------- lecture --

   Les structures imbriquées — photos, contenances, récit — doivent tenir dans
   une cellule de tableur. D'où ces deux séparateurs, choisis pour ne pas se
   rencontrer dans un texte de vente : le point-virgule sépare des éléments
   simples, la double barre verticale sépare des blocs à plusieurs champs.
*/

/** Découpe une liste séparée par des points-virgules. */
export const listeDe = (valeur: string): string[] =>
  valeur.split(';').map((item) => item.trim()).filter(Boolean)

/**
 * Une adresse d'image acceptable : un chemin du site, une adresse complète,
 * ou une image déposée depuis le back-office.
 *
 * Les trois cohabitent volontairement. Exiger une seule forme obligerait à
 * tout redéposer pour les visuels déjà en ligne.
 */
export function imageValide(url: string): boolean {
  const propre = url.trim()
  if (!propre) return false
  if (propre.startsWith('/')) return !propre.includes('..') && !propre.includes(' ')
  try {
    const analysee = new URL(propre)
    return analysee.protocol === 'https:' || analysee.protocol === 'http:'
  } catch {
    return false
  }
}

/** Découpe le récit illustré : image | alt | titre | texte, blocs séparés par ||. */
export function blocsDe(valeur: string): StoryBlock[] {
  return valeur
    .split('||')
    .map((bloc) => bloc.trim())
    .filter(Boolean)
    .map((bloc) => {
      const [image = '', alt = '', title = '', ...reste] = bloc.split('|')
      return {
        image: image.trim(),
        alt: alt.trim(),
        title: title.trim(),
        // Le texte récupère tout ce qui suit : une barre verticale dans la
        // phrase ne doit pas en couper la fin.
        text: reste.join('|').trim(),
      }
    })
}

/** Découpe les contenances : libellé | prix | stock, blocs séparés par ||. */
export function contenancesDe(valeur: string): ProductVariant[] {
  return valeur
    .split('||')
    .map((bloc) => bloc.trim())
    .filter(Boolean)
    .map((bloc, index) => {
      const [label = '', prix = '', stock = ''] = bloc.split('|').map((c) => c.trim())
      const n = nombre(prix)
      const s = stock ? nombre(stock) : null
      return {
        // L'identifiant suit le rang : stable d'un import à l'autre tant que
        // l'ordre ne change pas, et lisible dans les commandes.
        id: `v${index + 1}`,
        label,
        price: n ?? 0,
        ...(s !== null ? { stock: s } : {}),
      }
    })
}

/* ---------------------------------------------------------------- écriture */

/** Une ligne de grille devient le produit envoyé au serveur. */
export function enProduit(
  values: Record<string, string>,
): Product & { active: boolean; costEur?: number; margin?: number } {
  const n = (cle: string) => nombre(values[cle] ?? '') ?? 0
  const oui = (cle: string) => (values[cle] ?? '').trim().toLowerCase() === 'oui'
  const texte = (cle: string) => (values[cle] ?? '').trim()
  const name = texte('name')
  const description = texte('description')

  return {
    id: texte('id'),
    name,
    brand: texte('brand'),
    category: texte('category') as Product['category'],
    subcategory: texte('subcategory'),
    type: texte('type'),
    price: n('price'),
    ...(texte('oldPrice') ? { oldPrice: n('oldPrice') } : {}),
    // Les euros partent en centimes : une somme d'argent ne se transporte
    // pas en flottant, 18,50 € s'arrondissant mal d'une machine à l'autre.
    ...(texte('costEur') ? { costEur: Math.round(n('costEur') * 100) } : {}),
    ...(texte('margin') ? { margin: n('margin') } : {}),
    ...(texte('volume') ? { volume: texte('volume') } : {}),
    ...(texte('stock') ? { stock: n('stock') } : {}),
    rating: texte('rating') ? n('rating') : 0,
    reviews: texte('reviews') ? n('reviews') : 0,
    description,
    ...(texte('highlights') ? { highlights: listeDe(values.highlights) } : {}),
    ...(texte('images') ? { images: listeDe(values.images) } : {}),
    ...(texte('story') ? { story: blocsDe(values.story) } : {}),
    ...(texte('variants') ? { variants: contenancesDe(values.variants) } : {}),
    ...(texte('parentProductId') ? { parentProductId: texte('parentProductId') } : {}),
    ...(texte('shadeLabel') ? { shadeLabel: texte('shadeLabel') } : {}),
    ...(texte('shadeColor') ? { shadeColor: texte('shadeColor') } : {}),
    ...(texte('shades') ? { shades: listeDe(values.shades) } : {}),
    ...(texte('ingredients') ? { ingredients: texte('ingredients') } : {}),
    ...(texte('usage') ? { usage: texte('usage') } : {}),
    seoTitle: texte('seoTitle') || name,
    seoDescription: texte('seoDescription') || description,
    tint: [texte('tint1'), texte('tint2')],
    engravable: oui('engravable'),
    noPromo: oui('noPromo'),
    isNew: oui('isNew'),
    isBestSeller: oui('isBestSeller'),
    // Vide vaut « en ligne » : un produit importé sans rien dire est à vendre.
    active: texte('active') ? oui('active') : true,
  }
}

/**
 * Le chemin inverse : un produit du catalogue redevient une ligne de grille.
 *
 * C'est ce qui rend la modification en masse possible — on exporte, on corrige
 * dans un tableur, on réimporte. Sans ce retour, l'import ne servirait qu'une
 * fois.
 */
export function enCellules(
  produit: Product & { active?: boolean },
  cout?: { costEur: number | null; margin: number | null },
): string[] {
  const ouiNon = (valeur: boolean | undefined) => (valeur ? 'oui' : 'non')
  const valeurs: Record<string, string> = {
    id: produit.id,
    name: produit.name,
    brand: produit.brand,
    category: produit.category,
    subcategory: produit.subcategory ?? '',
    type: produit.type ?? '',
    price: produit.price > 0 ? String(produit.price) : '',
    oldPrice: produit.oldPrice ? String(produit.oldPrice) : '',
    costEur: cout?.costEur ? String(cout.costEur / 100).replace('.', ',') : '',
    margin: cout?.margin ? String(cout.margin) : '',
    volume: produit.volume ?? '',
    stock: produit.stock === undefined ? '' : String(produit.stock),
    rating: produit.rating ? String(produit.rating) : '',
    reviews: produit.reviews ? String(produit.reviews) : '',
    description: produit.description ?? '',
    highlights: (produit.highlights ?? []).join(' ; '),
    tint1: produit.tint?.[0] ?? '',
    tint2: produit.tint?.[1] ?? '',
    engravable: ouiNon(produit.engravable),
    noPromo: ouiNon(produit.noPromo),
    isNew: ouiNon(produit.isNew),
    isBestSeller: ouiNon(produit.isBestSeller),
    images: (produit.images ?? []).join(' ; '),
    story: (produit.story ?? [])
      .map((bloc) => [bloc.image, bloc.alt, bloc.title ?? '', bloc.text].join('|'))
      .join('||'),
    variants: (produit.variants ?? [])
      .map((v) => [v.label, String(v.price), v.stock === undefined ? '' : String(v.stock)].join('|'))
      .join('||'),
    parentProductId: produit.parentProductId ?? '',
    shadeLabel: produit.shadeLabel ?? '',
    shadeColor: produit.shadeColor ?? '',
    shades: (produit.shades ?? []).join(' ; '),
    ingredients: produit.ingredients ?? '',
    usage: produit.usage ?? '',
    seoTitle: produit.seoTitle?.trim() || produit.name,
    seoDescription: produit.seoDescription?.trim() || produit.description,
    active: ouiNon(produit.active !== false),
  }
  return COLONNES.map((colonne) => valeurs[colonne.cle] ?? '')
}
