import { Star } from 'lucide-react'
import type { ReviewStatus } from '../lib/api'

/*
Les trois signes communs aux deux modérations — avis produit et avis
boutique. Dupliqués, ils auraient divergé : un badge « Publié » noir d'un
côté et gris de l'autre aurait fait douter que les deux écrans parlent du
même cycle de relecture.
*/

export function Etoiles({ note }: { note: number }) {
  return (
    <span className="flex items-center gap-0.5" role="img" aria-label={`${note} sur 5`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          size={14}
          strokeWidth={1.6}
          aria-hidden="true"
          className={i < note ? 'fill-encre text-encre' : 'text-filet'}
        />
      ))}
    </span>
  )
}

export function Etat({ status }: { status: ReviewStatus }) {
  const style: Record<ReviewStatus, string> = {
    pending: 'bg-fond text-ardoise',
    published: 'bg-noir text-white',
    rejected: 'border border-filet text-ardoise',
  }
  const label: Record<ReviewStatus, string> = {
    pending: 'En attente',
    published: 'Publié',
    rejected: 'Refusé',
  }
  return <span className={`rounded-sm px-2 py-0.5 text-[11px] ${style[status]}`}>{label[status]}</span>
}

export const dateAvis = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })

export const ONGLETS_AVIS: Array<{ cle: ReviewStatus | 'tous'; label: string }> = [
  { cle: 'pending', label: 'En attente' },
  { cle: 'published', label: 'Publiés' },
  { cle: 'rejected', label: 'Refusés' },
  { cle: 'tous', label: 'Tous' },
]
