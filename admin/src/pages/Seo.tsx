import { useEffect, useState, type FormEvent } from 'react'
import { adminApi, fetchAdminProducts } from '../lib/api'
import { PRODUCTS, replaceProducts, type Product } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { BTN, FOCUS, INPUT, MUTED } from '../ui/tokens'

export default function Seo() {
  const [products, setProducts] = useState<Product[]>(PRODUCTS)
  const [productId, setProductId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    fetchAdminProducts()
      .then(({ items }) => {
        setProducts(items)
        replaceProducts(items)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Le catalogue n’a pas pu être chargé.'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const product = products.find((entry) => entry.id === productId)
    setTitle(product?.seoTitle ?? '')
    setDescription(product?.seoDescription ?? '')
  }, [productId, products])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const product = products.find((entry) => entry.id === productId)
    if (!product) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await adminApi<Product>(`/v1/catalog/products/${encodeURIComponent(product.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...product,
          seoTitle: title.trim(),
          seoDescription: description.trim(),
        }),
      })
      const next = products.map((entry) => entry.id === updated.id ? updated : entry)
      setProducts(next)
      replaceProducts(next)
      setNotice('Métadonnées enregistrées. La fiche publique utilisera ces valeurs.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les métadonnées n’ont pas pu être enregistrées.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="SEO" subtitle="Métadonnées enregistrées avec le produit et utilisées sur sa fiche publique." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/products · SQLite" />
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <Card title="Métadonnées produit" subtitle="Laissez un champ vide pour reprendre le titre ou la description du catalogue.">
        <form onSubmit={save} className="flex flex-col gap-4 p-5">
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Produit
            <select required disabled={loading} value={productId} onChange={(event) => setProductId(event.target.value)} className={INPUT}>
              <option value="">Choisir un produit</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.brand}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Titre SEO
            <input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} className={INPUT} />
            <span className={MUTED}>{title.length}/120 caractères</span>
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] text-encre">
            Description SEO
            <textarea maxLength={160} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} className={`${INPUT} resize-y`} />
            <span className={MUTED}>{description.length}/160 caractères</span>
          </label>
          <p className={MUTED}>L’URL canonique reste l’adresse actuelle du produit; les réécritures d’URL ne sont pas activées.</p>
          <div>
            <button type="submit" disabled={saving || loading || !productId} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {saving ? 'Enregistrement…' : 'Enregistrer les métadonnées'}
            </button>
          </div>
        </form>
      </Card>
    </>
  )
}
