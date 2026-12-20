import { Link } from 'react-router-dom'
import EditorialPage, { type Section } from '../components/editorial/EditorialPage'
import { SHOP } from '../config'
import { ROUTES } from '../routes'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.about

/**
 * À propos, et ce que le pied de page y range : engagements, recrutement,
 * presse.
 *
 * Trois sections plutôt que trois pages. Une maison de cette taille n’a ni
 * service de presse ni plan de recrutement permanent : trois pages séparées
 * seraient trois pages vides, et une page vide dit quelque chose de pire
 * qu’un paragraphe honnête.
 *
 * ⚠️ Le récit de la maison — qui l’a fondée, quand, pourquoi — ne peut pas
 * être écrit d’ici. Les paragraphes ci-dessous disent ce que le site montre
 * déjà et rien de plus. Remplacez-les par votre histoire.
 */
export default function About() {
  const sections: Section[] = [
    {
      id: 'maison',
      title: 'La maison',
      body: (
        <>
          <p>
            {SHOP.name} est une parfumerie installée à Abidjan. Nous réunissons des parfums, des soins et des
            objets choisis un par un, et nous les expédions en Côte d’Ivoire.
          </p>
          <p>
            Nous ne vendons que ce que nous aurions envie de porter. C’est une contrainte avant d’être une
            promesse : elle nous interdit beaucoup de choses qui se vendraient bien.
          </p>
        </>
      ),
    },
    {
      id: 'engagements',
      title: 'Nos engagements',
      body: (
        <>
          <p>
            <span className="text-[#111113]">Ce que nous affichons est ce que nous pratiquons.</span> Les prix
            sont toutes taxes comprises, les frais de livraison annoncés avant le paiement, et aucun montant
            n’apparaît au dernier moment.
          </p>
          <p>
            <span className="text-[#111113]">Les avis ne sont ni achetés ni filtrés.</span> Seuls sont retirés les
            propos injurieux et les contenus sans rapport avec le produit.
          </p>
          <p>
            <span className="text-[#111113]">Vos informations ne sont pas une marchandise.</span> Elles servent à
            livrer vos commandes et à vous écrire si vous l’avez demandé. Elles ne sont ni vendues ni cédées à des
            fins publicitaires — c’est détaillé dans{' '}
            <Link to={ROUTES.privacy} className="text-[#111113] underline underline-offset-4">
              notre politique de confidentialité
            </Link>
            .
          </p>
          <p>
            Nos emballages sont réduits au nécessaire et nos envois groupés quand plusieurs articles partent à la
            même adresse.
          </p>
        </>
      ),
    },
    {
      id: 'recrutement',
      title: 'Nous rejoindre',
      body: (
        <>
          <p>
            Nous recrutons rarement, et toujours pour un poste précis. Les ouvertures sont annoncées sur cette
            page et sur nos comptes.
          </p>
          <p>
            Les candidatures spontanées sont lues. Dites-nous ce que vous savez faire et ce qui vous attire chez
            nous — un CV sans un mot n’apprend rien.
          </p>
        </>
      ),
    },
    {
      id: 'presse',
      title: 'Presse',
      body: (
        <>
          <p>
            Journalistes, créateurs de contenu : écrivez-nous en précisant votre support, votre sujet et votre
            échéance. Nous fournissons visuels et informations produit.
          </p>
          <p>
            Nous ne pratiquons pas l’envoi de produits contre publication, et nous demandons que tout article
            rédigé à la suite d’un envoi le mentionne.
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
      intro={<p>{SHOP.slogan}</p>}
      sections={sections}
    />
  )
}
