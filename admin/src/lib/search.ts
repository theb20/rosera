import { createContext, useContext } from 'react'

/**
 * Le texte tapé dans la barre du haut.
 *
 * Il est partagé plutôt que local à chaque écran : une recherche qui
 * s’efface en changeant de rubrique oblige à la retaper, et c’est
 * exactement ce qu’on fait quand on cherche une référence d’un écran à
 * l’autre.
 */
export const SearchContext = createContext<{ query: string; setQuery: (v: string) => void }>({
  query: '',
  setQuery: () => {},
})

export const useSearch = () => useContext(SearchContext)

/** Comparaison tolérante : casse et accents ignorés. */
export const normalise = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

export const matches = (haystack: string, query: string) =>
  !query.trim() || normalise(haystack).includes(normalise(query.trim()))
