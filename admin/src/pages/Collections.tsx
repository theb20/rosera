import { useEffect, useState, type FormEvent } from 'react'
import { COLLECTIONS, type Collection } from '../domain/data/collections'
import { CATEGORIES, type CategoryDef, type Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'
import { fetchAdminProducts } from '../lib/api'

const EMPTY: Collection = {
  id: '',
  index: '',
  name: '',
  tagline: '',
  text: '',
  image: '',
  category: 'soin',
  notes: [],
  year: String(new Date().getFullYear()),
}

export default function CollectionsPage() {
  const config = useAdminConfig<Collection[]>('collections', COLLECTIONS)
  const categoryConfig = useAdminConfig<CategoryDef[]>('catalog-categories', CATEGORIES)
  const [draft, setDraft] = useState<Collection>(EMPTY)
  const [notesText, setNotesText] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [productsError, setProductsError] = useState('')
  const collections = config.value

  useEffect(() => {
    let active = true
    fetchAdminProducts()
      .then((result) => {
        if (active) setProducts(result.items)
      })
      .catch((cause: unknown) => {
        if (active) setProductsError(cause instanceof Error ? cause.message : 'Le catalogue n’a pas pu être chargé.')
      })
    return () => { active = false }
  }, [])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const item = {
      ...draft,
      id: draft.id.trim(),
      index: draft.index.trim(),
      name: draft.name.trim(),
      tagline: draft.tagline.trim(),
      text: draft.text.trim(),
      image: draft.image.trim(),
      notes: notesText.split(',').map((note) => note.trim()).filter(Boolean),
      year: draft.year.trim(),
    }
    if (!item.id || !item.name || !item.tagline || !item.text || !item.image || !item.year || item.notes.length === 0) {
      setError('Renseignez l’identifiant, le nom, l’accroche, le texte, le visuel, l’année et au moins une note.')
      return
    }
    if (collections.some((collection) => collection.id === item.id && collection.id !== editingId)) {
      setError('Cet identifiant de collection existe déjà.')
      return
    }
    config.setValue((current) => editingId
      ? current.map((collection) => collection.id === editingId ? item : collection)
      : [...current, item])
    setEditingId(undefined)
    setDraft(EMPTY)
    setNotesText('')
  }

  const edit = (collection: Collection) => {
    setEditingId(collection.id)
    setDraft({ ...collection, notes: [...collection.notes] })
    setNotesText(collection.notes.join(', '))
  }

  return (
    <>
      <PageHeader title="Collections" subtitle={`${collections.length} sélections mises en avant sur le site.`} />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {(config.error || categoryConfig.error || productsError || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || categoryConfig.error || productsError || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}

      <div className="grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title={editingId ? 'Modifier la collection' : 'Créer une collection'} subtitle={config.configured ? 'Configuration persistée sur le serveur.' : 'Valeurs initiales du projet; enregistrez-les pour les gérer depuis la base.'}>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[12px]">Identifiant
                <input required disabled={Boolean(editingId)} value={draft.id} onChange={(event) => setDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1 text-[12px]">Numéro
                <input required value={draft.index} onChange={(event) => setDraft((value) => ({ ...value, index: event.target.value }))} className={INPUT} />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-[12px]">Nom
              <input required value={draft.name} onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Accroche
              <input required value={draft.tagline} onChange={(event) => setDraft((value) => ({ ...value, tagline: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Texte
              <textarea required rows={3} value={draft.text} onChange={(event) => setDraft((value) => ({ ...value, text: event.target.value }))} className={`${INPUT} h-auto py-2`} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Visuel (URL ou chemin)
              <input required value={draft.image} onChange={(event) => setDraft((value) => ({ ...value, image: event.target.value }))} className={INPUT} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[12px]">Rayon
                <select value={draft.category} onChange={(event) => setDraft((value) => ({ ...value, category: event.target.value as Collection['category'] }))} className={INPUT}>
                  {categoryConfig.value.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[12px]">Année
                <input required value={draft.year} onChange={(event) => setDraft((value) => ({ ...value, year: event.target.value }))} className={INPUT} />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-[12px]">Notes (séparées par des virgules)
              <input required value={notesText} onChange={(event) => setNotesText(event.target.value)} className={INPUT} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={BTN}>{editingId ? 'Modifier' : 'Ajouter'}</button>
              {editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(undefined); setDraft(EMPTY); setNotesText('') }}>Annuler</button>}
              <button type="button" disabled={config.loading || config.saving} onClick={() => void config.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
                {config.saving ? 'Enregistrement…' : 'Enregistrer la liste'}
              </button>
              {config.configured && <button type="button" disabled={config.saving} onClick={() => void config.reset()} className={`${BTN_GHOST} disabled:opacity-50`}>Réinitialiser</button>}
            </div>
          </form>
        </Card>

        <Card flush title="Collections" subtitle="Le rayon associé doit exister et contenir des produits.">
          <Table caption="Collections" columns={['N°', 'Collection', 'Rayon', 'Notes', 'Actions']}>
            {collections.length === 0 ? <EmptyRow colSpan={5}>Aucune collection.</EmptyRow> : collections.map((collection) => {
              const category = categoryConfig.value.find((item) => item.id === collection.category)
              const count = products.filter((product) => product.category === collection.category).length
              return (
                <Row key={collection.id}>
                  <td className={TD}>{collection.index}</td>
                  <td className={TD}><span className="font-medium">{collection.name}</span><span className="block text-[12px] text-ardoise">{collection.tagline} · {collection.year}</span></td>
                  <td className={TD}>{!category ? <Chip tone="alerte">Rayon inconnu</Chip> : count === 0 ? <Chip tone="alerte">{category.label} · vide</Chip> : `${category.label} (${count})`}</td>
                  <td className={TD}>{collection.notes.join(' · ')}</td>
                  <td className={TD}><div className="flex gap-3">
                    <button type="button" className="underline" onClick={() => edit(collection)}>Modifier</button>
                    <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving}
                      onClick={() => config.remove((current) => current.filter((item) => item.id !== collection.id), 'Collection supprimée et liste enregistrée.')}>Supprimer</button>
                  </div></td>
                </Row>
              )
            })}
          </Table>
        </Card>
      </div>
    </>
  )
}
