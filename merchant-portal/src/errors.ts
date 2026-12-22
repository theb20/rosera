/** Message lisible pour une erreur remontée par l'API ou le navigateur. */
export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Une erreur inattendue est survenue.'
}
