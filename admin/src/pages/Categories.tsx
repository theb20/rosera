import { useState, type FormEvent } from 'react'
import { CATEGORIES, PRODUCTS, slugify, type CategoryDef } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { BTN, BTN_GHOST, INPUT, MUTED } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

export default function Categories() {
  const config = useAdminConfig<CategoryDef[]>('catalog-categories', CATEGORIES)
  const categories = config.value
  const [categoryDraft, setCategoryDraft] = useState({ id: '', label: '', tagline: '' })
  const [editingCategory, setEditingCategory] = useState<string>()
  const [subcategoryParent, setSubcategoryParent] = useState('')
  const [subcategoryLabel, setSubcategoryLabel] = useState('')
  const [editingSubcategory, setEditingSubcategory] = useState<{ categoryId: string; id: string }>()
  const [typeParent, setTypeParent] = useState('')
  const [typeSubcategory, setTypeSubcategory] = useState('')
  const [typeLabel, setTypeLabel] = useState('')
  const [editingType, setEditingType] = useState<{ categoryId: string; subcategoryId: string; id: string }>()
  const [error, setError] = useState('')

  const saveCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const label = categoryDraft.label.trim()
    const tagline = categoryDraft.tagline.trim()
    const id = editingCategory ?? slugify(categoryDraft.id.trim() || label)
    if (!id || !label || !tagline) {
      setError('Renseignez un identifiant, un rayon et une accroche.')
      return
    }
    if (categories.some((category) => category.id === id && category.id !== editingCategory)) {
      setError('Cet identifiant de rayon existe déjà.')
      return
    }
    const saved = await config.apply(
      (current) => editingCategory
        ? current.map((category) => category.id === editingCategory ? { ...category, label, tagline } : category)
        : [...current, { id, label, tagline, subcategories: [] }],
      editingCategory ? 'Rayon modifié.' : 'Rayon ajouté.',
    )
    if (!saved) return
    setCategoryDraft({ id: '', label: '', tagline: '' })
    setEditingCategory(undefined)
  }

  const saveSubcategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const label = subcategoryLabel.trim()
    const id = editingSubcategory?.id ?? slugify(label)
    const parent = categories.find((category) => category.id === (editingSubcategory?.categoryId ?? subcategoryParent))
    if (!parent || !label || !id) {
      setError('Choisissez un rayon et renseignez le nom du sous-rayon.')
      return
    }
    if (parent.subcategories.some((subcategory) => subcategory.id === id && subcategory.id !== editingSubcategory?.id)) {
      setError('Ce sous-rayon existe déjà dans le rayon choisi.')
      return
    }
    const saved = await config.apply(
      (current) => current.map((category) => category.id !== parent.id ? category : {
        ...category,
        subcategories: editingSubcategory
          ? category.subcategories.map((subcategory) => subcategory.id === id ? { ...subcategory, label } : subcategory)
          : [...category.subcategories, { id, label, types: [] }],
      }),
      editingSubcategory ? 'Sous-rayon modifié.' : 'Sous-rayon ajouté.',
    )
    if (!saved) return
    setSubcategoryLabel('')
    setSubcategoryParent('')
    setEditingSubcategory(undefined)
  }

  const saveType = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const label = typeLabel.trim()
    const categoryId = editingType?.categoryId ?? typeParent
    const subcategoryId = editingType?.subcategoryId ?? typeSubcategory
    const id = editingType?.id ?? slugify(label)
    const parent = categories.find((category) => category.id === categoryId)
    const subcategory = parent?.subcategories.find((item) => item.id === subcategoryId)
    if (!subcategory || !label || !id) {
      setError('Choisissez un sous-rayon et renseignez le type.')
      return
    }
    if (subcategory.types.some((type) => type.id === id && type.id !== editingType?.id)) {
      setError('Ce type existe déjà dans le sous-rayon choisi.')
      return
    }
    const saved = await config.apply(
      (current) => current.map((category) => category.id !== categoryId ? category : {
        ...category,
        subcategories: category.subcategories.map((item) => item.id !== subcategoryId ? item : {
          ...item,
          types: editingType
            ? item.types.map((type) => type.id === id ? { ...type, label } : type)
            : [...item.types, { id, label }],
        }),
      }),
      editingType ? 'Type modifié.' : 'Type ajouté.',
    )
    if (!saved) return
    setTypeLabel('')
    setTypeParent('')
    setTypeSubcategory('')
    setEditingType(undefined)
  }

  const deleteCategory = (categoryId: string) => {
    const used = PRODUCTS.some((product) => product.category === categoryId)
    if (used) {
      setError('Ce rayon contient des produits; réaffectez-les avant de le supprimer.')
      return
    }
    if (!window.confirm('Supprimer ce rayon et toute sa structure ?')) return
    config.remove((current) => current.filter((category) => category.id !== categoryId), 'Rayon supprimé et structure enregistrée.')
  }

  const deleteSubcategory = (categoryId: string, subcategoryId: string) => {
    const used = PRODUCTS.some((product) => product.category === categoryId && product.subcategory === subcategoryId)
    if (used) {
      setError('Ce sous-rayon contient des produits; réaffectez-les avant de le supprimer.')
      return
    }
    if (!window.confirm('Supprimer ce sous-rayon et ses types ?')) return
    config.remove((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      subcategories: category.subcategories.filter((subcategory) => subcategory.id !== subcategoryId),
    }), 'Sous-rayon supprimé et structure enregistrée.')
  }

  const deleteType = (categoryId: string, subcategoryId: string, typeId: string) => {
    const used = PRODUCTS.some((product) => product.category === categoryId && product.subcategory === subcategoryId && product.type === typeId)
    if (used) {
      setError('Ce type est utilisé par des produits; réaffectez-les avant de le supprimer.')
      return
    }
    config.remove((current) => current.map((category) => category.id !== categoryId ? category : {
      ...category,
      subcategories: category.subcategories.map((subcategory) => subcategory.id !== subcategoryId ? subcategory : {
        ...subcategory,
        types: subcategory.types.filter((type) => type.id !== typeId),
      }),
    }), 'Type supprimé et structure enregistrée.')
  }

  return (
    <>
      <PageHeader title="Catégories" subtitle={`${categories.length} rayons et ${categories.reduce((count, category) => count + category.subcategories.length, 0)} sous-rayons.`} />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {(config.error || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}
      <p className={`${MUTED} mb-4`}>Chaque ajout, modification ou suppression est enregistré immédiatement.</p>

      <div className="grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <Card title={editingCategory ? 'Modifier le rayon' : 'Créer un rayon'}>
          <form onSubmit={saveCategory} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Identifiant
              <input disabled={Boolean(editingCategory) || config.loading || config.saving} value={categoryDraft.id} placeholder="Laisser vide pour générer depuis le nom" onChange={(event) => setCategoryDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Nom du rayon
              <input required disabled={config.loading || config.saving} value={categoryDraft.label} onChange={(event) => setCategoryDraft((value) => ({ ...value, label: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Accroche
              <input required disabled={config.loading || config.saving} value={categoryDraft.tagline} onChange={(event) => setCategoryDraft((value) => ({ ...value, tagline: event.target.value }))} className={INPUT} />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={config.loading || config.saving} className={`${BTN} disabled:opacity-50`}>{config.saving ? 'Enregistrement…' : editingCategory ? 'Enregistrer le rayon' : 'Ajouter le rayon'}</button>
              {editingCategory && <button type="button" disabled={config.saving} className={BTN_GHOST} onClick={() => { setEditingCategory(undefined); setCategoryDraft({ id: '', label: '', tagline: '' }) }}>Annuler</button>}
            </div>
          </form>
        </Card>
        <Card title={editingSubcategory ? 'Modifier le sous-rayon' : 'Créer un sous-rayon'}>
          <form onSubmit={saveSubcategory} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Rayon
              <select required disabled={Boolean(editingSubcategory)} value={editingSubcategory?.categoryId ?? subcategoryParent} onChange={(event) => setSubcategoryParent(event.target.value)} className={INPUT}>
                <option value="">Choisir un rayon</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Nom
              <input required value={subcategoryLabel} onChange={(event) => setSubcategoryLabel(event.target.value)} className={INPUT} />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={config.loading || config.saving} className={`${BTN} disabled:opacity-50`}>{config.saving ? 'Enregistrement…' : editingSubcategory ? 'Enregistrer le sous-rayon' : 'Ajouter le sous-rayon'}</button>
              {editingSubcategory && <button type="button" disabled={config.saving} className={BTN_GHOST} onClick={() => { setEditingSubcategory(undefined); setSubcategoryLabel(''); setSubcategoryParent('') }}>Annuler</button>}
            </div>
          </form>
        </Card>
        <Card title={editingType ? 'Modifier le type' : 'Créer un type'}>
          <form onSubmit={saveType} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Rayon
              <select required disabled={Boolean(editingType)} value={editingType?.categoryId ?? typeParent} onChange={(event) => { setTypeParent(event.target.value); setTypeSubcategory('') }} className={INPUT}>
                <option value="">Choisir un rayon</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Sous-rayon
              <select required disabled={Boolean(editingType)} value={editingType?.subcategoryId ?? typeSubcategory} onChange={(event) => setTypeSubcategory(event.target.value)} className={INPUT}>
                <option value="">Choisir un sous-rayon</option>{categories.find((category) => category.id === (editingType?.categoryId ?? typeParent))?.subcategories.map((subcategory) => <option key={subcategory.id} value={subcategory.id}>{subcategory.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Nom du type
              <input required value={typeLabel} onChange={(event) => setTypeLabel(event.target.value)} className={INPUT} />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={config.loading || config.saving} className={`${BTN} disabled:opacity-50`}>{config.saving ? 'Enregistrement…' : editingType ? 'Enregistrer le type' : 'Ajouter le type'}</button>
              {editingType && <button type="button" disabled={config.saving} className={BTN_GHOST} onClick={() => { setEditingType(undefined); setTypeLabel(''); setTypeParent(''); setTypeSubcategory('') }}>Annuler</button>}
            </div>
          </form>
        </Card>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        {categories.map((category) => {
          const count = PRODUCTS.filter((product) => product.category === category.id).length
          return (
            <Card key={category.id} title={category.label} subtitle={category.tagline} action={<span className="text-[12px] text-ardoise">{count} produit(s) · {category.id}</span>}>
              <div className="mb-4 flex gap-3 text-[13px]">
                <button type="button" className="underline" onClick={() => { setEditingCategory(category.id); setCategoryDraft({ id: category.id, label: category.label, tagline: category.tagline }) }}>Modifier</button>
                <button type="button" disabled={config.loading || config.saving} className="underline text-[#8c1d18] disabled:opacity-50" onClick={() => deleteCategory(category.id)}>Supprimer</button>
              </div>
              {category.subcategories.length === 0 && <p className={MUTED}>Aucun sous-rayon.</p>}
              <ul className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
                {category.subcategories.map((subcategory) => {
                  const subCount = PRODUCTS.filter((product) => product.category === category.id && product.subcategory === subcategory.id).length
                  return (
                    <li key={subcategory.id} className="rounded border border-filet p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[13px] font-medium">{subcategory.label} <span className="text-ardoise">({subCount})</span></p>
                        <div className="flex gap-3 text-[12px]">
                          <button type="button" className="underline" onClick={() => { setEditingSubcategory({ categoryId: category.id, id: subcategory.id }); setSubcategoryParent(category.id); setSubcategoryLabel(subcategory.label) }}>Modifier</button>
                          <button type="button" disabled={config.loading || config.saving} className="underline text-[#8c1d18] disabled:opacity-50" onClick={() => deleteSubcategory(category.id, subcategory.id)}>Supprimer</button>
                        </div>
                      </div>
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {subcategory.types.map((type) => (
                          <li key={type.id} className="flex items-center gap-2 rounded bg-fond px-2 py-1 text-[12px]">
                            {type.label}
                            <button type="button" aria-label={`Modifier ${type.label}`} className="underline" onClick={() => { setEditingType({ categoryId: category.id, subcategoryId: subcategory.id, id: type.id }); setTypeParent(category.id); setTypeSubcategory(subcategory.id); setTypeLabel(type.label) }}>Modifier</button>
                            <button type="button" aria-label={`Supprimer ${type.label}`} disabled={config.loading || config.saving} className="text-[#8c1d18] underline disabled:opacity-50" onClick={() => deleteType(category.id, subcategory.id, type.id)}>Supprimer</button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  )
                })}
              </ul>
            </Card>
          )
        })}
      </div>
      {config.configured && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={config.loading || config.saving}
            className={`${BTN_GHOST} disabled:opacity-50`}
            onClick={() => {
              if (window.confirm('Réinitialiser la structure des catégories aux valeurs initiales ?')) {
                void config.reset()
              }
            }}
          >
            {config.saving ? 'Réinitialisation…' : 'Réinitialiser la structure'}
          </button>
        </div>
      )}
    </>
  )
}
