import { useState, type FormEvent } from 'react'
import { SHOP, formatPrice, type Currency } from '../domain/config'
import { CART } from '../domain/data/cartConfig'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { BTN, BTN_GHOST, INPUT } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'
import { DEFAULT_HEADER_BANNERS, type HeaderBanner, type HeaderBannerSlot } from '../domain/data/headerBanners'

interface StoreSettings {
  name: string
  slogan: string
  currency: Currency
  freeShippingFrom: number
  returnDays: number
  contact: {
    email: string
    phone: string
    whatsapp: string
    address: string
    hours: string
  }
  legal: {
    companyName: string
    form: string
    registration: string
    taxId: string
    capital: string
    publisher: string
    host: string
  }
  cart: {
    maxQtyPerLine: number
    giftWrapPrice: number
    giftWrapEnabled: boolean
    giftMessageEnabled: boolean
    engravingMaxLength: number
    giftMessageMaxLength: number
    samplesMax: number
    pointsPerUnit: number
    pointsPerGift: number
  }
}

const DEFAULT_SETTINGS: StoreSettings = {
  name: SHOP.name,
  slogan: SHOP.slogan,
  currency: SHOP.currency,
  freeShippingFrom: SHOP.freeShippingFrom,
  returnDays: SHOP.returnDays,
  contact: {
    email: SHOP.contact.email ?? '',
    phone: SHOP.contact.phone ?? '',
    whatsapp: SHOP.contact.whatsapp ?? '',
    address: SHOP.contact.address ?? '',
    hours: SHOP.contact.hours ?? '',
  },
  legal: {
    companyName: SHOP.legal.companyName ?? '',
    form: SHOP.legal.form ?? '',
    registration: SHOP.legal.registration ?? '',
    taxId: SHOP.legal.taxId ?? '',
    capital: SHOP.legal.capital ?? '',
    publisher: SHOP.legal.publisher ?? '',
    host: SHOP.legal.host ?? '',
  },
  cart: {
    maxQtyPerLine: CART.maxQtyPerLine,
    giftWrapPrice: CART.giftWrapPrice,
    giftWrapEnabled: true,
    giftMessageEnabled: true,
    engravingMaxLength: CART.engravingMaxLength,
    giftMessageMaxLength: CART.giftMessageMaxLength,
    samplesMax: CART.samplesMax,
    pointsPerUnit: CART.pointsPerUnit,
    pointsPerGift: CART.pointsPerGift,
  },
}

function NumberField({ label, value, min = 0, onChange }: { label: string; value: number; min?: number; onChange: (value: number) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-[13px] text-encre">
      {label}
      <input type="number" min={min} step="1" value={value} onChange={(event) => onChange(Number(event.target.value))} className={INPUT} />
    </label>
  )
}

