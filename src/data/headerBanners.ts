export type HeaderBannerSlot = 'offer' | 'ticker'

export interface HeaderBanner {
  id: string
  slot: HeaderBannerSlot
  title: string
  text: string
  active: boolean
}

export function isHeaderBanner(value: unknown): value is HeaderBanner {
  if (!value || typeof value !== 'object') return false
  const banner = value as Record<string, unknown>
  return typeof banner.id === 'string' &&
    (banner.slot === 'offer' || banner.slot === 'ticker') &&
    typeof banner.title === 'string' &&
    typeof banner.text === 'string' &&
    typeof banner.active === 'boolean'
}

export const DEFAULT_HEADER_BANNERS: HeaderBanner[] = [
  {
    id: 'gravure-offerte',
    slot: 'offer',
    title: 'GRAVURE OFFERTE',
    text: 'Personnalisez votre parfum avec une attention précieuse.',
    active: true,
  },
  {
    id: 'univers-beaute',
    slot: 'ticker',
    title: 'L’univers beauté vous attend',
    text: 'Découvrez nos produits et nos coups de cœur.',
    active: true,
  },
  {
    id: 'livraison-offerte',
    slot: 'ticker',
    title: 'Livraison offerte dès 25 000 FCFA',
    text: 'Découvrez nos produits et nos coups de cœur.',
    active: true,
  },
  {
    id: 'coups-de-coeur',
    slot: 'ticker',
    title: 'Nos coups de cœur de la saison',
    text: 'Découvrez nos produits et nos coups de cœur.',
    active: true,
  },
]
