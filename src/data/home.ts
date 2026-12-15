// ⚠️ Visuels de démonstration repris de marques tierces (Maison Francis Kurkdjian),
// logo compris : à remplacer par tes propres visuels avant toute mise en ligne.
//
// Les images du héros sont servies depuis public/imgs/ : le CDN de la marque
// renvoie 403 aux navigateurs (protection anti-hotlink), un lien direct y casse.

export interface BackgroundMedia {
  id: string
  type: 'image' | 'video'
  title: string
  subtitle?: string
  src: string
  alt?: string
}

export const HOME_MEDIA: BackgroundMedia[] = [
  {
    id: 'christmas-oud-1',
    type: 'image',
    title: 'Collection de parfums de Noël',
    subtitle: 'Découvrez la collection de parfums de Noël et laissez-vous séduire par des créations olfactives uniques.',
    src: '/imgs/hero/noel-trio-oud.jpg',
    alt: 'Collection de parfums de Noël',
  },
  {
    id: 'christmas-oud-2',
    type: 'image',
    title: 'Collection de parfums de Noël',
    subtitle: 'Découvrez la collection de parfums de Noël et laissez-vous séduire par des créations olfactives uniques.',
    src: 'https://i.pinimg.com/736x/6c/56/9f/6c569fd1d0752d646466ef1b8f1aee22.jpg',
    alt: 'Collection de parfums de Noël',
  },
  {
    id: 'christmas-oud-3',
    type: 'image',
    title: 'Collection de parfums de Nël',
    subtitle: 'Découvrez la collection de parfums de Noël et laissez-vous séduire par des créations olfactives uniques.',
    src: '/imgs/hero/noel-trio-oud.jpg',
    alt: 'Collection de parfums de Noël',
  },
]

export interface ShowcaseItem {
  id: string
  type: 'image' | 'video'
  /** Chemin du fichier : dépose le tien dans public/imgs/ et mets son chemin ici. */
  src: string
  /** Image d’attente d’une vidéo, affichée avant sa lecture. */
  poster?: string
  alt?: string
  /** Texte affiché sur la tuile. Sans lui, la tuile reste muette. */
  title?: string
  caption?: string
  /** Destination au clic. Sans elle, la tuile n’est pas cliquable. */
  to?: string
}

/**
 * Grille de la section « Le petit théâtre des grands bonheurs ».
 * Images et vidéos se mélangent librement : règle `type` sur 'video'
 * et pointe `src` vers un .mp4 ou .webm.
 */
