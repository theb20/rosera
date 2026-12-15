/**
 * Jetons de style du panier.
 *
 * Deux directions tenues ensemble : la rigueur néo-grotesque — capitales
 * espacées, angles nets, aucune ombre — et la mise en page rassurante d’un
 * parcours d’achat, où le contenu est posé sur des cartes blanches détachées
 * par un fond gris.
 *
 * Le noir est réservé aux actions. L’accent framboise ne sert qu’à l’étape
 * active du parcours : il ne signale jamais une erreur, car un panier n’a pas
 * à alarmer.
 *
 * Les valeurs vivent dans `@theme` (index.css) — Tailwind v4 le lit à la
 * place d’un `tailwind.config.js`.
 */

/** Carte blanche, angles à peine adoucis, 30 px de marge intérieure. */
export const CARD = 'rounded-[4px] bg-white p-[30px] max-md:p-5'

/** Titre de carte. */
export const H2 = 'text-[22px] font-bold leading-tight text-black'
/** Libellé en capitales. */
export const LABEL = 'text-[12px] font-medium uppercase tracking-grotesk text-black'
/** Information secondaire. */
export const MUTED = 'text-[13px] text-texte-gris'
export const BODY = 'text-[15px] text-black'

/** Bouton plein, pleine largeur dans la colonne de droite. */
export const SOLID =
  'inline-flex min-h-[48px] w-full items-center justify-center rounded-[5px] bg-black px-6 text-[14px] font-bold text-white transition-opacity duration-150 hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-35'
/** Bouton au trait. */
export const GHOST =
  'inline-flex min-h-[48px] items-center justify-center rounded-[5px] border border-black bg-white px-6 text-[13px] font-medium text-black transition-opacity duration-150 hover:opacity-60'
/** Lien texte en capitales. */
export const LINK =
  'text-[12px] uppercase tracking-grotesk text-texte-gris underline-offset-4 transition-opacity duration-150 hover:text-black hover:underline'

export const FIELD =
  'h-12 w-full rounded-[4px] border border-transparent bg-carte-gris px-4 text-[14px] text-black outline-none placeholder:text-texte-gris focus:border-black'

/** Case carrée dessinée en noir. */
export const BOX =
  'h-[16px] w-[16px] shrink-0 appearance-none rounded-[2px] border border-black bg-white transition-colors duration-150 checked:bg-black'

/**
 * Bouton radio : rond, avec un point central une fois choisi.
 *
 * La forme distingue le choix unique — un mode de livraison, un moyen de
 * paiement — de la case à cocher carrée, qui s’ajoute aux autres. Deux
 * contrôles identiques pour deux comportements opposés font hésiter.
 */
export const RADIO =
  'h-[18px] w-[18px] shrink-0 appearance-none rounded-full border border-[#9a9a9a] bg-white transition-colors duration-150 checked:border-black checked:bg-black checked:shadow-[inset_0_0_0_3px_white]'

/** Anneau de focus : un trait noir, visible sur blanc comme sur gris. */
export const FOCUS =
  'focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-black'
