/**
 * Jetons du back-office.
 *
 * Vingt écrans qui répètent les mêmes classes divergent à la première
 * retouche : ils sont rassemblés ici. Un back-office n’a pas à être joli,
 * il a à rester lisible huit heures d’affilée — d’où le gris de fond, les
 * cartes blanches et une seule couleur d’accent, le noir.
 */

export const CARD =
  'rounded-lg bg-white shadow-[0_1px_2px_rgba(60,64,67,.3),0_1px_3px_1px_rgba(60,64,67,.15)]'

export const CARD_HEAD = 'flex items-center justify-between gap-4 border-b border-filet-clair px-6 py-4'
export const CARD_BODY = 'px-6 py-5'
export const CARD_TITLE = 'text-[15px] font-medium text-encre'
export const MUTED = 'text-[13px] text-ardoise'

/** Action principale : une seule par écran. */
export const BTN =
  'inline-flex h-9 items-center gap-2 rounded bg-noir px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#35353b] disabled:cursor-not-allowed disabled:bg-filet disabled:text-[#9aa0a6]'

export const BTN_GHOST =
  'inline-flex h-9 items-center gap-2 rounded border border-filet bg-white px-4 text-[13px] font-medium text-encre transition-colors hover:bg-[#f8f9fa]'

export const BTN_TEXT =
  'inline-flex h-9 items-center gap-2 rounded px-3 text-[13px] font-medium text-encre transition-colors hover:bg-fond'

export const INPUT =
  'h-9 w-full rounded border border-filet bg-white px-3 text-[13px] text-encre outline-none transition-colors placeholder:text-[#80868b] focus:border-noir focus:ring-1 focus:ring-noir'

export const TH = 'px-6 py-3 text-left text-[12px] font-medium uppercase tracking-[.04em] text-ardoise'
export const TD = 'px-6 py-3.5 text-[13px] text-encre align-top'
export const TR = 'border-t border-filet-clair transition-colors hover:bg-[#f8f9fa]'

export const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noir'
