export type Category = string

export interface Product {
  id: string
  name: string
  brand: string
  category: Category
  /** id de la sous-catégorie (voir CATEGORIES), ex. 'teint' */
  subcategory: string
  /** id du type de produit, ex. 'fond-de-teint' */
  type: string
  price: number
  oldPrice?: number
  rating: number
  reviews: number
  description: string
  seoTitle?: string
  seoDescription?: string
  /** Identifiant de la fiche parent pour une teinte vendue comme produit distinct. */
  parentProductId?: string
  /** Libellé de la teinte portée par cette fiche produit. */
  shadeLabel?: string
  /** Couleur HEX utilisée pour le nuancier des fiches sœurs. */
  shadeColor?: string
  /** Ancien nuancier embarqué, conservé pour la compatibilité des produits existants. */
  shades?: string[]
  /** Contenance affichée sous le nom, ex. '50 ml'. */
  volume?: string
  /** Photos du produit. La galerie n’affiche des vignettes qu’à partir de deux. */
  images?: string[]
  /** Points forts, en trois mots chacun : ils sont lus en diagonale. */
  highlights?: string[]
  /** Composition (liste INCI). Affichée telle quelle. */
  ingredients?: string
  /** Mode d’emploi. */
  usage?: string
  /**
   * Récit illustré, sous la fiche : une image et un texte par bloc, en
   * alternance gauche/droite. Rien ne s’affiche si le tableau est absent.
   */
  story?: StoryBlock[]
  /**
   * Contenances proposées. Chacune a son prix : c’est la variante qui est
   * mise au panier, pas le produit seul. Absent = une seule contenance.
   */
  variants?: ProductVariant[]
  /**
   * Unités disponibles. `undefined` signifie « non renseigné », pas « zéro » :
   * sans service de stock, la boutique ne peut pas l’affirmer.
   */
  stock?: number
  /** Éligible à la gravure offerte. */
  engravable?: boolean
  /**
   * Exclu des opérations promotionnelles. Le panier l’indique sur la ligne :
   * mieux vaut le lire avant de saisir un code que de le découvrir au total.
   */
  noPromo?: boolean
  isNew?: boolean
  isBestSeller?: boolean
  /** Couleurs du visuel placeholder (à remplacer par de vraies photos) */
  tint: [string, string]
}

/** Une contenance : son libellé, son prix, son stock. */
export interface ProductVariant {
  id: string
  /** Libellé affiché, par exemple « 50 ml ». */
  label: string
  price: number
  oldPrice?: number
  stock?: number
}

/** Un pan du récit produit : une image, un texte, un titre facultatif. */
export interface StoryBlock {
  image: string
  /** Description de l’image pour les lecteurs d’écran. Vide si purement décorative. */
  alt: string
  title?: string
  text: string
}

export interface ProductType {
  id: string
  label: string
}

export interface Subcategory {
  id: string
  label: string
  types: ProductType[]
}

export interface CategoryDef {
  id: Category
  label: string
  tagline: string
  subcategories: Subcategory[]
}

/** Transforme un libellé en identifiant d'URL : "Fond de teint" → "fond-de-teint" */
export const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'et')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const sub = (label: string, types: string[]): Subcategory => ({
  id: slugify(label),
  label,
  types: types.map((t) => ({ id: slugify(t), label: t })),
})

