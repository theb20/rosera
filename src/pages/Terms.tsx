import { Link } from 'react-router-dom'
import EditorialPage, { type Section } from '../components/editorial/EditorialPage'
import ToFill from '../components/editorial/ToFill'
import { SHOP, formatPrice } from '../config'
import { CART } from '../data/cartConfig'
import { ROUTES } from '../routes'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.terms

/**
 * Conditions générales de vente.
 *
 * ⚠️ TEXTE DE TRAVAIL. Il reprend fidèlement ce que l’application fait —
 * seuils, délais, moyens de paiement, rétractation — et doit être relu par
 * un juriste avant la mise en ligne. Des conditions générales engagent la
 * maison : elles ne se recopient pas d’un autre site, dont les obligations
 * et le droit applicable ne sont pas les siens.
 *
 * Les montants et délais sont lus dans les fichiers de configuration, pour
 * qu’une règle modifiée dans le panier ne laisse pas derrière elle des
 * conditions qui disent le contraire.
 */
export default function Terms() {
  const sections: Section[] = [
    {
      id: 'objet',
      title: 'Objet',
      body: (
        <p>
          Les présentes conditions régissent les ventes conclues sur ce site entre{' '}
          {SHOP.legal.companyName ?? <ToFill what="Raison sociale" />} et toute personne y passant commande. Les
          valider est un préalable à toute commande.
        </p>
      ),
    },
    {
      id: 'produits',
      title: 'Produits et prix',
      body: (
        <>
          <p>
            Les produits sont décrits avec la plus grande exactitude possible. Une photographie n’a pas valeur
            contractuelle : la teinte d’un flacon peut varier d’un écran à l’autre.
          </p>
          <p>
            Les prix sont indiqués toutes taxes comprises, hors frais de livraison annoncés avant la validation
            du paiement. Ils peuvent changer à tout moment, mais la commande est facturée au prix affiché au
            moment où elle est validée.
          </p>
          <p>
            Si le prix d’un article de votre panier change entre deux visites, le panier vous le signale avant
            toute validation.
          </p>
        </>
      ),
    },
    {
      id: 'commande',
      title: 'Commande',
      body: (
        <>
          <p>
            La commande est formée lorsque vous validez le paiement, après avoir relu le récapitulatif. Un
            numéro vous est alors communiqué, ainsi qu’une confirmation par e-mail.
          </p>
          <p>
            Nous nous réservons le droit de refuser une commande en cas de rupture, d’adresse manifestement
            inexploitable ou de litige antérieur non réglé. Le cas échéant, les sommes versées sont restituées.
          </p>
        </>
      ),
    },
    {
      id: 'paiement',
      title: 'Paiement',
      body: (
        <p>
          Les moyens acceptés sont présentés à l’étape du paiement. Aucune coordonnée bancaire n’est conservée
          par la maison : les règlements par carte s’effectuent sur la page sécurisée de l’établissement
          financier. Le détail figure dans{' '}
          <Link to={`${ROUTES.help}#paiement`} className="text-[#111113] underline underline-offset-4">
            la page d’aide
          </Link>
          .
        </p>
      ),
    },
    {
      id: 'livraison',
      title: 'Livraison',
      body: (
        <>
          <p>
            La livraison est offerte dès {formatPrice(CART.freeShippingFrom)} d’achat, sur les modes ordinaires ;
            les modes express restent facturés quel que soit le montant.
          </p>
          <p>
            Les délais sont donnés en jours ouvrés et courent à compter de la confirmation de la commande. Ils
            sont indicatifs : un retard de transport n’ouvre pas droit à annulation, sauf dépassement manifeste.
          </p>
          <p>
            Il vous appartient de vérifier l’état du colis à la remise et de signaler toute avarie sans délai.
          </p>
        </>
      ),
    },
    {
      id: 'retractation',
      title: 'Rétractation',
      body: (
        <>
          <p>
            Vous disposez de {SHOP.returnDays} jours après réception pour renoncer à votre achat, sans avoir à
            vous justifier. L’article doit être retourné complet, dans son emballage d’origine.
          </p>
          <p>
            <span className="text-[#111113]">Exception :</span> un produit scellé descellé après livraison ne
            peut être repris pour des raisons d’hygiène. C’est le cas des parfums et des soins dont le cellophane
            a été ouvert.
          </p>
          <p>
            Le remboursement intervient après réception du retour, par le moyen utilisé pour le paiement.
          </p>
        </>
      ),
    },
    {
      id: 'garanties',
      title: 'Garanties',
      body: (
        <p>
          Les produits bénéficient des garanties légales applicables, notamment contre les défauts de conformité
          et les vices cachés. Un produit non conforme à sa description est repris à nos frais.
        </p>
      ),
    },
    {
      id: 'fidelite',
      title: 'Programme de fidélité',
      body: (
        <p>
          L’adhésion est gratuite et sans engagement. Les points sont acquis sur le montant réellement payé, à
          raison d’un point par tranche de {formatPrice(CART.pointsPerUnit)}. Une commande annulée ou remboursée
          n’en rapporte aucun. Les points n’ont pas de valeur monétaire et ne peuvent être ni cédés ni échangés
          contre des espèces. La maison peut faire évoluer les paliers et les avantages, en informant les membres
          avant l’entrée en vigueur.
        </p>
      ),
    },
    {
      id: 'litiges',
      title: 'Droit applicable et litiges',
      body: (
        <>
          <p>
            Les présentes conditions sont soumises au droit{' '}
            {SHOP.legal.companyName ? 'ivoirien' : <ToFill what="Droit applicable" />}.
          </p>
          <p>
            En cas de différend, nous vous invitons à nous écrire d’abord : la plupart se règlent en quelques
            échanges. À défaut d’accord, les juridictions compétentes peuvent être saisies.
          </p>
        </>
      ),
    },
  ]

  return (
    <EditorialPage
      title={PAGE.title}
      description={PAGE.description}
      path={PAGE.path}
      sections={sections}
      intro={
        <p>
          Ce que nous nous engageons à faire, et ce que vous acceptez en commandant. Les montants et délais cités
          sont ceux pratiqués aujourd’hui sur le site.
        </p>
      }
    />
  )
}
