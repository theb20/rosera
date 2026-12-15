import type { Category } from './products'

/**
 * Les collections de la maison.
 *
 * Une collection n’est pas une catégorie : elle traverse les rayons et
 * raconte une intention — une saison, un rituel, une matière. Le lien vers le
 * catalogue reste une catégorie, parce que c’est ce que le filtre sait lire.
 *
 * ⚠️ VISUELS PROVISOIRES — les fichiers de `public/imgs/flyers/` montrent des
 * produits d’AUTRES marques. Ils tiennent la place, ils ne doivent pas partir
 * en ligne.
 */
export interface Collection {
  id: string
  /** Numéro affiché, deux chiffres : il rythme la page. */
  index: string
  name: string
  /** Une ligne, portée par la typographie manuscrite. */
  tagline: string
  text: string
  image: string
  /** Rayon vers lequel mène « Découvrir ». */
  category: Category
  /** Trois mots-clés, lus en diagonale. */
  notes: string[]
  year: string
}

export const COLLECTIONS: Collection[] = [
  {
    id: 'rose-de-nuit',
    index: '01',
    name: 'Rose de Nuit',
    tagline: 'Le soir, en une note.',
    text: 'Une rose sombre, tenue par le bois et l’ambre. Pensée pour les heures où la lumière baisse et où le parfum prend toute la place.',
    image: '/imgs/flyers/card6.png',
    category: 'parfum',
    notes: ['Rose de Damas', 'Ambre', 'Bois de oud'],
    year: '2026',
  },
  {
    id: 'peau-nue',
    index: '02',
    name: 'Peau Nue',
    tagline: 'Rien à cacher.',
    text: 'Des teints légers et des soins courts, réglés sur des carnations réelles. La collection qui se voit le moins, et qui tient le plus.',
    image: '/imgs/flyers/card2.png',
    category: 'maquillage',
    notes: ['Fini satiné', 'Six teintes', 'Tenue 24 h'],
    year: '2026',
  },
  {
    id: 'rituel-clair',
    index: '03',
    name: 'Rituel Clair',
    tagline: 'La peau, chaque matin.',
    text: 'Nettoyer, hydrater, protéger. Trois gestes, des formules lisibles, rien de superflu entre la peau et ce qu’on lui met.',
    image: '/imgs/flyers/card1.png',
    category: 'soin',
    notes: ['Formules courtes', 'SPF 50', 'Sans parfum'],
    year: '2025',
  },
  {
    id: 'beurre-et-sel',
    index: '04',
    name: 'Beurre & Sel',
    tagline: 'Le corps, lentement.',
    text: 'Gommages au sel, beurres de karité, huiles tièdes. Le soin du corps traité comme un moment, et non comme une étape.',
    image: '/imgs/flyers/card3.png',
    category: 'corps',
    notes: ['Karité brut', 'Sel marin', 'Huile tiède'],
    year: '2025',
  },
  {
    id: 'racines',
    index: '05',
    name: 'Racines',
    tagline: 'Vos textures, telles quelles.',
    text: 'Du lavage au coiffage, une ligne conçue pour les cheveux bouclés, crépus et défrisés. Sans promesse de les changer.',
    image: '/imgs/flyers/card8.png',
    category: 'cheveux',
    notes: ['Boucles', 'Hydratation', 'Sans sulfate'],
    year: '2026',
  },
  {
    id: 'atelier-homme',
    index: '06',
    name: 'Atelier Homme',
    tagline: 'L’essentiel, bien fait.',
    text: 'Rasage, barbe, visage et un parfum de caractère. Peu de références, chacune à sa place.',
    image: '/imgs/flyers/card7.png',
    category: 'homme',
    notes: ['Rasage', 'Barbe', 'Bois ambré'],
    year: '2025',
  },
]