export const CATEGORIES: CategoryDef[] = [
  {
    id: 'maquillage',
    label: 'Maquillage',
    tagline: 'Teint, yeux, lèvres',
    subcategories: [
      sub('Teint', ['Fond de teint', 'BB / CC crème', 'Anticernes', 'Poudre', 'Blush', 'Bronzer', 'Enlumineur', 'Base', 'Spray fixateur']),
      sub('Yeux', ['Mascara', 'Eyeliner', 'Crayon yeux', 'Fard à paupières', 'Palette yeux', 'Faux cils']),
      sub('Sourcils', ['Crayon sourcils', 'Gel sourcils', 'Pomade', 'Palette sourcils']),
      sub('Lèvres', ['Rouge à lèvres', 'Gloss', 'Crayon lèvres', 'Baume teinté', 'Huile à lèvres']),
      sub('Ongles', ['Vernis', 'Base & top coat', 'Soin ongles', 'Dissolvant', 'Faux ongles']),
      sub('Pinceaux & accessoires', ['Pinceaux teint', 'Pinceaux yeux', 'Éponges', 'Recourbe-cils', 'Trousses']),
    ],
  },
  {
    id: 'soin',
    label: 'Soin visage',
    tagline: 'Sérums, crèmes, nettoyants',
    subcategories: [
      sub('Nettoyants & démaquillants', ['Gel nettoyant', 'Huile démaquillante', 'Eau micellaire', 'Mousse nettoyante', 'Lingettes']),
      sub('Lotions & toniques', ['Tonique', 'Essence', 'Brume visage']),
      sub('Sérums & soins ciblés', ['Sérum', 'Anti-taches', 'Anti-âge', 'Anti-imperfections']),
      sub('Hydratants', ['Crème de jour', 'Crème de nuit', 'Gel hydratant']),
      sub('Yeux & lèvres', ['Contour des yeux', 'Patchs yeux', 'Baume lèvres', 'Gommage lèvres']),
      sub('Masques & exfoliants', ['Masque tissu', 'Masque argile', 'Gommage visage', 'Peeling']),
      sub('Protection solaire', ['SPF visage', 'Autobronzant visage']),
      sub('Coffrets & minis', ['Coffret soins', "Calendrier de l'Avent", 'Kit découverte']),
      sub('Outils & accessoires', ['Appareil soin visage', 'Accessoire beauté']),
    ],
  },
  {
    id: 'parfum',
    label: 'Parfum',
    tagline: 'Eaux de parfum & brumes',
    subcategories: [
      sub('Parfum femme', ['Eau de parfum femme', 'Eau de toilette femme', 'Extrait de parfum', 'Parfum solide']),
      sub('Parfum homme', ['Eau de parfum homme', 'Eau de toilette homme', 'Eau de Cologne']),
      sub('Parfum mixte', ['Eau de parfum mixte', 'Eau de toilette mixte']),
      sub('Brumes', ['Brume corps', 'Parfum cheveux']),
      sub('Coffrets & minis', ['Coffret femme', 'Coffret homme', 'Miniatures']),
      sub('Maison', ['Bougies', 'Diffuseurs', "Parfum d'intérieur", 'Encens & bakhoor']),
    ],
  },
  {
    id: 'corps',
    label: 'Corps & bain',
    tagline: 'Laits, gommages, huiles',
    subcategories: [
      sub('Bain & douche', ['Gel douche', 'Savon', 'Huile de douche', 'Bombes de bain']),
      sub('Soin du corps', ['Lait corps', 'Beurre corps', 'Huile corps', 'Crème mains', 'Soin pieds']),
      sub('Gommages', ['Gommage sucre', 'Gommage sel', 'Gant exfoliant']),
      sub('Soins ciblés', ['Raffermissant', 'Anti-vergetures', 'Unifiant', 'Soin anti-poils incarnés']),
      sub('Hygiène', ['Déodorant', 'Rasage', 'Épilation']),
      sub('Solaire corps', ['Protection solaire corps', 'Après-soleil', 'Autobronzant']),
      sub('Coffrets & minis', ['Coffret corps', 'Kit découverte']),
      sub('Outils & accessoires', ['Outil massage corps']),
      sub('Intimité', ['Soin intime', 'Accessoire intime']),
    ],
  },
  {
    id: 'cheveux',
    label: 'Cheveux',
    tagline: 'Soins, huiles, coiffage',
    subcategories: [
      sub('Lavage', ['Shampoing', 'Co-wash', 'Shampoing solide', 'Gommage cuir chevelu']),
      sub('Soins', ['Après-shampoing', 'Masque cheveux', 'Leave-in', 'Huile cheveux', 'Sérum cheveux']),
      sub('Coiffage', ['Crème coiffante', 'Gel boucles', 'Edge control', 'Mousse coiffante', 'Spray fixant']),
      sub('Outils', ['Brosse & peigne', 'Lisseur', 'Boucleur', 'Sèche-cheveux']),
      sub('Accessoires', ['Bonnet satin', 'Chouchous', 'Perruques', 'Extensions']),
    ],
  },
  {
    id: 'homme',
    label: 'Homme',
    tagline: 'Barbe, soin, parfum',
    subcategories: [
      sub('Barbe & rasage', ['Huile à barbe', 'Mousse à raser', 'Après-rasage', 'Tondeuse']),
      sub('Soin visage homme', ['Nettoyant homme', 'Hydratant homme', 'Contour des yeux homme']),
      sub('Corps homme', ['Gel douche homme', 'Déodorant homme']),
    ],
  },
]

