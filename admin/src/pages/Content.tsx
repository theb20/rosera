import { useState, type FormEvent } from 'react'
import { APP_LINKS, EDITORIAL_LINKS, SOCIAL_LINKS } from '../domain/data/siteLinks'
import { HOME_MEDIA, SHOWCASE_MEDIA } from '../domain/data/home'
import { CATALOG_HERO } from '../domain/data/catalogHero'
import { slugify } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

type LinkKind = 'social' | 'application' | 'editorial'
interface SiteLink {
  id: string
  kind: LinkKind
  label: string
  url: string
}

const INITIAL_LINKS: SiteLink[] = [
  ...Object.entries(SOCIAL_LINKS).map(([label, url]) => ({ id: `social-${slugify(label)}`, kind: 'social' as const, label, url: url ?? '' })),
  ...Object.entries(APP_LINKS).map(([label, url]) => ({ id: `application-${slugify(label)}`, kind: 'application' as const, label, url: url ?? '' })),
  ...Object.entries(EDITORIAL_LINKS).map(([label, url]) => ({ id: `editorial-${slugify(label)}`, kind: 'editorial' as const, label, url })),
]

const KINDS: Record<LinkKind, string> = { social: 'Réseau social', application: 'Application', editorial: 'Lien éditorial' }

export default function Content() {
  const config = useAdminConfig<SiteLink[]>('content-links', INITIAL_LINKS)
  const [draft, setDraft] = useState<SiteLink>({ id: '', kind: 'editorial', label: '', url: '' })
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')
  const links = config.value
  const groups = [...new Set(links.map((link) => link.kind))]
  const missing = links.filter((link) => link.kind !== 'editorial' && !link.url).length

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const label = draft.label.trim()
    const url = draft.url.trim()
    const id = editingId ?? `${draft.kind}-${slugify(label)}`
    if (!label || !id) {
      setError('Renseignez un libellé valide.')
      return
    }
    if (url && !url.startsWith('/') && !/^https:\/\//i.test(url)) {
      setError('Une destination doit être un chemin du site ou une adresse HTTPS.')
      return
    }
    if (links.some((item) => item.id === id && item.id !== editingId)) {
      setError('Ce libellé existe déjà dans cette rubrique.')
      return
    }
    const item = { ...draft, id, label, url }
    config.setValue((current) => editingId
      ? current.map((entry) => entry.id === editingId ? item : entry)
      : [...current, item])
    setDraft({ id: '', kind: 'editorial', label: '', url: '' })
    setEditingId(undefined)
  }

  const edit = (link: SiteLink) => {
    setEditingId(link.id)
    setDraft({ ...link })
  }

  return (
    <>
      <PageHeader title="Contenu" subtitle="Gestion des liens éditoriaux, réseaux sociaux et applications." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {(config.error || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Liens gérés" value={links.length} hint={config.configured ? 'Configuration serveur' : 'Valeurs initiales du projet'} />
        <StatTile label="Comptes à renseigner" value={missing} hint="Réseaux et applications masqués si vides" />
        <StatTile label="Visuels accueil" value={HOME_MEDIA.length} hint={`${SHOWCASE_MEDIA.length} en vitrine`} />
        <StatTile label="Bandeaux de rayon" value={Object.keys(CATALOG_HERO).length} />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title={editingId ? 'Modifier le lien' : 'Ajouter un lien'}>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Rubrique
              <select value={draft.kind} onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as LinkKind }))} className={INPUT}>
                {Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Libellé
              <input required maxLength={120} value={draft.label} onChange={(event) => setDraft((current) => ({ ...current, label: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Destination
              <input placeholder="/aide#contact ou https://…" value={draft.url} onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))} className={INPUT} />
            </label>
            <div className="flex gap-2">
              <button type="submit" className={BTN}>{editingId ? 'Modifier' : 'Ajouter'}</button>
              {editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(undefined); setDraft({ id: '', kind: 'editorial', label: '', url: '' }) }}>Annuler</button>}
              <button type="button" disabled={config.loading || config.saving} onClick={() => void config.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
                {config.saving ? 'Enregistrement…' : 'Enregistrer la liste'}
              </button>
              {config.configured && <button type="button" disabled={config.saving} onClick={() => void config.reset()} className={`${BTN_GHOST} disabled:opacity-50`}>Réinitialiser</button>}
            </div>
          </form>
        </Card>

        <div className="flex flex-col gap-4">
          {groups.map((kind) => (
            <Card key={kind} flush title={KINDS[kind]} subtitle="Les destinations vides ne sont pas publiées.">
              <Table caption={KINDS[kind]} columns={['Libellé', 'Destination', 'État', 'Actions']}>
                {links.filter((link) => link.kind === kind).length === 0
                  ? <EmptyRow colSpan={4}>Aucun lien dans cette rubrique.</EmptyRow>
                  : links.filter((link) => link.kind === kind).map((link) => (
                    <Row key={link.id}>
                      <td className={TD}>{link.label}</td>
                      <td className={TD}>{link.url || 'Non renseignée'}</td>
                      <td className={TD}>{link.url ? <Chip tone="noir">Visible</Chip> : <Chip tone="alerte">Masqué</Chip>}</td>
                      <td className={TD}><div className="flex gap-3">
                        <button type="button" className="underline" onClick={() => edit(link)}>Modifier</button>
                        <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving}
                        onClick={() => config.remove((current) => current.filter((entry) => entry.id !== link.id), 'Lien supprimé et liste enregistrée.')}>Supprimer</button>
                      </div></td>
                    </Row>
                  ))}
              </Table>
            </Card>
          ))}
        </div>
      </div>

      <p className="mt-4 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les diapositives et la navigation de la page d’accueil se gèrent dans Personnalisation. Les fichiers d’images sont des chemins; aucun téléversement média n’est configuré.
      </p>
    </>
  )
}