export const SHOWCASE_MEDIA: ShowcaseItem[] = [
  { id: 'theatre-1', type: 'image', src: '/imgs/flyers/card8.png', alt: 'Mise en scène de Noël', title: 'Le petit théâtre', caption: 'des grands bonheurs', to: '/catalogue' },
  { id: 'theatre-2', type: 'image', src: '/imgs/flyers/card1.png', alt: 'Coffret parfumé', title: 'Coffrets', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-3', type: 'image', src: '/imgs/flyers/card2.png', alt: 'Eau de parfum', title: 'Parfums', to: '/catalogue?cat=parfum' },
  { id: 'theatre-4', type: 'image', src: '/imgs/flyers/card3.png', alt: 'Soin du corps', title: 'Bain & corps', to: '/catalogue?cat=corps' },
  { id: 'theatre-5', type: 'image', src: '/imgs/flyers/card4.png', alt: 'Rituel de soin', title: 'Soin visage', to: '/catalogue?cat=soin' },
  { id: 'theatre-6', type: 'image', src: '/imgs/flyers/card5.png', alt: 'Maquillage', title: 'Maquillage', to: '/catalogue?cat=maquillage' },
  { id: 'theatre-7', type: 'image', src: '/imgs/flyers/card6.png', alt: 'Édition limitée', title: 'Éditions limitées', to: '/catalogue' },
  { id: 'theatre-8', type: 'image', src: '/imgs/flyers/card7.png', alt: 'Idées cadeaux', title: 'Idées cadeaux', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-9', type: 'image', src: '/imgs/flyers/card8.png', alt: 'Mise en scène de Noël', title: 'Le petit théâtre', caption: 'des grands bonheurs', to: '/catalogue' },
  { id: 'theatre-10', type: 'image', src: '/imgs/flyers/card1.png', alt: 'Coffret parfumé', title: 'Coffrets', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-11', type: 'image', src: '/imgs/flyers/card2.png', alt: 'Eau de parfum', title: 'Parfums', to: '/catalogue?cat=parfum' },
  { id: 'theatre-12', type: 'image', src: '/imgs/flyers/card3.png', alt: 'Soin du corps', title: 'Bain & corps', to: '/catalogue?cat=corps' },
  { id: 'theatre-13', type: 'image', src: '/imgs/flyers/card4.png', alt: 'Rituel de soin', title: 'Soin visage', to: '/catalogue?cat=soin' },
  { id: 'theatre-14', type: 'image', src: '/imgs/flyers/card5.png', alt: 'Maquillage', title: 'Maquillage', to: '/catalogue?cat=maquillage' },
  { id: 'theatre-15', type: 'image', src: '/imgs/flyers/card6.png', alt: 'Édition limitée', title: 'Éditions limitées', to: '/catalogue' },
  { id: 'theatre-16', type: 'image', src: '/imgs/flyers/card7.png', alt: 'Idées cadeaux', title: 'Idées cadeaux', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-17', type: 'image', src: '/imgs/flyers/card8.png', alt: 'Mise en scène de Noël', title: 'Le petit théâtre', caption: 'des grands bonheurs', to: '/catalogue' },
  { id: 'theatre-18', type: 'image', src: '/imgs/flyers/card1.png', alt: 'Coffret parfumé', title: 'Coffrets', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-19', type: 'image', src: '/imgs/flyers/card2.png', alt: 'Eau de parfum', title: 'Parfums', to: '/catalogue?cat=parfum' },
  { id: 'theatre-20', type: 'image', src: '/imgs/flyers/card3.png', alt: 'Soin du corps', title: 'Bain & corps', to: '/catalogue?cat=corps' },
  { id: 'theatre-21', type: 'image', src: '/imgs/flyers/card4.png', alt: 'Rituel de soin', title: 'Soin visage', to: '/catalogue?cat=soin' },
  { id: 'theatre-22', type: 'image', src: '/imgs/flyers/card5.png', alt: 'Maquillage', title: 'Maquillage', to: '/catalogue?cat=maquillage' },
  { id: 'theatre-23', type: 'image', src: '/imgs/flyers/card6.png', alt: 'Édition limitée', title: 'Éditions limitées', to: '/catalogue' },
  { id: 'theatre-24', type: 'image', src: '/imgs/flyers/card7.png', alt: 'Idées cadeaux', title: 'Idées cadeaux', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-25', type: 'image', src: '/imgs/flyers/card8.png', alt: 'Mise en scène de Noël', title: 'Le petit théâtre', caption: 'des grands bonheurs', to: '/catalogue' },
  { id: 'theatre-26', type: 'image', src: '/imgs/flyers/card1.png', alt: 'Coffret parfumé', title: 'Coffrets', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-27', type: 'image', src: '/imgs/flyers/card2.png', alt: 'Eau de parfum', title: 'Parfums', to: '/catalogue?cat=parfum' },
  { id: 'theatre-28', type: 'image', src: '/imgs/flyers/card3.png', alt: 'Soin du corps', title: 'Bain & corps', to: '/catalogue?cat=corps' },
  { id: 'theatre-29', type: 'image', src: '/imgs/flyers/card4.png', alt: 'Rituel de soin', title: 'Soin visage', to: '/catalogue?cat=soin' },
  { id: 'theatre-30', type: 'image', src: '/imgs/flyers/card5.png', alt: 'Maquillage', title: 'Maquillage', to: '/catalogue?cat=maquillage' },
  { id: 'theatre-31', type: 'image', src: '/imgs/flyers/card6.png', alt: 'Édition limitée', title: 'Éditions limitées', to: '/catalogue' },
  { id: 'theatre-32', type: 'image', src: '/imgs/flyers/card7.png', alt: 'Idées cadeaux', title: 'Idées cadeaux', to: '/catalogue?cat=coffrets' },
  { id: 'theatre-33', type: 'image', src: '/imgs/flyers/card7.png', alt: 'Idées cadeaux', title: 'Idées cadeaux', to: '/catalogue?cat=coffrets' },

]