/** Retrouve une catégorie, une sous-catégorie ou un type à partir de leurs ids */
export const getCategory = (id: string) => CATEGORIES.find((c) => c.id === id)
/**
 * Sous-catégories qui constituent le rayon cadeaux.
 *
 * Le menu annonçait « Idées cadeaux » et menait à `?cat=coffrets` : une
 * catégorie qui n’existe pas, donc un rayon vide. Plutôt qu’inventer une
 * septième catégorie à un ou deux produits, on nomme ici ce qui s’offre —
 * coffrets, miniatures, bougies et diffuseurs — et le catalogue s’en sert
 * comme d’une étiquette, au même titre que les nouveautés ou les promotions.
 */
export const GIFT_SUBCATEGORIES = ['coffrets-et-minis', 'maison'] as const

/** Le produit fait-il partie du rayon cadeaux ? */
export const isGift = (p: Product): boolean =>
  (GIFT_SUBCATEGORIES as readonly string[]).includes(p.subcategory)

export const getSubcategory = (catId: string, subId: string) =>
  getCategory(catId)?.subcategories.find((s) => s.id === subId)

/** Les fiches vendables du groupe, parent compris, chacune restant un SKU. */
export function getShadeProducts(product: Product): Product[] {
  const parentId = product.parentProductId || product.id
  const children = PRODUCTS.filter(
    (candidate) =>
      candidate.parentProductId === parentId &&
      Boolean(candidate.shadeLabel?.trim()) &&
      Boolean(candidate.shadeColor),
  )
  if (children.length === 0) return []
  const parent = PRODUCTS.find((candidate) => candidate.id === parentId)
  return parent ? [parent, ...children] : children
}

/** Teinte initiale cohérente entre la page produit et les cartes catalogue. */
export function getDefaultShadeProduct(product: Product): Product {
  const shades = getShadeProducts(product)
  return shades.reduce(
    (cheapest, candidate) => candidate.price < cheapest.price ? candidate : cheapest,
    shades[0] ?? product,
  )
}

/** Une entrée par groupe de teintes; les enfants restent accessibles depuis la fiche parente. */
export function getCatalogProducts(): Product[] {
  const productIds = new Set(PRODUCTS.map((product) => product.id))
  return PRODUCTS.filter(
    (product) => !product.parentProductId || !productIds.has(product.parentProductId),
  )
}

/** Répartit les marques sans changer l'ordre des produits de chacune. */
export function interleaveProductsByBrand(products: Product[]): Product[] {
  const brands = new Map<string, Product[]>()
  for (const product of products) {
    const key = product.brand.trim().toLowerCase() || product.id
    const items = brands.get(key) ?? []
    items.push(product)
    brands.set(key, items)
  }

  const mixed: Product[] = []
  const groups = [...brands.values()]
  for (let index = 0; groups.some((group) => index < group.length); index += 1) {
    for (const group of groups) {
      if (index < group.length) mixed.push(group[index])
    }
  }
  return mixed
}

