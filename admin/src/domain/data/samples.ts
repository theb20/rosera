/**
 * Échantillons offerts, proposés au panier.
 *
 * Ils n’ont ni prix ni fiche : ce sont des miniatures jointes à la commande,
 * choisies par la cliente. Le jour où ils auront un stock, ce tableau laissera
 * la place à un appel au catalogue.
 */
export interface Sample {
  id: string
  brand: string
  name: string
  /** Deux mots sur la matière, lus en diagonale. */
  note: string
  /** Image publique du produit, facultative. */
  image?: string
}

export const SAMPLES: Sample[] = [
  { id: 'rose-de-nuit', brand: 'Rosera', name: 'Rose de Nuit', note: 'Rose, ambre' },
  { id: 'peau-nue', brand: 'Rosera', name: 'Peau Nue', note: 'Musc, iris' },
  { id: 'oud-satin', brand: 'Maison', name: 'Oud Satin', note: 'Oud, vanille' },
  { id: 'karite-fondant', brand: 'Rituel Doux', name: 'Karité Fondant', note: 'Beurre, amande' },
  { id: 'serum-eclat', brand: 'Atelier Maison', name: 'Sérum Éclat', note: 'Vitamine C' },
  { id: 'lait-corps', brand: 'Rituel Doux', name: 'Lait Corps Coton', note: 'Coton, musc' },
  { id: 'huile-cheveux', brand: 'Racines', name: 'Huile Cheveux', note: 'Ricin, argan' },
  { id: 'baume-levres', brand: 'Atelier Maison', name: 'Baume Lèvres', note: 'Cire, miel' },
]