export default function Settings() {
  const config = useAdminConfig<StoreSettings>('store-settings', DEFAULT_SETTINGS)
  const [formError, setFormError] = useState('')
  const settings: StoreSettings = {
    ...DEFAULT_SETTINGS,
    ...config.value,
    contact: { ...DEFAULT_SETTINGS.contact, ...config.value.contact },
    legal: { ...DEFAULT_SETTINGS.legal, ...config.value.legal },
    cart: { ...DEFAULT_SETTINGS.cart, ...config.value.cart },
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    const numbers = [
      settings.freeShippingFrom,
      settings.returnDays,
      settings.cart.maxQtyPerLine,
      settings.cart.giftWrapPrice,
      settings.cart.engravingMaxLength,
      settings.cart.giftMessageMaxLength,
      settings.cart.samplesMax,
      settings.cart.pointsPerUnit,
      settings.cart.pointsPerGift,
    ]
    if (numbers.some((value) => !Number.isSafeInteger(value) || value < 0) || settings.cart.maxQtyPerLine < 1) {
      setFormError('Les seuils, tarifs et limites doivent être des nombres entiers valides.')
      return
    }
    if (!settings.name.trim() || !settings.slogan.trim()) {
      setFormError('Le nom de la boutique et sa signature sont obligatoires.')
      return
    }
    void config.save()
  }

  return (
    <>
      <PageHeader title="Réglages" subtitle="Identité de la maison, coordonnées, devise, mentions et règles du panier." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {(config.error || formError) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || formError}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}
      <p className="mb-5 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        {config.configured
          ? 'Ces réglages sont persistés sur le serveur.'
          : 'Les valeurs affichées proviennent du code actuel. Enregistrez-les pour les gérer depuis la base partagée. Les champs légaux non renseignés restent vides; ne les remplacez que par des informations vérifiées.'}
      </p>

      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4 max-xl:grid-cols-1">
          <Card title="Boutique">
            <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <label className="flex flex-col gap-1.5 text-[13px]">Nom
                <input required value={settings.name} onChange={(event) => config.setValue((current) => ({ ...current, name: event.target.value }))} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px]">Signature
                <input required value={settings.slogan} onChange={(event) => config.setValue((current) => ({ ...current, slogan: event.target.value }))} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5 text-[13px]">Devise
                <select value={settings.currency} onChange={(event) => config.setValue((current) => ({ ...current, currency: event.target.value as Currency }))} className={INPUT}>
                  <option value="XOF">XOF · FCFA</option><option value="EUR">EUR · euro</option>
                </select>
              </label>
              <NumberField label="Livraison offerte à partir de" value={settings.freeShippingFrom} onChange={(value) => config.setValue((current) => ({ ...current, freeShippingFrom: value }))} />
              <NumberField label="Délai de rétractation (jours)" value={settings.returnDays} onChange={(value) => config.setValue((current) => ({ ...current, returnDays: value }))} />
            </div>
            <p className="mt-3 text-[12px] text-ardoise">Exemple d’affichage : {formatPrice(25000, settings.currency)}</p>
          </Card>

          <Card title="Coordonnées">
            <div className="grid gap-3">
              {([
                ['email', 'E-mail'],
                ['phone', 'Téléphone'],
                ['whatsapp', 'WhatsApp'],
                ['address', 'Adresse'],
                ['hours', 'Horaires'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-1.5 text-[13px]">{label}
                  <input value={settings.contact[key]} onChange={(event) => config.setValue((current) => ({ ...current, contact: { ...current.contact, [key]: event.target.value } }))} className={INPUT} />
                </label>
              ))}
            </div>
          </Card>

          <Card title="Identité légale" subtitle="Les informations sont publiées telles quelles; seules des valeurs vérifiées doivent être saisies.">
            <div className="grid gap-3">
              {([
                ['companyName', 'Raison sociale'],
                ['form', 'Forme juridique'],
                ['registration', 'Immatriculation'],
                ['taxId', 'Numéro fiscal'],
                ['capital', 'Capital'],
                ['publisher', 'Directeur de publication'],
                ['host', 'Hébergeur'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex flex-col gap-1.5 text-[13px]">{label}
                  <input value={settings.legal[key]} onChange={(event) => config.setValue((current) => ({ ...current, legal: { ...current.legal, [key]: event.target.value } }))} className={INPUT} />
                </label>
              ))}
            </div>
          </Card>

          <Card title="Règles du panier">
            <div className="grid gap-3">
              {([
                ['maxQtyPerLine', 'Quantité maximale par ligne'],
                ['giftWrapPrice', 'Prix de l’emballage cadeau'],
                ['engravingMaxLength', 'Longueur maximale de gravure'],
                ['giftMessageMaxLength', 'Longueur maximale du message cadeau'],
                ['samplesMax', 'Nombre d’échantillons par commande'],
                ['pointsPerUnit', 'Points gagnés par tranche de devise'],
                ['pointsPerGift', 'Points requis pour un cadeau'],
              ] as const).map(([key, label]) => (
                <NumberField key={key} label={label} value={settings.cart[key]} min={key === 'maxQtyPerLine' ? 1 : 0} onChange={(value) => config.setValue((current) => ({ ...current, cart: { ...current.cart, [key]: value } }))} />
              ))}
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={settings.cart.giftWrapEnabled} onChange={(event) => config.setValue((current) => ({ ...current, cart: { ...current.cart, giftWrapEnabled: event.target.checked } }))} />
                Proposer l’emballage cadeau
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={settings.cart.giftMessageEnabled} onChange={(event) => config.setValue((current) => ({ ...current, cart: { ...current.cart, giftMessageEnabled: event.target.checked } }))} />
                Permettre un message cadeau
              </label>
            </div>
          </Card>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={config.loading || config.saving} className={`${BTN} disabled:opacity-50`}>{config.saving ? 'Enregistrement…' : 'Enregistrer les réglages'}</button>
          {config.configured && <button type="button" disabled={config.saving} onClick={() => void config.reset()} className={`${BTN_GHOST} disabled:opacity-50`}>Réinitialiser aux valeurs du projet</button>}
        </div>
      </form>
      <div className="mt-4">
        <HeaderBannersSettings />
      </div>
    </>
  )
}

