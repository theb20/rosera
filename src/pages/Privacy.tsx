import { Link } from 'react-router-dom'
import ConsentButton from '../components/ConsentButton'
import EditorialPage, { Bullets, type Section } from '../components/editorial/EditorialPage'
import ToFill from '../components/editorial/ToFill'
import { SHOP } from '../config'
import { ROUTES } from '../routes'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.privacy

/**
 * Politique de confidentialité.
 *
 * Elle décrit ce que le site fait réellement, et rien d’autre. Les modèles
 * que l’on trouve en ligne annoncent des traceurs publicitaires, un partage
 * avec des régies et des profils de ciblage : les recopier reviendrait à
 * déclarer des traitements inexistants, ce qui dessert la maison autant que
 * la cliente.
 *
 * Les sections portent les ancres attendues par le pied de page : #cookies,
 * #publicite, #recommandations.
 */
export default function Privacy() {
  const sections: Section[] = [
    {
      id: 'collecte',
      title: 'Ce que nous recueillons',
      body: (
        <>
          <p>Uniquement ce qui sert à vous livrer et à vous répondre :</p>
          <Bullets
            items={[
              'Vos coordonnées — nom, e-mail, téléphone, adresse de livraison et repère de quartier.',
              'Vos commandes — articles, montants, mode de livraison et moyen de paiement choisi. Le suivi invité vérifie le numéro de commande avec l’e-mail ou le téléphone associé, sans afficher l’adresse de livraison.',
              'Vos préférences — favoris, adhésion au programme de fidélité, choix d’être prévenue par e-mail ou par SMS.',
              'Les demandes envoyées au service client — nom, e-mail, numéro de commande facultatif, sujet et message, conservés dans le back-office pour traitement.',
              'Les demandes de retour — numéro de commande, motif et précisions transmis au back-office pour examen.',
            ]}
          />
          <p>
            Nous ne recueillons ni date de naissance, ni genre, ni profession, sauf la date d’anniversaire si vous
            la donnez vous-même en rejoignant le programme de fidélité.
          </p>
          <p>
            <span className="text-[#111113]">Nous ne conservons aucune coordonnée bancaire.</span> Les règlements
            par carte se font sur la page sécurisée de l’établissement financier.
          </p>
        </>
      ),
    },
    {
      id: 'usage',
      title: 'Ce que nous en faisons',
      body: (
        <>
          <Bullets
            items={[
              <>
                <span className="text-[#111113]">Préparer et livrer</span> — nom, téléphone et adresse sont
                communiqués au livreur chargé de votre commande.
              </>,
              <>
                <span className="text-[#111113]">Vous écrire</span> — confirmation de commande et suivi, puis
                nouveautés et ventes privées si vous l’avez demandé.
              </>,
              <>
                <span className="text-[#111113]">Traiter vos demandes</span> — le service client consulte le
                message et l’adresse que vous avez fournis; aucune réponse automatique par e-mail n’est activée.
              </>,
              <>
                <span className="text-[#111113]">Tenir la comptabilité</span> — les éléments d’une commande payée
                sont conservés le temps imposé par la loi.
              </>,
            ]}
          />
          <p>
            Vos informations ne sont ni vendues, ni louées, ni transmises à des fins publicitaires.
          </p>
        </>
      ),
    },
    {
      id: 'cookies',
      title: 'Cookies et stockage',
      body: (
        <>
          <p>
            Ce site n’utilise aucun cookie publicitaire. Un seul traceur tiers peut être déposé,
            celui de Google Analytics, et uniquement si vous avez accepté la mesure d’audience :
            refusée, elle n’est ni collectée ni envoyée, et le script n’est même pas chargé. Vous
            pouvez revenir sur ce choix à tout moment depuis le bandeau de confidentialité. Le site
            garde par ailleurs quelques informations dans votre navigateur, pour fonctionner :
          </p>
          <Bullets
            items={[
              'Votre panier et les options choisies, pour les retrouver à votre retour.',
              'Vos favoris et les fiches consultées récemment.',
              'Vos coordonnées, si vous avez demandé à les conserver pour vos prochaines commandes.',
              'Si votre panier contient des articles, un instantané anonyme de leurs références et quantités est aussi envoyé au serveur pour repérer les paniers inactifs. Il ne contient ni coordonnées ni prix; il est supprimé si le panier non commandé est vidé et dans les 90 jours suivant sa dernière activité.',
            ]}
          />
          <p>
            Les autres éléments de cette liste restent dans votre navigateur. Vous pouvez les effacer depuis{' '}
            <Link to={`${ROUTES.account}?onglet=preferences`} className="text-[#111113] underline underline-offset-4">
              vos préférences
            </Link>
            , ou en vidant les données de site dans votre navigateur.
          </p>
          {/* Un choix qu’on ne peut pas revenir modifier n’est pas un choix :
              le bouton rouvre la fenêtre, réglée sur vos réponses actuelles. */}
          <ConsentButton />
        </>
      ),
    },
    {
      id: 'publicite',
      title: 'Publicité',
      body: (
        <>
          <p>
            Nous ne diffusons pas de publicité ciblée et ne partageons pas vos informations avec des régies
            publicitaires. Il n’y a donc aucun réglage de ciblage à vous proposer : il n’y a pas de ciblage.
          </p>
          <p>
            Nos e-mails ne contiennent pas de pixel de mesure d’ouverture. Chacun porte un lien de désinscription,
            qui vaut immédiatement.
          </p>
        </>
      ),
    },
    {
      id: 'recommandations',
      title: 'Recommandations de produits',
      body: (
        <>
          <p>
            Les suggestions affichées dans votre panier et sur les fiches produits reposent sur deux choses
            seulement : le rayon des articles que vous regardez, et leur note moyenne. Aucun profil n’est
            constitué, aucune donnée n’est envoyée ailleurs pour les calculer.
          </p>
          <p>
            Les fiches « récemment consultées » viennent de votre propre navigateur et s’effacent avec lui.
          </p>
        </>
      ),
    },
    {
      id: 'droits',
      title: 'Vos droits',
      body: (
        <>
          <p>
            Vous pouvez consulter, corriger ou faire supprimer vos informations à tout moment. La page{' '}
            <Link to={`${ROUTES.account}?onglet=preferences`} className="text-[#111113] underline underline-offset-4">
              Mes préférences
            </Link>{' '}
            permet de le faire vous-même, immédiatement.
          </p>
          <p>
            Pour toute demande qui ne s’y règle pas, écrivez-nous :{' '}
            {SHOP.contact.email ?? <ToFill what="Adresse e-mail pour l’exercice des droits" />}.
          </p>
          <p>
            Une commande payée laisse des traces comptables que la loi nous impose de garder, même après la
            suppression du compte. Elles ne servent qu’à cela.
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
          Ce texte décrit ce que ce site fait réellement de vos informations. Il ne décrit rien d’autre : s’il
          n’est pas écrit ici, nous ne le faisons pas.
        </p>
      }
    />
  )
}
