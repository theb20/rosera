export const queryKeys = {
  catalogProducts: ['catalog', 'products', 'full'] as const,
  homepageProducts: ['catalog', 'products', 'home'] as const,
  homepageSlides: ['catalog', 'home-content'] as const,
  homeNavigation: ['catalog', 'home-navigation'] as const,
  adminConfig: (key: string) => ['catalog', 'admin-config', key] as const,
}
