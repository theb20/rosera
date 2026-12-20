import EditorialPage, { Facts, type Section } from '../components/editorial/EditorialPage'
import ToFill from '../components/editorial/ToFill'
import { SHOP } from '../config'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.legal

/**
 * Mentions légales.
 *
 * ⚠️ Les éléments d’identité — raison sociale, registre du commerce, siège,
 * directeur de la publication, hébergeur — viennent de `SHOP.legal` et sont
 * vides. Ils s’affichent alors comme manquants, explicitement.
 *
 * Aucun de ces éléments ne doit être inventé, même provisoirement. Un numéro
 * de registre du commerce est vérifiable en une requête, et une mention
 * fausse engage la maison bien plus qu’une mention absente.
 */
export default function Legal() {
  const { legal } = SHOP

  const sections: Section[] = [
    {
      id: 'editeur',
      title: 'Éditeur du site',
      body: (
        <Facts
          rows={[
            ['Dénomination', legal.companyName ?? <ToFill what="Raison sociale" />],
            ['Forme juridique', legal.form ?? <ToFill what="Forme juridique" />],
            ['Capital social', legal.capital ?? <ToFill what="Capital social" />],
            ['Registre du commerce', legal.registration ?? <ToFill what="Numéro RCCM" />],
            ['Identifiant fiscal', legal.taxId ?? <ToFill what="Numéro de compte contribuable" />],
            ['Siège social', SHOP.contact.address ?? <ToFill what="Adresse du siège" />],
            ['Directeur de la publication', legal.publisher ?? <ToFill what="Nom du directeur de publication" />],
            ['Contact', SHOP.contact.email ?? <ToFill what="Adresse e-mail de contact" />],
          ]}
        />
      ),
    },
    {
      id: 'hebergeur',
      title: 'Hébergement',
      body: (
        <Facts rows={[['Hébergeur', legal.host ?? <ToFill what="Nom et adresse de l’hébergeur" />]]} />
      ),
    },
    {
      id: 'propriete',
      title: 'Propriété intellectuelle',
      body: (
        <>
          <p>
            Le nom {SHOP.name}, son logo, les textes et la présentation de ce site en sont la propriété. Leur
            reproduction, même partielle, suppose une autorisation écrite.
          </p>
          <p>
            Les marques des produits vendus appartiennent à leurs maisons respectives. Leur présence ici n’emporte
            aucun partenariat ni représentation, sauf mention contraire sur la fiche produit.
          </p>
          <p>
            Vous estimez qu’un contenu porte atteinte à vos droits ? Écrivez-nous en identifiant la page, le
            contenu en cause et le droit invoqué. Nous retirons sans délai tout contenu manifestement illicite.
          </p>
        </>
      ),
    },
    {
      id: 'services-numeriques',
      title: 'Signalement de contenus et modération',
      body: (
        <>
          <p>
            Les avis publiés émanent de clientes ayant acheté le produit. Ils ne sont ni rémunérés ni sollicités
            contre avantage. Nous ne retirons un avis que s’il contient des propos injurieux, des données
            personnelles ou des éléments étrangers au produit.
          </p>
          <p>
            Tout signalement est examiné et son auteur informé de la décision prise, avec sa motivation. Une
            décision de retrait peut être contestée en nous répondant.
          </p>
          <p>
            Le classement des produits au catalogue repose sur la disponibilité, la nouveauté et les ventes
            récentes. Aucun placement n’est vendu.
          </p>
        </>
      ),
    },
    {
      id: 'ia',
      title: 'Recours à l’intelligence artificielle',
      body: (
        <>
          <p>
            Aucun descriptif de produit, aucun avis et aucune photographie publiés sur ce site ne sont générés
            automatiquement et présentés comme humains.
          </p>
          <p>
            Si des outils d’assistance interviennent dans la rédaction ou la traduction de contenus éditoriaux,
            ces contenus sont relus et validés par une personne avant publication, qui en répond.
          </p>
          <p>Aucun contenu transmis par une cliente n’est utilisé pour entraîner un modèle.</p>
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
    />
  )
}
