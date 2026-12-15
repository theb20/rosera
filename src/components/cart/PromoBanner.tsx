/**
 * Bandeau d’offre, en tête de page.
 *
 * Rose très pâle, texte centré : il annonce, il n’alerte pas. Le contenu est
 * une donnée de campagne — à changer ici, et nulle part ailleurs.
 */
const OFFER = {
  strong: 'Exclusivité web :',
  text: 'jusqu’à −30 % sur une sélection de parfums et de soins.',
}

export default function PromoBanner() {
  return (
    <div className="flex min-h-[36px] items-center justify-center bg-promo-pale px-5 py-2 text-center">
      <p className="text-[14px] leading-snug text-black">
        <strong className="font-bold">{OFFER.strong}</strong> {OFFER.text}
      </p>
    </div>
  )
}