const EMPTY_BANNER: Omit<HeaderBanner, 'id'> = {
  slot: 'ticker',
  title: '',
  text: '',
  active: true,
}

function HeaderBannersSettings() {
  const config = useAdminConfig<HeaderBanner[]>('header-banners', DEFAULT_HEADER_BANNERS)
  const [draft, setDraft] = useState<Omit<HeaderBanner, 'id'>>(EMPTY_BANNER)
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')

  const saveDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const title = draft.title.trim()
    const text = draft.text.trim()
    if (!title || !text) {
      setError('Renseignez le titre et le texte du bandeau.')
      return
    }
    const banner: HeaderBanner = { ...draft, id: editingId ?? crypto.randomUUID(), title, text }
    config.setValue((current) => {
      const next = editingId
        ? current.map((item) => item.id === editingId ? banner : item)
        : [...current, banner]
      return banner.slot === 'offer' && banner.active
        ? next.map((item) => item.id !== banner.id && item.slot === 'offer' ? { ...item, active: false } : item)
        : next
    })
    setDraft(EMPTY_BANNER)
    setEditingId(undefined)
  }

  const edit = (banner: HeaderBanner) => {
    setEditingId(banner.id)
    setDraft({ slot: banner.slot, title: banner.title, text: banner.text, active: banner.active })
  }

  const setActive = (banner: HeaderBanner, active: boolean) => {
    config.setValue((current) => current.map((item) => ({
      ...item,
      active: item.id === banner.id
        ? active
        : banner.slot === 'offer' && active && item.slot === 'offer'
          ? false
          : item.active,
    })))
  }

  return (
    <Card title="Bandeaux du site" subtitle="Bandeau blanc de l’en-tête et messages défilants du catalogue.">
      <p className="mb-4 text-[12px] text-ardoise">
        Un seul bandeau d’offre peut être actif. Plusieurs messages du catalogue peuvent défiler.
      </p>
      {(config.error || error) && <p role="alert" className="mb-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-3 text-[13px]">{config.notice}</p>}
      <form onSubmit={saveDraft} className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <label className="flex flex-col gap-1.5 text-[13px]">Emplacement
          <select value={draft.slot} onChange={(event) => setDraft((current) => ({ ...current, slot: event.target.value as HeaderBannerSlot }))} className={INPUT}>
            <option value="offer">Bandeau blanc de l’en-tête</option>
            <option value="ticker">Bandeau défilant du catalogue</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-[13px]">Titre
          <input required maxLength={140} value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} className={INPUT} />
        </label>
        <label className="col-span-2 flex flex-col gap-1.5 text-[13px] max-md:col-span-1">Texte
          <input required maxLength={240} value={draft.text} onChange={(event) => setDraft((current) => ({ ...current, text: event.target.value }))} className={INPUT} />
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={draft.active} onChange={(event) => setDraft((current) => ({ ...current, active: event.target.checked }))} />
          Actif
        </label>
        <div className="col-span-2 flex flex-wrap gap-2 max-md:col-span-1">
          <button type="submit" className={BTN}>{editingId ? 'Modifier le bandeau' : 'Ajouter le bandeau'}</button>
          {editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(undefined); setDraft(EMPTY_BANNER) }}>Annuler</button>}
          <button type="button" disabled={config.loading || config.saving} onClick={() => void config.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
            {config.saving ? 'Enregistrement…' : 'Enregistrer les bandeaux'}
          </button>
        </div>
      </form>
      <ul className="mt-4 divide-y divide-filet-clair">
        {config.value.map((banner) => (
          <li key={banner.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[13px]">
            <span className="min-w-0">
              <span className="block font-medium">{banner.title}</span>
              <span className="block text-[12px] text-ardoise">{banner.slot === 'offer' ? 'En-tête' : 'Catalogue'} · {banner.text}</span>
            </span>
            <span className="flex shrink-0 items-center gap-3">
              <label className="flex items-center gap-1.5 text-[12px]">
                <input type="checkbox" checked={banner.active} disabled={config.saving} onChange={(event) => setActive(banner, event.target.checked)} />
                Actif
              </label>
              <button type="button" className="underline" onClick={() => edit(banner)}>Modifier</button>
              <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving} onClick={() => config.remove((current) => current.filter((item) => item.id !== banner.id), 'Bandeau supprimé et configuration enregistrée.')}>Supprimer</button>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
