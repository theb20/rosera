import { Link } from 'react-router-dom'
import { SHOP } from '../../config'

/**
 * Mentions sur les informations recueillies.
 *
 * Elles disent ce qui est fait des informations, et rien d’autre. La
 * tentation, à cet endroit, est de recopier les mentions d’une grande
 * enseigne : on se retrouve alors à annoncer des traceurs publicitaires, un
 * partage avec des régies et un courrier postal que la maison ne pratique
 * pas. Une mention fausse en défaveur de la cliente est aussi grave qu’une
 * mention manquante.
 *
 * Ce bloc ne liste donc que les trois usages réels : préparer la commande,
 * prévenir selon les choix faits, et garder ce que la comptabilité impose.
 */
export default function DataNotice() {
  return (
    <section
      aria-labelledby="donnees-titre"
      className="bg-[#f7f5f3] px-7 py-8 text-[13px] leading-[1.9] text-[#2a2a2e] md:px-9"
    >
      <h2 id="donnees-titre" className="text-[12px] uppercase tracking-[.18em] text-[#111113]">
        Vos informations
      </h2>

      <p className="mt-5 max-w-[760px]">
        {SHOP.name} recueille vos coordonnées pour préparer et livrer vos commandes, et pour vous écrire selon les
        choix faits ci-dessus. Elles ne sont ni vendues, ni transmises à des fins publicitaires.
      </p>

      <ul className="mt-4 flex max-w-[760px] list-disc flex-col gap-1.5 pl-5">
        <li>
          <span className="text-[#111113]">Livraison</span> — nom, téléphone et adresse sont communiqués au livreur
          qui vous apporte la commande.
        </li>
        <li>
          <span className="text-[#111113]">Messages</span> — e-mail et SMS ne partent que si vous l’avez demandé, et
          chacun porte le moyen de s’y soustraire.
        </li>
        <li>
          <span className="text-[#111113]">Comptabilité</span> — les éléments d’une commande payée sont conservés le
          temps imposé par la loi, même après la suppression du compte.
        </li>
      </ul>

      <p className="mt-5 max-w-[760px]">
        Vous pouvez à tout moment consulter, corriger ou faire supprimer vos informations depuis cette page.{' '}
        <Link
          to="/confidentialite"
          className="text-[#111113] underline underline-offset-4 transition-colors hover:text-[#b11c47]"
        >
          Notre politique de confidentialité
        </Link>{' '}
        détaille vos droits.
      </p>
    </section>
  )
}
