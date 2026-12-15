import { APP_LINKS, EDITORIAL_LINKS, SOCIAL_LINKS } from '../domain/data/siteLinks'
import { HOME_MEDIA, SHOWCASE_MEDIA } from '../domain/data/home'
import { CATALOG_HERO } from '../domain/data/catalogHero'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'

/**
 * Contenu éditorial et liens.
 *
 * L’intérêt de cet écran est de montrer les liens qui ne mènent nulle
 * part : un réseau social à `null` n’est pas affiché sur le site, et c’est
 * voulu — mais il faut pouvoir compter ceux qui restent à ouvrir.
 */
export default function Content() {
  const reseaux = Object.entries(SOCIAL_LINKS)
  const apps = Object.entries(APP_LINKS)
  const liens = Object.entries(EDITORIAL_LINKS)
  const manquants = [...reseaux, ...apps].filter(([, url]) => !url)

  return (
    <>
      <PageHeader title="Contenu" subtitle="Pages éditoriales, liens du pied de page, visuels de la vitrine." />
      <SourceNotice source="code" fichier="src/data/siteLinks.ts · src/data/home.ts · src/data/catalogHero.ts" />

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Liens éditoriaux" value={liens.length} hint="Tous ont une destination" />
        <StatTile label="Comptes à ouvrir" value={manquants.length} hint="Non affichés tant qu’ils sont vides" />
        <StatTile label="Visuels d’accueil" value={HOME_MEDIA.length} hint={`${SHOWCASE_MEDIA.length} en vitrine`} />
        <StatTile label="Bandeaux de rayon" value={Object.keys(CATALOG_HERO).length} />
      </div>

      <div className="mt-6 flex flex-col gap-4">
        <Card
          flush
          title="Réseaux et applications"
          subtitle="Une adresse vide n’est pas affichée sur le site : un lien absent vaut mieux qu’un lien qui ment."
        >
          <Table caption="Réseaux sociaux et applications" columns={['Compte', 'Adresse', 'Sur le site']}>
            {[...reseaux, ...apps].map(([nom, url]) => (
              <Row key={nom}>
                <td className={TD}>{nom}</td>
                <td className={TD}>
                  {url ? (
                    <a href={url} className="underline underline-offset-4">
                      {url}
                    </a>
                  ) : (
                    <span className={MUTED}>Non renseignée</span>
                  )}
                </td>
                <td className={TD}>{url ? <Chip tone="noir">Affiché</Chip> : <Chip>Masqué</Chip>}</td>
              </Row>
            ))}
          </Table>
        </Card>

        <Card flush title="Liens éditoriaux" subtitle="Chaque libellé du pied de page et sa destination.">
          <Table caption="Liens éditoriaux" columns={['Libellé', 'Destination']}>
            {liens.map(([label, to]) => (
              <Row key={label}>
                <td className={TD}>{label}</td>
                <td className={TD}>
                  <a href={`http://localhost:5173${to}`} className="underline underline-offset-4">
                    {to}
                  </a>
                </td>
              </Row>
            ))}
          </Table>
        </Card>

        <Card flush title="Visuels de la vitrine" subtitle="Fichiers servis par la page d’accueil.">
          <Table caption="Visuels de la page d’accueil" columns={['Fichier', 'Nature']}>
            {HOME_MEDIA.map((m) => (
              <Row key={m.src}>
                <td className={TD}>
                  <code className="text-[12px]">{m.src}</code>
                </td>
                <td className={TD}>{m.type === 'video' ? 'Vidéo' : 'Image'}</td>
              </Row>
            ))}
          </Table>
        </Card>
      </div>

      {/*
        Signalement, pas décoration : ces fichiers portent les marques
        d’autres maisons et ne peuvent pas partir en ligne.
      */}
      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Visuels provisoires.</strong> Les fichiers de{' '}
          <code className="rounded bg-fond px-1.5 py-0.5 text-[12px] text-encre">public/imgs/</code> montrent des
          produits d’autres maisons — Maison Francis Kurkdjian, The Ordinary, Rituals, L’Oréal. Ils tiennent la place
          en attendant vos photos ; ils ne doivent pas être mis en ligne.
        </p>
      </div>
    </>
  )
}
