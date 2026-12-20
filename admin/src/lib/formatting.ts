import { formatPrice } from '../domain/config'

export function formatFCFA(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Un montant en FCFA doit être un entier sûr.')
  return formatPrice(amount, 'XOF')
}

function validDate(value: string | Date): Date {
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) throw new RangeError('La date à formater est invalide.')
  return date
}

export function formatFrenchDate(value: string | Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(validDate(value))
}

export function formatFrenchDateTime(value: string | Date): string {
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(validDate(value))
}
