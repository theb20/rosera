import { useEffect, useState, type FormEvent } from 'react'
import { adminApi } from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { BTN, FOCUS, INPUT, MUTED } from '../ui/tokens'

interface HomeSlide {
  id: string
  type: 'image'
  title: string
  subtitle: string
  src: string
  alt: string
}

interface NavigationItem {
  id: string
  label: string
  href: string
}

export default function ContentSettings() {
  const [slides, setSlides] = useState<HomeSlide[]>([])
  const [navigation, setNavigation] = useState<NavigationItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savingNavigation, setSavingNavigation] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    Promise.all([
      adminApi<{ items: HomeSlide[] }>('/v1/catalog/home-content'),
      adminApi<{ items: NavigationItem[] }>('/v1/catalog/home-navigation'),
    ])
      .then(([content, menu]) => {
        setSlides(content.items)
        setNavigation(menu.items)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Le contenu de la page d’accueil n’a pas pu être chargé.'))
      .finally(() => setLoading(false))
  }, [])

  function updateSlide(index: number, patch: Partial<HomeSlide>) {
    setSlides((current) => current.map((slide, itemIndex) => itemIndex === index ? { ...slide, ...patch } : slide))
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const saved = await adminApi<{ items: HomeSlide[] }>('/v1/catalog/home-content', {
        method: 'PUT',
        body: JSON.stringify({ items: slides }),
      })
      setSlides(saved.items)
      setNotice('Les bannières sont enregistrées et visibles sur la boutique.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les bannières n’ont pas pu être enregistrées.')
    } finally {
      setSaving(false)
    }
  }

  async function saveNavigation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavingNavigation(true)
    setError('')
    setNotice('')
    try {
      const saved = await adminApi<{ items: NavigationItem[] }>('/v1/catalog/home-navigation', {
        method: 'PUT',
        body: JSON.stringify({ items: navigation }),
      })
      setNavigation(saved.items)
      setNotice(navigation.length === 0 ? 'Le menu par défaut est rétabli.' : 'Le menu est enregistré et visible sur la boutique.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Le menu n’a pas pu être enregistré.')
    } finally {
      setSavingNavigation(false)
    }
  }

  function addSlide() {
    if (slides.length >= 10) return
    setSlides((current) => [...current, {
      id: crypto.randomUUID(),
      type: 'image',
      title: '',
      subtitle: '',
      src: '',
      alt: '',
    }])
    setError('')
    setNotice('')
  }

  function addNavigationItem() {
    if (navigation.length >= 12) return
    setNavigation((current) => [...current, {
      id: crypto.randomUUID(),
      label: '',
      href: '/catalogue',
    }])
    setError('')
    setNotice('')
  }

  function moveNavigationItem(index: number, offset: -1 | 1) {
    setNavigation((current) => {
      const destination = index + offset
      if (destination < 0 || destination >= current.length) return current
      const reordered = [...current]
      const [item] = reordered.splice(index, 1)
      reordered.splice(destination, 0, item)
      return reordered
    })
    setError('')
    setNotice('')
  }

  return (
    <>
      <PageHeader title="Personnalisation" subtitle="Gérez les bannières et le menu principal de la boutique." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/home-content et /home-navigation · SQLite" />
      <p className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les images doivent déjà exister dans les fichiers du site et utiliser un chemin local commençant par <code>/imgs/</code>. Le menu accepte uniquement des chemins internes à la boutique; les autres blocs éditoriaux ne sont pas encore administrables.
      </p>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-filet bg-white px-4 py-3 text-[13px] text-encre">{notice}</p>}

      <Card title="Bannières de la page d’accueil" subtitle="Les modifications sont partagées entre le back-office et la boutique.">
        <form onSubmit={save} className="flex flex-col gap-5 p-5">
          {slides.length === 0 && (
            <p className={MUTED}>{loading ? 'Chargement…' : 'Aucune bannière personnalisée. La boutique conserve son contenu actuel jusqu’à votre premier enregistrement.'}</p>
          )}
          {slides.map((slide, index) => (
            <fieldset key={slide.id} className="grid gap-4 rounded border border-filet p-4">
              <legend className="px-2 text-[13px] font-medium text-encre">Bannière {index + 1}</legend>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Titre
                <input required maxLength={120} value={slide.title} onChange={(event) => updateSlide(index, { title: event.target.value })} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Sous-titre
                <textarea maxLength={300} rows={3} value={slide.subtitle} onChange={(event) => updateSlide(index, { subtitle: event.target.value })} className={`${INPUT} resize-y`} />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Chemin de l’image
                <input required maxLength={500} value={slide.src} onChange={(event) => updateSlide(index, { src: event.target.value })} className={INPUT} />
                <span className={MUTED}>Exemple : /imgs/hero/ma-banniere.jpg</span>
              </label>
              <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                Texte alternatif
                <input maxLength={200} value={slide.alt} onChange={(event) => updateSlide(index, { alt: event.target.value })} className={INPUT} />
              </label>
              <button type="button" className={`${FOCUS} w-fit text-[13px] underline underline-offset-4`} onClick={() => setSlides((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                Retirer cette bannière
              </button>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={loading || slides.length >= 10} onClick={addSlide} className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px] disabled:opacity-50`}>
              Ajouter une bannière
            </button>
            <button type="submit" disabled={loading || saving} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
              {saving ? 'Enregistrement…' : slides.length === 0 ? 'Rétablir les bannières par défaut' : 'Enregistrer les bannières'}
            </button>
          </div>
        </form>
      </Card>

      <div className="mt-6">
        <Card title="Menu principal" subtitle="Les liens sont limités aux chemins internes de la boutique.">
          <form onSubmit={saveNavigation} className="flex flex-col gap-4 p-5">
            {navigation.length === 0 && (
              <p className={MUTED}>{loading ? 'Chargement…' : 'Aucune personnalisation. Le menu actuel de la boutique reste affiché.'}</p>
            )}
            {navigation.map((item, index) => (
              <fieldset key={item.id} className="grid gap-3 rounded border border-filet p-4 sm:grid-cols-[1fr_1.5fr_auto]">
                <legend className="px-2 text-[13px] font-medium text-encre">Lien {index + 1}</legend>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Libellé
                  <input required maxLength={50} value={item.label} onChange={(event) => setNavigation((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, label: event.target.value } : entry))} className={INPUT} />
                </label>
                <label className="flex flex-col gap-1.5 text-[13px] text-encre">
                  Chemin interne
                  <input required maxLength={200} value={item.href} onChange={(event) => setNavigation((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, href: event.target.value } : entry))} className={INPUT} />
                </label>
                <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:justify-center">
                  <button type="button" disabled={index === 0} className={`${FOCUS} text-[13px] underline underline-offset-4 disabled:opacity-40`} onClick={() => moveNavigationItem(index, -1)}>
                    Monter
                  </button>
                  <button type="button" disabled={index === navigation.length - 1} className={`${FOCUS} text-[13px] underline underline-offset-4 disabled:opacity-40`} onClick={() => moveNavigationItem(index, 1)}>
                    Descendre
                  </button>
                  <button type="button" className={`${FOCUS} text-[13px] underline underline-offset-4`} onClick={() => setNavigation((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                    Retirer
                  </button>
                </div>
              </fieldset>
            ))}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={loading || navigation.length >= 12} onClick={addNavigationItem} className={`${FOCUS} rounded border border-filet px-4 py-2 text-[13px] disabled:opacity-50`}>
                Ajouter un lien
              </button>
              <button type="submit" disabled={loading || savingNavigation} className={`${FOCUS} ${BTN} disabled:opacity-50`}>
                {savingNavigation ? 'Enregistrement…' : navigation.length === 0 ? 'Rétablir le menu par défaut' : 'Enregistrer le menu'}
              </button>
            </div>
          </form>
        </Card>
      </div>
    </>
  )
}
