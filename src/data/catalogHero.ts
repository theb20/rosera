import type { Category } from './products'

/**
 * Bandeau d’en-tête du catalogue, un par rayon.
 *
 * Le même visuel et le même texte pour toutes les catégories donnent une page
 * qui ne dit pas où l’on est : ici chaque rayon a sa phrase et son image.
 *
 * ⚠️ VISUELS PROVISOIRES — les fichiers de `public/imgs/flyers/` montrent des
 * produits d’AUTRES marques (The Ordinary, Rituals, Burberry…). Ils tiennent la
 * place le temps que tes photos arrivent ; ils ne doivent pas partir en ligne.
 */
export interface CatalogHero {
  eyebrow: string
  /** Première ligne du titre. */
  title: string
  /** Seconde ligne, en italique : c’est elle qui porte le rayon. */
  accent: string
  text: string
  image: string
  /** Position de l’image dans le cadre, en valeur CSS `object-position`. */
  focus?: string
  cta: { label: string; tag: string | null }
}

/** Clés possibles : les catégories, les trois étiquettes, et le catalogue entier. */
export type HeroKey = Category | 'all' | 'nouveautes' | 'promos' | 'best' | 'cadeaux'

export const CATALOG_HERO: Record<HeroKey, CatalogHero> = {
  all: {
    eyebrow: 'Beauté Soin Maquillage',
    title: 'Révélez votre',
    accent: 'beauté naturelle.',
    text: 'Explorez notre univers beauté et découvrez une sélection de produits pour prendre soin de vous chaque jour.',
    image: '/imgs/flyers/card10.png',
    cta: { label: 'Découvrir les best-sellers', tag: 'best' },
  },
  maquillage: {
    eyebrow: 'Teint • Yeux • Lèvres',
    title: 'Le maquillage qui',
    accent: 'vous ressemble.',
    text: 'Des teints réglés sur des carnations réelles, des textures qui tiennent la journée sans jamais peser.',
    image: '/imgs/cat/cat1.png',
    cta: { label: 'Voir les meilleures ventes', tag: 'best' },
  },
  soin: {
    eyebrow: 'Sérums • Crèmes • Nettoyants',
    title: 'Une peau',
    accent: 'qui respire.',
    text: 'Des formules courtes et lisibles, pensées pour les peaux exigeantes et les climats chauds.',
    image: '/imgs/cat/cat2.png',
    cta: { label: 'Voir les nouveautés', tag: 'nouveautes' },
  },
  parfum: {
    eyebrow: 'Eaux de parfum • Brumes',
    title: 'Un sillage',
    accent: 'qui reste.',
    text: 'Des compositions tenues, de la note de tête au fond, à porter le jour comme le soir.',
    image: '/imgs/cat/cat3.png',
    focus: 'center',
    cta: { label: 'Explorer les parfums', tag: null },
  },
  corps: {
    eyebrow: 'Laits • Gommages • Huiles',
    title: 'Le soin du corps,',
    accent: 'comme un rituel.',
    text: 'Beurres, huiles et gommages riches, pour une peau souple du cou jusqu’aux pieds.',
    image: '/imgs/cat/cat4.png',
    cta: { label: 'Voir les offres', tag: 'promos' },
  },
  cheveux: {
    eyebrow: 'Soins • Huiles • Coiffage',
    title: 'Vos cheveux,',
    accent: 'à leur meilleur.',
    text: 'Du lavage au coiffage, des soins conçus pour les textures bouclées, crépues et défrisées.',
    image: '/imgs/cat/cat5.png',
    cta: { label: 'Voir les meilleures ventes', tag: 'best' },
  },
  homme: {
    eyebrow: 'Barbe • Soin • Parfum',
    title: 'La routine',
    accent: 'sans détour.',
    text: 'L’essentiel, bien fait : rasage, barbe, soin du visage et parfums de caractère.',
    image: '/imgs/cat/cat6.png',
    cta: { label: 'Explorer le rayon', tag: null },
  },
  nouveautes: {
    eyebrow: 'Vient d’arriver',
    title: 'Les nouveautés',
    accent: 'de la saison.',
    text: 'Les dernières arrivées, choisies une à une avant d’entrer au catalogue.',
    image: '/imgs/flyers/card5.png',
    cta: { label: 'Voir tout le catalogue', tag: null },
  },
  promos: {
    eyebrow: 'Offres en cours',
    title: 'Vos envies,',
    accent: 'à prix réduit.',
    text: 'Une sélection à prix doux, le temps des stocks disponibles.',
    image: '/imgs/flyers/card9.png',
    cta: { label: 'Voir tout le catalogue', tag: null },
  },
  cadeaux: {
    eyebrow: 'Coffrets • Miniatures • Maison',
    title: 'Offrir,',
    accent: 'sans se tromper.',
    text: 'Coffrets, miniatures et parfums d’intérieur : ce qui se donne et se garde.',
    image: '/imgs/flyers/card9.png',
    cta: { label: 'Voir tout le catalogue', tag: null },
  },
  best: {
    eyebrow: 'Les plus choisies',
    title: 'Ce que nos clientes',
    accent: 'reprennent.',
    text: 'Les produits les mieux notés et les plus rachetés de la maison.',
    image: '/imgs/flyers/card4.png',
    cta: { label: 'Voir tout le catalogue', tag: null },
  },
}

/** Le rayon l’emporte sur l’étiquette : on est d’abord dans une catégorie. */
export function getCatalogHero(cat: string | null, tag: string | null): CatalogHero {
  const key = (cat ?? tag ?? 'all') as HeroKey
  return CATALOG_HERO[key] ?? CATALOG_HERO.all
}