// Catalogue de démonstration : au moins un produit par sous-catégorie.
// Remplace par tes vrais produits ou par une API.
// ⚠️ DONNÉES DE DÉMONSTRATION : les contenances, les prix par contenance et
// les stocks ci-dessous tiennent la place en attendant le catalogue réel.
export const LEGACY_DEMO_PRODUCTS: Product[] = [
  // ─── MAQUILLAGE ───
  { id: 'fond-teint-eclat', name: 'Fond de teint Éclat Velours', brand: 'ATELIER MAISON', category: 'maquillage', subcategory: 'teint', type: 'fond-de-teint', price: 14500, rating: 4.7, reviews: 182, description: 'Couvrance modulable, fini satiné, tenue 24 h. Formulé pour toutes les carnations, des plus claires aux plus profondes.', shades: ['#f1d3c2', '#d9a987', '#b07a55', '#8a5a3c', '#5e3b26', '#3d2516'], isBestSeller: true, tint: ['#f3d9cf', '#c98f78'],
    // Galerie : la fiche affiche des vignettes dès la deuxième image.
    // Mêmes visuels de démonstration que le récit ci-dessous — à remplacer.
    images: [
      '/imgs/flyers/card1.png',
      '/imgs/flyers/card4.png',
      '/imgs/flyers/card6.png',
      '/imgs/flyers/card8.png',
    ],
    // EXEMPLE DE DÉMONSTRATION — À REMPLACER AVANT MISE EN LIGNE.
    // Ces trois fichiers sont des flyers où figurent des produits d’AUTRES
    // marques (The Ordinary, Rituals, Burberry). Les laisser ici ferait passer
    // leurs photos pour ce fond de teint : c’est trompeur pour l’acheteuse, et
    // ce sont des visuels qui ne t’appartiennent pas.
    story: [
      {
        image: '/imgs/flyers/card1.png',
        alt: 'Texture du fond de teint déposée sur une palette',
        title: 'Une texture qui se fond',
        text: 'Le fluide se dépose sans charger et se lisse au doigt comme au pinceau. La couvrance se construit couche après couche, sans jamais marquer les ridules ni les pores.',
      },
      {
        image: '/imgs/flyers/card4.png',
        alt: 'Nuancier des six teintes disponibles',
        title: 'Six teintes, toutes les carnations',
        text: 'Du plus clair au plus profond, chaque teinte a été réglée sur des carnations réelles, sous lumière du jour et sous lumière artificielle.',
      },
      {
        image: '/imgs/flyers/card6.png',
        alt: 'Flacon posé sur une coiffeuse',
        title: 'Tenue 24 heures',
        text: 'Testé sur une journée complète, chaleur et humidité comprises. Le fini satiné reste le même du matin au soir.',
      },
    ] },
  { id: 'anticernes-lumiere', name: 'Anticernes Lumière Infinie', brand: 'Nué', category: 'maquillage', subcategory: 'teint', type: 'anticernes', price: 8500, rating: 4.6, reviews: 104, description: 'Corrige et illumine le contour de l’œil sans marquer les ridules. 10 teintes.', shades: ['#f0d0bb', '#d4a07c', '#a8714d', '#7a4c31', '#4f2f1c'], tint: ['#f5dcc8', '#b98260'] },
  { id: 'mascara-volume', name: 'Mascara Volume Absolu', brand: 'Nué', category: 'maquillage', subcategory: 'yeux', type: 'mascara', price: 9000, rating: 4.5, reviews: 96, description: 'Cils démultipliés, sans paquets. Résiste à l’humidité et à la chaleur.', isNew: true, tint: ['#e5e0e0', '#3b3b3b'] },
  { id: 'palette-terre', name: 'Palette Terre Dorée', brand: 'Nué', category: 'maquillage', subcategory: 'yeux', type: 'palette-yeux', price: 18000, oldPrice: 22000, rating: 4.6, reviews: 74, description: '12 fards mats et irisés aux tons chauds, pensés pour sublimer les peaux mates et foncées.', tint: ['#f0d9b5', '#a86b3c'] },
  { id: 'gel-sourcils-fixant', name: 'Gel Sourcils Fixant Teinté', brand: 'Nué', category: 'maquillage', subcategory: 'sourcils', type: 'gel-sourcils', price: 6500, rating: 4.4, reviews: 58, description: 'Discipline et densifie les sourcils toute la journée. Effet naturel.', shades: ['#6b4a35', '#3e2a1e', '#1f1611'], tint: ['#e9ddd3', '#5a3e2c'] },
  { id: 'rouge-levres-satin', name: 'Rouge à lèvres Satin Rose', brand: 'ATELIER MAISON', category: 'maquillage', subcategory: 'levres', type: 'rouge-a-levres', price: 7500, rating: 4.8, reviews: 241, description: 'Couleur intense en un seul passage, texture confortable enrichie en beurre de karité.', shades: ['#b5626b', '#8e2c3a', '#c46a5a', '#6b2a2a'], isBestSeller: true, tint: ['#f2c4c8', '#b5626b'] },
  { id: 'gloss-miel', name: 'Gloss Repulpant Miel', brand: 'ATELIER MAISON', category: 'maquillage', subcategory: 'levres', type: 'gloss', price: 6000, rating: 4.5, reviews: 77, description: 'Brillance miroir, effet lèvres pulpeuses, non collant.', shades: ['#e8a98f', '#c77b6b', '#9b4f45'], isNew: true, tint: ['#f8dccb', '#d28c6c'] },
  { id: 'vernis-gel-cerise', name: 'Vernis Effet Gel Cerise', brand: 'ATELIER MAISON', category: 'maquillage', subcategory: 'ongles', type: 'vernis', price: 4500, rating: 4.3, reviews: 66, description: 'Brillance et tenue d’un vernis gel, sans lampe UV. Jusqu’à 7 jours.', shades: ['#9e1b2f', '#c94a5a', '#e8b4b8', '#2b1a1f'], tint: ['#f3c7cd', '#9e1b2f'] },
  { id: 'kit-pinceaux-teint', name: 'Kit Pinceaux Teint Parfait', brand: 'ATELIER MAISON', category: 'maquillage', subcategory: 'pinceaux-et-accessoires', type: 'pinceaux-teint', price: 15000, oldPrice: 18000, rating: 4.7, reviews: 49, description: '4 pinceaux en fibres synthétiques douces pour fond de teint, poudre, blush et anticernes.', tint: ['#efe4dc', '#2e2a28'] },

  // ─── SOIN VISAGE ───
  { id: 'nettoyant-doux', name: 'Gel Nettoyant Doux', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'nettoyants-et-demaquillants', type: 'gel-nettoyant', price: 8000, rating: 4.4, reviews: 87, description: 'Nettoie sans dessécher, respecte le pH de la peau.', isNew: true, tint: ['#e6f0f3', '#86aebb'] },
  { id: 'tonique-hibiscus', name: 'Lotion Tonique Hibiscus', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'lotions-et-toniques', type: 'tonique', price: 7500, rating: 4.5, reviews: 61, description: 'Resserre les pores et prépare la peau aux soins. Sans alcool.', tint: ['#f6d6dc', '#b2405a'] },
  { id: 'serum-eclat', name: 'Sérum Éclat Vitamine C', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'serums-et-soins-cibles', type: 'serum', price: 16500, rating: 4.7, reviews: 158, description: 'Unifie le teint et estompe les taches en 4 semaines. Texture légère, non grasse.', isBestSeller: true, tint: ['#fbe7c6', '#e3a14a'] },
  { id: 'creme-hydratante', name: 'Crème Hydratante Karité & Aloe', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'hydratants', type: 'creme-de-jour', price: 11000, rating: 4.6, reviews: 133, description: 'Hydratation 48 h, adaptée aux climats chauds et humides. Peaux normales à sèches.', tint: ['#eef1e6', '#9bb08a'] },
  { id: 'contour-yeux-cafe', name: 'Contour des Yeux Caféine', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'yeux-et-levres', type: 'contour-des-yeux', price: 9500, rating: 4.5, reviews: 72, description: 'Défroisse le regard et atténue les poches dès le matin.', tint: ['#efe3d6', '#7b5641'] },
  { id: 'masque-argile-rose', name: 'Masque Purifiant Argile Rose', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'masques-et-exfoliants', type: 'masque-argile', price: 8500, oldPrice: 10000, rating: 4.4, reviews: 55, description: 'Absorbe l’excès de sébum et affine le grain de peau en 10 minutes.', tint: ['#f5dcdc', '#c78484'] },
  { id: 'spf50-invisible', name: 'Fluide Solaire SPF 50 Invisible', brand: 'PEAU NEUVE', category: 'soin', subcategory: 'protection-solaire', type: 'spf-visage', price: 12500, rating: 4.8, reviews: 90, description: 'Haute protection sans trace blanche, même sur peau foncée. Fini mat.', isNew: true, isBestSeller: true, tint: ['#fdf3d8', '#e0b34a'] },

  // ─── PARFUM ───
  { id: 'edp-rose-nuit', name: 'Eau de Parfum Rose de Nuit', brand: 'JOUR DORÉ', category: 'parfum', subcategory: 'parfum-femme', type: 'eau-de-parfum-femme', price: 32000, rating: 4.9, reviews: 64, description: 'Rose de Damas, oud et vanille. Un sillage profond et enveloppant.', isBestSeller: true, engravable: true, stock: 12, variants: [{ id: '30ml', label: '30 ml', price: 22000 }, { id: '50ml', label: '50 ml', price: 32000 }, { id: '100ml', label: '100 ml', price: 46000 }], tint: ['#e8b4b8', '#5c1e2c'] },
  { id: 'ambre-du-soir', name: 'Eau de Parfum Ambre du Soir', brand: 'MAISON', category: 'parfum', subcategory: 'parfum-femme', type: 'eau-de-parfum-femme', price: 20500, oldPrice: 23000, rating: 4.7, reviews: 85, description: 'La chaleur d’un ambre lumineux et de bois précieux.', engravable: true, stock: 8, tint: ['#f0d7a8', '#a96e34'] },
  { id: 'edp-cuir-vetiver', name: 'Eau de Parfum Cuir & Vétiver', brand: 'MAISON', category: 'parfum', subcategory: 'parfum-homme', type: 'eau-de-parfum-homme', price: 27000, rating: 4.7, reviews: 58, description: 'Un cuir fumé adouci par le vétiver et la bergamote. Élégant et affirmé.', engravable: true, stock: 0, tint: ['#d9cdbd', '#3a2a1f'] },
  { id: 'oud-satin', name: 'Eau de Parfum Oud Satin', brand: 'MAISON', category: 'parfum', subcategory: 'parfum-mixte', type: 'eau-de-parfum-mixte', price: 25500, oldPrice: 28000, rating: 4.8, reviews: 113, description: 'Un accord boisé et ambré, enveloppé d’une douceur sensuelle.', isBestSeller: true, engravable: true, stock: 3, variants: [{ id: '50ml', label: '50 ml', price: 25500, oldPrice: 28000 }, { id: '100ml', label: '100 ml', price: 39000, oldPrice: 43000 }], tint: ['#d7c8a9', '#1d2938'] },
  { id: 'brume-fleur', name: 'Brume Fleur d’Oranger', brand: 'JOUR DORÉ', category: 'parfum', subcategory: 'brumes', type: 'brume-corps', price: 12000, rating: 4.5, reviews: 51, description: 'Une brume fraîche pour le corps et les cheveux, à vaporiser toute la journée.', isNew: true, tint: ['#fdf0dc', '#e8a85d'] },
  { id: 'coffret-rose', name: 'Coffret Rose & Velours', brand: 'MAISON', category: 'parfum', subcategory: 'coffrets-et-minis', type: 'coffret-femme', price: 37500, oldPrice: 42000, rating: 4.9, reviews: 47, description: 'Une eau de parfum et son format nomade réunis dans un écrin.', isNew: true, noPromo: true, tint: ['#e4babb', '#7f1e2c'] },
  { id: 'coffret-decouverte', name: 'Coffret Découverte', brand: 'MAISON', category: 'parfum', subcategory: 'coffrets-et-minis', type: 'miniatures', price: 26500, oldPrice: 30000, rating: 4.6, reviews: 62, description: 'Une sélection de signatures parfumées à offrir ou à collectionner.', isNew: true, noPromo: true, tint: ['#e3d8c6', '#344257'] },
  { id: 'bougie-figue', name: 'Bougie Parfumée Figue Noire', brand: 'MAISON', category: 'parfum', subcategory: 'maison', type: 'bougies', price: 11000, rating: 4.6, reviews: 39, description: 'Cire végétale, 45 heures de combustion. Notes de figue, cèdre et lait de coco.', tint: ['#e7e0d8', '#4b3b4a'] },
  { id: 'bakhoor-ambre', name: 'Bakhoor Ambre Royal', brand: 'MAISON', category: 'parfum', subcategory: 'maison', type: 'encens-et-bakhoor', price: 6500, rating: 4.8, reviews: 94, description: 'Copeaux de bois parfumés à brûler pour la maison et les vêtements.', isBestSeller: true, tint: ['#f1dcc0', '#7a4a22'] },

  // ─── CORPS & BAIN ───
  { id: 'gel-douche-karite', name: 'Gel Douche Crème Karité', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'bain-et-douche', type: 'gel-douche', price: 5500, rating: 4.5, reviews: 101, description: 'Lave en douceur et laisse la peau nourrie. Parfum vanille-karité.', stock: 24, tint: ['#f6ecdc', '#c49a6c'] },
  { id: 'lait-corps', name: 'Lait Corps Beurre de Cacao', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'soin-du-corps', type: 'lait-corps', price: 8500, rating: 4.5, reviews: 118, description: 'Peau douce et parfumée toute la journée.', tint: ['#efe1d6', '#8a5a3c'] },
  { id: 'gommage-sucre-coco', name: 'Gommage Sucre & Coco', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'gommages', type: 'gommage-sucre', price: 7500, oldPrice: 9000, rating: 4.6, reviews: 70, description: 'Exfolie et nourrit en un geste. Peau satinée dès la première utilisation.', tint: ['#fbf3e6', '#d9b07a'] },
  { id: 'huile-anti-vergetures', name: 'Huile Anti-Vergetures Baobab', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'soins-cibles', type: 'anti-vergetures', price: 10500, rating: 4.4, reviews: 46, description: 'Améliore l’élasticité de la peau. Huiles de baobab, rose musquée et vitamine E.', tint: ['#f4e6d4', '#a8774c'] },
  { id: 'deo-pierre-alun', name: 'Déodorant Pierre d’Alun', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'hygiene', type: 'deodorant', price: 4000, rating: 4.3, reviews: 82, description: 'Efficace 24 h, sans sels d’aluminium ajoutés ni parfum.', tint: ['#eef0f2', '#9aa4ad'] },
  { id: 'apres-soleil-aloe', name: 'Gel Après-Soleil Aloe Vera', brand: 'RITUEL DOUX', category: 'corps', subcategory: 'solaire-corps', type: 'apres-soleil', price: 7000, rating: 4.5, reviews: 40, description: 'Apaise et rafraîchit instantanément la peau après l’exposition.', isNew: true, tint: ['#e7f3e4', '#6fa36a'] },

  // ─── CHEVEUX ───
  { id: 'shampoing-boucles', name: 'Shampoing Hydratant Boucles', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'lavage', type: 'shampoing', price: 7500, rating: 4.6, reviews: 124, description: 'Sans sulfates. Nettoie en douceur les cheveux bouclés, frisés et crépus.', tint: ['#f3ebe0', '#8b6a48'] },
  { id: 'huile-cheveux', name: 'Huile Sublimatrice Coco & Ricin', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'soins', type: 'huile-cheveux', price: 9500, rating: 4.8, reviews: 210, description: 'Nourrit et fortifie les cheveux crépus, frisés et bouclés. Brillance sans effet gras.', isBestSeller: true, tint: ['#f6ead7', '#a77b4a'] },
  { id: 'masque-cheveux', name: 'Masque Réparateur Avocat', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'soins', type: 'masque-cheveux', price: 11500, oldPrice: 13500, rating: 4.6, reviews: 92, description: 'Répare les longueurs abîmées en 10 minutes.', tint: ['#e9f0d8', '#6f8a3c'] },
  { id: 'edge-control-tenue', name: 'Edge Control Tenue Extrême', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'coiffage', type: 'edge-control', price: 5000, rating: 4.7, reviews: 156, description: 'Fixe les contours toute la journée, sans résidus blancs ni effet cartonné.', isNew: true, isBestSeller: true, tint: ['#efe8f2', '#5d4670'] },
  { id: 'brosse-demelante', name: 'Brosse Démêlante Flexible', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'outils', type: 'brosse-et-peigne', price: 6000, rating: 4.5, reviews: 88, description: 'Démêle sans casser, même sur cheveux mouillés et texturés.', tint: ['#f2e6ea', '#2f2a2c'] },
  { id: 'bonnet-satin', name: 'Bonnet de Nuit en Satin', brand: 'MÈCHE LIBRE', category: 'cheveux', subcategory: 'accessoires', type: 'bonnet-satin', price: 4500, rating: 4.8, reviews: 175, description: 'Protège les cheveux la nuit et préserve l’hydratation. Double épaisseur réversible.', isBestSeller: true, tint: ['#f6dde2', '#b5626b'] },

  // ─── HOMME ───
  { id: 'huile-barbe-cedre', name: 'Huile à Barbe Cèdre & Argan', brand: 'ATELIER HOMME', category: 'homme', subcategory: 'barbe-et-rasage', type: 'huile-a-barbe', price: 8000, rating: 4.6, reviews: 67, description: 'Adoucit la barbe et apaise les démangeaisons. Parfum boisé discret.', isNew: true, tint: ['#e8dfd3', '#5b4632'] },
  { id: 'hydratant-homme-mat', name: 'Hydratant Matifiant Homme', brand: 'ATELIER HOMME', category: 'homme', subcategory: 'soin-visage-homme', type: 'hydratant-homme', price: 9500, rating: 4.4, reviews: 43, description: 'Hydrate sans briller. Absorption immédiate, adapté aux climats chauds.', tint: ['#e3e8ec', '#3c4a57'] },
  { id: 'deo-homme-48h', name: 'Déodorant Homme 48 h', brand: 'ATELIER HOMME', category: 'homme', subcategory: 'corps-homme', type: 'deodorant-homme', price: 4500, rating: 4.3, reviews: 59, description: 'Protection longue durée, sans traces sur les vêtements.', tint: ['#e6e9ee', '#2b3440'] },
]

