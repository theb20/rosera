/**
 * Photographie qui transparaît sur le flanc droit de la carte.
 *
 * ⚠️ VIDE À DESSEIN. Les visuels présents dans `public/imgs/` appartiennent à
 * d’autres maisons — leurs marques y sont lisibles — et poser l’un d’eux sur
 * la carte de fidélité Rosera reviendrait à imprimer le nom d’un concurrent
 * dessus. Déposez une photographie de la maison dans `public/imgs/carte/` et
 * renseignez son chemin ici : elle se fondra d’elle-même dans le bordeaux.
 *
 * Ce qu’il faut à cette image : un sujet dans la moitié droite, un fond
 * sombre, aucun texte. À défaut, la carte dessine un drapé en CSS.
 */
export const CARD_PHOTO: string | null = null

export interface LoyaltyTier {
  id: string
  name: string
  from: number
  perks: string[]
}

export const TIERS: LoyaltyTier[] = [
  {
    id: 'rosee',
    name: 'Rosée',
    from: 0,
    perks: ['Deux échantillons à chaque commande', 'Les ventes privées avant tout le monde'],
  },
  {
    id: 'pivoine',
    name: 'Pivoine',
    from: 500,
    perks: ['Livraison offerte sans minimum', 'Un cadeau pour votre anniversaire'],
  },
  {
    id: 'or',
    name: 'Rosera Or',
    from: 1500,
    perks: ['Gravure offerte à vie', 'Conseil personnalisé en boutique', 'Retours étendus à 60 jours'],
  },
]
