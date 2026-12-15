import { Star } from 'lucide-react'

export default function StarRating({ rating, reviews }: { rating: number; reviews: number }) {
  const reviewLabel = reviews >= 1000 ? `${(reviews / 1000).toFixed(1)}K` : reviews
  return (
    <div className="mt-2 flex items-center gap-1 text-xs text-[#686a72]" aria-label={`${rating} sur 5, ${reviewLabel} avis`}>
      <Star size={13} fill="currentColor" strokeWidth={1.4} />
      <span>{rating.toFixed(1)}</span>
      <span className="text-[#777984]">({reviewLabel})</span>
    </div>
  )
}