export let PRODUCTS: Product[] = []

/**
 * Numéro de version du catalogue, incrémenté à chaque remplacement.
 *
 * `PRODUCTS` est une liaison mutable, pas un état React : la remplacer ne
 * réveille aucun calcul mémoïsé. Sans ce compteur, un panier restauré au
 * chargement se résolvait contre un catalogue encore vide et se vidait à
 * l’écran — les lignes étaient bien en mémoire, mais plus aucune ne
 * retrouvait son produit.
 */
let version = 0
const abonnes = new Set<() => void>()

// Certaines fiches contiennent plusieurs URL dans un seul élément, séparées par « , ».
function normaliserImages(images?: string[]) {
  return images?.flatMap((image) =>
    image
      .split(/,\s*(?=https?:\/\/)|\r?\n/i)
      .map((url) => url.trim())
      .filter(Boolean),
  )
}

function normaliserProduit(product: Product): Product {
  const images = normaliserImages(product.images)
  return images ? { ...product, images } : product
}

function notifierCatalogue() {
  version += 1
  for (const prevenir of abonnes) prevenir()
}

export function replaceProducts(products: Product[]) {
  PRODUCTS = products.map(normaliserProduit)
  notifierCatalogue()
}

export function mergeProducts(products: Product[]) {
  const merged = new Map(PRODUCTS.map((product) => [product.id, product]))
  for (const rawProduct of products) {
    const product = normaliserProduit(rawProduct)
    const existing = merged.get(product.id)
    if (existing && product.description === '') product.description = existing.description
    if (existing?.images && existing.images.length > 1 && product.images?.length === 1) {
      product.images = [product.images[0], ...existing.images.slice(1)]
    }
    merged.set(product.id, existing ? { ...existing, ...product } : product)
  }
  PRODUCTS = [...merged.values()]
  notifierCatalogue()
}

/** Pour `useSyncExternalStore` : la version courante. */
export const catalogVersion = () => version

/** Pour `useSyncExternalStore` : s’abonner aux remplacements de catalogue. */
export function subscribeCatalog(prevenir: () => void): () => void {
  abonnes.add(prevenir)
  return () => abonnes.delete(prevenir)
}

export const getProduct = (id: string) => PRODUCTS.find((p) => p.id === id)

export const getProductsBySubcategory = (subId: string) => PRODUCTS.filter((p) => p.subcategory === subId)

export const getProductsByType = (typeId: string) => PRODUCTS.filter((p) => p.type === typeId)