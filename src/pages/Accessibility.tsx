import EditorialPage, { Bullets } from '../components/editorial/EditorialPage'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.accessibility

/**
 * Déclaration d’accessibilité.
 *
 * Elle énumère ce qui a réellement été fait, et dit ce qui reste à faire.
 * Une déclaration qui se contenterait d’annoncer « site accessible » serait
 * démentie par la première personne qui s’y heurte ; celle-ci est vérifiable
 * ligne à ligne.
 */
export default function Accessibility() {
  return (
    <EditorialPage
      title={PAGE.title}
      description={PAGE.description}
      path={PAGE.path}
      intro={
        <p>
          Un site de vente doit pouvoir être utilisé au clavier, à la voix, en gros caractères et sans souris.
          Voici où nous en sommes, sans embellir.
        </p>
      }
      sections={[
        {
          id: 'fait',
          title: 'Ce qui est en place',
          body: (
            <Bullets
              items={[
                'Toute la navigation et tout le parcours d’achat se font au clavier, avec un repère de focus visible en permanence.',
                'Un lien « Aller au contenu » apparaît à la première tabulation, pour éviter de traverser la navigation à chaque page.',
                'Les messages d’erreur des formulaires sont rattachés à leur champ et annoncés, jamais signalés par la seule couleur.',
                'Les images décoratives sont masquées aux lecteurs d’écran ; les visuels porteurs d’information ont une description.',
                'Les animations sont supprimées ou réduites si votre système demande moins de mouvement.',
                'Les zones tactiles des boutons et des liens font au moins 44 pixels de côté.',
                'Les panneaux et fenêtres retiennent le focus et se ferment par la touche Échap.',
              ]}
            />
          ),
        },
        {
          id: 'reste',
          title: 'Ce qui reste à faire',
          body: (
            <>
              <Bullets
                items={[
                  'Aucun audit par un organisme extérieur n’a encore été mené : ce qui précède a été vérifié par nos soins.',
                  'Certaines photographies de produits n’ont pas encore de description détaillée.',
                  'Le contraste de quelques textes secondaires sur fond clair reste à reprendre.',
                ]}
              />
              <p>
                Si vous rencontrez un obstacle, dites-le-nous : c’est le signalement qui fait avancer cette liste
                plus vite que nos propres relectures.
              </p>
            </>
          ),
        },
      ]}
    />
  )
}
