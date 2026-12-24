import { Link } from 'react-router-dom'
import EditorialPage, { Bullets, Facts, type Section } from '../components/editorial/EditorialPage'
import { SHOP, formatPrice } from '../config'
import { CART, SHIPPING_METHODS } from '../data/cartConfig'
import { PAYMENT_METHODS } from '../data/paymentMethods'
import { PRODUCTS } from '../data/products'
import { ROUTES } from '../routes'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.help

/**
 * Centre d’aide.
 *
 * Les réponses chiffrées ne sont pas écrites ici : elles sont lues dans les
 * fichiers qui les font appliquer — modes de livraison, seuil de gratuité,
 * moyens de paiement, barème de points. Une page d’aide qui répète les
 * chiffres à la main finit par en annoncer d’autres que ceux pratiqués, et
 * c’est la page d’aide que la cliente croit.
 *
 * Ce qui relève de l’identité de la maison — téléphone, adresse, horaires —
 * vient de `SHOP.contact` et ne s’affiche que si c’est renseigné.
 */
export default function Help() {
  /** Contenances réellement proposées au catalogue. */
  const contenances = [
    ...new Set(PRODUCTS.flatMap((p) => p.variants?.map((v) => v.label) ?? [])),
  ]

  const sections: Section[] = [
    {
      id: 'commande',
      title: 'Passer commande',
      body: (
        <>
          <p>
            Ajoutez vos articles au panier, puis suivez les trois étapes : panier, livraison, paiement. Un
            récapitulatif vous est présenté avant toute validation, et le montant affiché sur le bouton est celui
            qui sera demandé.
          </p>
          <p>
            Vous n’avez pas besoin de compte pour commander. Si vous en avez un, vos coordonnées remplissent
            d’elles-mêmes le formulaire de livraison.
          </p>
          <p>
            Chaque commande reçoit un numéro de la forme <span className="text-[#111113]">RO-AAAAMMJJ-XXXX</span>.
            C’est lui qui permet de la retrouver : conservez-le.
          </p>
        </>
      ),
    },
    {
      id: 'livraison',
      title: 'Livraison',
      body: (
        <>
          <p>
            La livraison est offerte dès {formatPrice(CART.freeShippingFrom)} d’achat, sur les modes ordinaires.
            L’express reste facturé quel que soit le montant : la gratuité porte sur le transport, pas sur le
            supplément de rapidité.
          </p>
          <p className="text-[#111113]">Côte d’Ivoire</p>
          <Facts
            rows={SHIPPING_METHODS.ci.map((m) => [
              m.label,
              <>
                {m.detail} — {m.price === 0 ? 'offerte' : formatPrice(m.price)}
              </>,
            ])}
          />
          <p>
            Les délais sont donnés en jours ouvrés, week-ends exclus. En Côte d’Ivoire, pensez à renseigner un
            repère de quartier : il fait la différence entre une livraison du jour et un second passage.
          </p>
        </>
      ),
    },
    {
      id: 'contenances',
      title: 'Contenances',
      body: (
        <>
          <p>
            Nos parfums existent en plusieurs contenances. Le prix au 100 ml est affiché sur chaque ligne du
            panier : c’est lui qui permet de comparer deux formats, pas le prix du flacon.
          </p>
          {contenances.length > 0 && (
            <Bullets items={contenances.map((c) => <>{c}</>)} />
          )}
          <p>
            Vous hésitez ? Les échantillons offerts avec chaque commande permettent d’essayer avant de choisir un
            grand format.
          </p>
        </>
      ),
    },
    {
      id: 'composition',
      title: 'Composition et informations produit',
      body: (
        <>
          <p>
            Chaque fiche produit indique la famille olfactive, les notes et la contenance. La liste complète des
            ingrédients figure sur l’emballage, conformément à la réglementation cosmétique.
          </p>
          <p>
            Un parfum est un produit vivant : sa tenue dépend de la peau, de la température et de la saison. Ce
            que vous sentez sur une touche à l’essai n’est pas ce que vous porterez trois heures plus tard.
          </p>
          <p>
            Conservez vos flacons à l’abri de la lumière et de la chaleur. Une salle de bain est l’endroit le
            moins indiqué.
          </p>
        </>
      ),
    },
    {
      id: 'retours',
      title: 'Rétractation et retours',
      body: (
        <>
          <p>
            Vous disposez de {SHOP.returnDays} jours après réception pour changer d’avis. L’article doit être
            retourné dans son état d’origine, avec son emballage et son éventuel cellophane.
          </p>
          <p>
            Un parfum dont le cellophane a été ouvert ne peut pas être repris : il s’agit d’un produit scellé pour
            des raisons d’hygiène. C’est la raison pour laquelle nous joignons des échantillons.
          </p>
          <p>
            Pour ouvrir un retour, communiquez-nous votre numéro de commande. Les commandes passées figurent dans{' '}
            <Link to={`${ROUTES.account}?onglet=commandes`} className="text-[#111113] underline underline-offset-4">
              votre espace compte
            </Link>
            . Nous vous indiquons alors l’adresse à laquelle renvoyer le colis, par coursier ou par la poste.
          </p>
          <p>
            Les frais du renvoi sont à votre charge lorsque vous changez d’avis. Ils sont en revanche pris en
            charge par ROSERA si l’article est défectueux, abîmé, ou si nous nous sommes trompés de produit.
          </p>
        </>
      ),
    },
    {
      id: 'remboursement',
      title: 'Remboursement',
      body: (
        <>
          <p>
            Le remboursement intervient après réception et vérification du retour. Il est effectué par le même
            moyen que le paiement : un règlement par Orange Money est recrédité sur le compte Orange Money
            d’origine.
          </p>
          <p>
            Les frais de livraison initiaux sont remboursés lorsque la commande entière est retournée. Ils
            restent acquis lorsqu’une partie seulement de la commande est renvoyée.
          </p>
        </>
      ),
    },
    {
      id: 'paiement',
      title: 'Paiement et taxes',
      body: (
        <>
          <p>Les moyens acceptés en Côte d’Ivoire :</p>
          <Facts rows={PAYMENT_METHODS.ci.map((m) => [m.label, m.detail])} />
          <p>
            Les prix affichés sont toutes taxes comprises. Aucune somme n’est demandée au-delà du montant indiqué
            sur le bouton de validation, hors frais éventuels du moyen de paiement, annoncés au même endroit.
          </p>
          <p>
            Nous ne conservons aucune coordonnée bancaire : les règlements par carte se font sur la page sécurisée
            de l’établissement financier, jamais sur la nôtre.
          </p>
        </>
      ),
    },
    {
      id: 'fidelite',
      title: 'Programme de fidélité',
      body: (
        <>
          <p>
            Les Amis de la Rosera est gratuit. Chaque commande rapporte un point par tranche de{' '}
            {formatPrice(CART.pointsPerUnit)} réellement payée, et chaque palier ouvre de nouveaux avantages.
          </p>
          <p>
            L’adhésion, les points et la carte se trouvent dans{' '}
            <Link to={ROUTES.account} className="text-[#111113] underline underline-offset-4">
              votre espace compte
            </Link>
            . Une commande annulée ne rapporte rien.
          </p>
        </>
      ),
    },
    {
      id: 'avis',
      title: 'Avis et commentaires',
      body: (
        <>
          <p>
            Les avis sont réservés aux clientes ayant acheté le produit. Un avis n’est ni supprimé ni modifié
            parce qu’il est défavorable : seuls sont retirés les propos injurieux, les données personnelles et
            les contenus sans rapport avec le produit.
          </p>
          <p>Nous ne rémunérons aucun avis et n’en sollicitons aucun en échange d’un avantage.</p>
        </>
      ),
    },
    {
      id: 'classement',
      title: 'Classement des produits',
      body: (
        <>
          <p>
            Par défaut, le catalogue présente les produits par pertinence : disponibilité, nouveauté et ventes
            récentes. Les tris proposés — prix, nouveautés, note — n’obéissent qu’au critère choisi.
          </p>
          <p>
            Aucun placement n’est vendu. Un produit n’est jamais remonté dans les résultats contre rémunération.
          </p>
        </>
      ),
    },
    {
      id: 'signalement',
      title: 'Signaler un contenu',
      body: (
        <p>
          Un avis, une photographie ou un descriptif vous paraît illicite ? Signalez-le-nous en précisant la page
          concernée et ce qui vous semble en cause. Chaque signalement est examiné, et son auteur informé de la
          suite donnée.
        </p>
      ),
    },
    {
      id: 'reclamation',
      title: 'Déposer une réclamation',
      body: (
        <>
          <p>
            Une commande abîmée, incomplète ou jamais arrivée ? Communiquez-nous votre numéro de commande et une
            photographie si l’article est endommagé. Nous répondons sous deux jours ouvrés.
          </p>
          <p>
            Si la réponse ne vous satisfait pas, vous conservez tous vos droits de recours devant les juridictions
            compétentes.
          </p>
        </>
      ),
    },
    {
      id: 'partenariats',
      title: 'Partenariats et affiliation',
      body: (
        <p>
          Vous souhaitez travailler avec la maison — revente, corporate, création de contenu ? Écrivez-nous en
          présentant votre projet. Nous répondons à toutes les propositions sérieuses.
        </p>
      ),
    },
    {
      id: 'contact',
      title: 'Nous contacter',
      body: (
        <>
          <p>Pour toute question, retrouvez nos coordonnées et envoyez un message depuis notre page contact.</p>
          <Link to={ROUTES.contact} className="inline-flex w-fit rounded bg-[#111113] px-5 py-3 text-[13px] font-medium text-white hover:bg-[#2a2a2e]">
            Nous contacter
          </Link>
        </>
      ),
    },
  ]

  return (
    <EditorialPage
      title={PAGE.title}
      description={PAGE.description}
      path={PAGE.path}
      intro={
        <p>
          Les réponses aux questions qui reviennent le plus souvent. Si la vôtre n’y figure pas, la dernière
          section indique comment nous joindre.
        </p>
      }
      sections={sections}
    />
  )
}
