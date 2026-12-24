import { SHOP, formatPrice } from '../../config'
import type { Totals } from '../../lib/cartService'

/**
 * Le total, et la taxe qu'il contient — posée en toutes lettres.
 *
 * Les prix du catalogue sont TTC : la TVA est déjà dans le total, elle ne
 * s'y ajoute pas. Écrire seulement « dont 2 746 FCFA de TVA 18 % » le
 * laissait deviner, et invitait à vérifier en faisant 18 % de 18 000 —
 * calcul qui donne 3 240 et fait douter de la caisse.
 *
 * On montre donc l'addition elle-même : hors taxe + TVA = total. Les deux
 * lignes se relisent de tête, et plus personne n'a à chercher quelle
 * opération a été faite.
 */
export default function RecapTotal({ totals }: { totals: Totals }) {
  // Toujours exact, et dans les deux régimes : quand la taxe est comprise
  // comme quand elle s'ajoute, le total moins la taxe est le montant HT.
  const horsTaxe = totals.total - totals.vat

  return (
    <div className="border-t border-[#f5f5f6] pt-5">
      <div className="flex items-baseline justify-between">
        <p className="text-[17px] font-bold text-black">Total à payer</p>
        <p className="text-[24px] font-bold leading-none text-black">{formatPrice(totals.total)}</p>
      </div>

      {totals.vat > 0 ? (
        <>
          <dl className="mt-3 flex flex-col gap-1.5 text-[13px] text-texte-gris">
            <div className="flex items-baseline justify-between gap-4">
              <dt>Montant hors taxe</dt>
              <dd className="tabular-nums">{formatPrice(horsTaxe)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt>{SHOP.vat.label}</dt>
              <dd className="tabular-nums">+ {formatPrice(totals.vat)}</dd>
            </div>
          </dl>
          <p className="mt-2.5 border-t border-[#f5f5f6] pt-2.5 text-[12px] leading-snug text-texte-gris">
            La TVA est déjà comprise dans les prix affichés : rien ne s’ajoute au moment de payer.
          </p>
        </>
      ) : (
        <p className="mt-2 text-[12px] text-texte-gris">TVA incluse</p>
      )}
    </div>
  )
}
