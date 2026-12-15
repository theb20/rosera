/**
 * Transforme un libellé en segment d’URL : « Rétractation / Retours » → « retractation-retours ».
 *
 * Les accents sont retirés plutôt que laissés tels quels : une URL accentuée
 * est valide, mais elle se fait encoder en %C3%A9… dès qu’elle est copiée,
 * partagée ou journalisée, et devient illisible.
 */
export function slugify(value: string): string {
  return (
    value
      // Les ligatures ne se décomposent pas en NFD : on les traduit à la main.
      .replace(/œ/g, 'oe')
      .replace(/Œ/g, 'OE')
      .replace(/æ/g, 'ae')
      .replace(/Æ/g, 'AE')
      .replace(/ß/g, 'ss')
      // NFD sépare « é » en « e » + accent, que l’on supprime ensuite.
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      // « & » se perdrait en silence : on le dit.
      .replace(/&/g, ' et ')
      // Apostrophes : les mots se recollent au lieu d’être coupés par un tiret.
      .replace(/['’‘`]/g, '')
      .toLowerCase()
      // Tout ce qui n’est ni lettre ni chiffre devient séparateur…
      .replace(/[^a-z0-9]+/g, '-')
      // …sans jamais en laisser un en tête ou en queue.
      .replace(/^-+|-+$/g, '')
  )
}
