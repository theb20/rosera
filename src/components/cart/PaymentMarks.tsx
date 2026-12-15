import { ShieldCheck } from 'lucide-react'
import { SiAmericanexpress, SiApplepay, SiMastercard, SiPaypal, SiVisa } from 'react-icons/si'

/**
 * Moyens de paiement acceptés.
 *
 * Les marques affichées sont celles qui existent en libre de droits dans la
 * bibliothèque d’icônes déjà présente. Orange Money, Wave et MTN MoMo —
 * l’essentiel des paiements en Côte d’Ivoire — n’y figurent pas : plutôt
 * qu’une approximation de leur logo, leur nom est posé en toutes lettres,
 * à remplacer par les visuels officiels au branchement du paiement.
 */
const WALLETS = ['Orange Money', 'Wave', 'MTN MoMo']

export default function PaymentMarks() {
  return (
    <div className="text-center">
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-texte-gris">
        {WALLETS.map((name) => (
          <li key={name} className="text-[12px] uppercase tracking-grotesk">
            {name}
          </li>
        ))}
        <li aria-label="Visa"><SiVisa size={26} /></li>
        <li aria-label="Mastercard"><SiMastercard size={22} /></li>
        <li aria-label="American Express"><SiAmericanexpress size={20} /></li>
        <li aria-label="Apple Pay"><SiApplepay size={26} /></li>
        <li aria-label="PayPal"><SiPaypal size={18} /></li>
      </ul>
      <p className="mt-3 flex items-center justify-center gap-1.5 text-[12px] text-texte-gris">
        <ShieldCheck size={14} strokeWidth={1.6} aria-hidden="true" />
        Paiement sécurisé
      </p>
    </div>
  )
}
