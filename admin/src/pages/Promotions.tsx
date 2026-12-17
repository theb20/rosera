import { useState, type FormEvent } from 'react'
import { formatPrice, SHOP } from '../domain/config'
import { PROMO_CODES, type PromoCode, type PromoKind } from '../domain/data/cartConfig'
import { SAMPLES, type Sample } from '../domain/data/samples'
import { PRODUCTS } from '../domain/data/products'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

const EMPTY_PROMO: PromoCode = {
  code: '',
  kind: 'percent',
  value: 10,
  label: '',
  currency: SHOP.currency,
}

const EMPTY_SAMPLE: Sample = { id: '', brand: '', name: '', note: '', image: '' }

/** Un code est-il encore valable aujourd’hui ? */
const expire = (iso?: string) => Boolean(iso) && new Date(iso!) < new Date()

export default function Promotions() {
  const promotions = useAdminConfig<PromoCode[]>('promotions', PROMO_CODES)
  const samples = useAdminConfig<Sample[]>('samples', SAMPLES)
  const [promoDraft, setPromoDraft] = useState<PromoCode>(EMPTY_PROMO)
  const [editingCode, setEditingCode] = useState<string>()
  const [sampleDraft, setSampleDraft] = useState<Sample>(EMPTY_SAMPLE)
  const [editingSample, setEditingSample] = useState<string>()
  const [formError, setFormError] = useState('')

  const codes = promotions.value
  const sampleItems = samples.value
  const soldes = PRODUCTS.filter((product) => product.oldPrice)
  const exclus = PRODUCTS.filter((product) => product.noPromo)

  const savePromoDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    const code = promoDraft.code.trim().toUpperCase()
    if (!code || !promoDraft.label.trim() || !Number.isSafeInteger(promoDraft.value) || promoDraft.value <= 0 ||
      (promoDraft.kind === 'percent' && promoDraft.value > 100) ||
      (promoDraft.minSubtotal !== undefined &&
        (!Number.isSafeInteger(promoDraft.minSubtotal) || promoDraft.minSubtotal < 0)) ||
      (promoDraft.kind === 'amount' && !promoDraft.currency)) {
      setFormError('Renseignez un code, un libellé et une remise valide.')
      return
    }
    if (codes.some((item) => item.code === code && item.code !== editingCode)) {
      setFormError('Ce code existe déjà.')
      return
    }
    const next = { ...promoDraft, code, label: promoDraft.label.trim() }
    promotions.setValue((current) =>
      editingCode
        ? current.map((item) => item.code === editingCode ? next : item)
        : [...current, next],
    )
    setEditingCode(undefined)
    setPromoDraft(EMPTY_PROMO)
  }

  const saveSampleDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    const next = {
      ...sampleDraft,
      id: sampleDraft.id.trim(),
      brand: sampleDraft.brand.trim(),
      name: sampleDraft.name.trim(),
      note: sampleDraft.note.trim(),
      image: sampleDraft.image?.trim() || undefined,
    }
    if (!next.id || !next.brand || !next.name || !next.note) {
      setFormError('Renseignez l’identifiant, la marque, le nom et la note de l’échantillon.')
      return
    }
    if (sampleItems.some((item) => item.id === next.id && item.id !== editingSample)) {
      setFormError('Cet identifiant d’échantillon existe déjà.')
      return
    }
    samples.setValue((current) =>
      editingSample
        ? current.map((item) => item.id === editingSample ? next : item)
        : [...current, next],
    )
    setEditingSample(undefined)
    setSampleDraft(EMPTY_SAMPLE)
  }

  return (
    <>
      <PageHeader title="Promotions" subtitle="Codes de réduction, prix remisés et échantillons offerts." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {formError && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{formError}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Codes actifs" value={codes.filter((code) => !expire(code.expiresAt)).length} hint={`${codes.length} au total`} />
        <StatTile label="Articles en baisse" value={soldes.length} hint="À modifier depuis la fiche produit" />
        <StatTile label="Exclus des promotions" value={exclus.length} hint="Réglage de la fiche produit" />
        <StatTile label="Échantillons" value={sampleItems.length} hint="Choix géré dans les réglages du panier" />
      </div>

      {(promotions.error || samples.error) && (
        <div role="alert" className="mt-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
          {[promotions.error, samples.error].filter(Boolean).join(' · ')}
        </div>
      )}
      {(promotions.notice || samples.notice) && (
        <p role="status" className="mt-4 rounded border border-filet bg-white px-4 py-3 text-[13px] text-encre">
          {[promotions.notice, samples.notice].filter(Boolean).join(' · ')}
        </p>
      )}

      <div className="mt-6 flex flex-col gap-4">
        <Card title="Codes de réduction" subtitle={promotions.configured ? 'Configuration persistée sur le serveur.' : 'Valeurs initiales du projet; enregistrez pour les gérer depuis la base.'}>
          <form onSubmit={savePromoDraft} className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <label className="flex flex-col gap-1 text-[12px]">Code
              <input required maxLength={50} value={promoDraft.code} onChange={(event) => setPromoDraft((value) => ({ ...value, code: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Libellé
              <input required maxLength={200} value={promoDraft.label} onChange={(event) => setPromoDraft((value) => ({ ...value, label: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Type de remise
              <select value={promoDraft.kind} onChange={(event) => setPromoDraft((value) => ({ ...value, kind: event.target.value as PromoKind }))} className={INPUT}>
                <option value="percent">Pourcentage</option>
                <option value="amount">Montant fixe</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Valeur
              <input required type="number" min="1" max={promoDraft.kind === 'percent' ? 100 : 1000000000} step="1" value={promoDraft.value} onChange={(event) => setPromoDraft((value) => ({ ...value, value: Number(event.target.value) }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Minimum de commande
              <input type="number" min="0" step="1" value={promoDraft.minSubtotal ?? ''} onChange={(event) => setPromoDraft((value) => ({ ...value, minSubtotal: event.target.value === '' ? undefined : Number(event.target.value) }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Expiration (facultative)
              <input type="date" value={promoDraft.expiresAt ?? ''} onChange={(event) => setPromoDraft((value) => ({ ...value, expiresAt: event.target.value || undefined }))} className={INPUT} />
            </label>
            {promoDraft.kind === 'amount' && (
              <label className="flex flex-col gap-1 text-[12px]">Devise
                <select value={promoDraft.currency ?? SHOP.currency} onChange={(event) => setPromoDraft((value) => ({ ...value, currency: event.target.value as PromoCode['currency'] }))} className={INPUT}>
                  <option value="XOF">XOF · FCFA</option>
                  <option value="EUR">EUR · euro</option>
                </select>
              </label>
            )}
            <div className="col-span-2 flex gap-2 max-md:col-span-1">
              <button type="submit" className={BTN}>{editingCode ? 'Modifier le code' : 'Ajouter le code'}</button>
              {editingCode && <button type="button" className={BTN_GHOST} onClick={() => { setEditingCode(undefined); setPromoDraft(EMPTY_PROMO) }}>Annuler</button>}
              <button type="button" disabled={promotions.loading || promotions.saving} onClick={() => void promotions.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
                {promotions.saving ? 'Enregistrement…' : 'Enregistrer la liste'}
              </button>
            </div>
          </form>

          <div className="mt-5 overflow-x-auto">
            <Table caption="Codes de réduction" columns={['Code', 'Remise', 'Minimum', 'Expiration', 'État', 'Actions']}>
              {codes.length === 0 ? <EmptyRow colSpan={6}>Aucun code promotionnel.</EmptyRow> : codes.map((code) => (
                <Row key={code.code}>
                  <td className={TD}><code>{code.code}</code><span className="block text-[12px] text-ardoise">{code.label}</span></td>
                  <td className={TD}>{code.kind === 'percent' ? `${code.value} %` : formatPrice(code.value, code.currency)}</td>
                  <td className={TD}>{code.minSubtotal ? formatPrice(code.minSubtotal) : '—'}</td>
                  <td className={TD}>{code.expiresAt ? new Date(code.expiresAt).toLocaleDateString('fr-FR') : 'Sans limite'}</td>
                  <td className={TD}>{expire(code.expiresAt) ? <Chip tone="alerte">Expiré</Chip> : <Chip tone="noir">Actif</Chip>}</td>
                  <td className={TD}><div className="flex gap-3">
                    <button type="button" className="underline" onClick={() => { setEditingCode(code.code); setPromoDraft({ ...code }) }}>Modifier</button>
                    <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={promotions.saving}
                      onClick={() => promotions.remove((current) => current.filter((item) => item.code !== code.code), 'Code supprimé et liste enregistrée.')}>Supprimer</button>
                  </div></td>
                </Row>
              ))}
            </Table>
          </div>
        </Card>

        <Card flush title="Articles en baisse" subtitle="Le prix barré et l’exclusion des promotions se gèrent dans la fiche produit.">
          <Table caption="Articles en baisse" columns={['Produit', 'Prix barré', 'Prix actuel', 'Remise']}>
            {soldes.length === 0 ? <EmptyRow colSpan={4}>Aucun article n’est en baisse.</EmptyRow> : soldes.map((product) => (
              <Row key={product.id}>
                <td className={TD}><span className="font-medium">{product.name}</span><span className="block text-[12px] text-ardoise">{product.brand}</span></td>
                <td className={TD}><s className="text-ardoise">{formatPrice(product.oldPrice!)}</s></td>
                <td className={TD}>{formatPrice(product.price)}</td>
                <td className={TD}>−{Math.round((1 - product.price / product.oldPrice!) * 100)} %</td>
              </Row>
            ))}
          </Table>
        </Card>

        <Card title="Échantillons offerts" subtitle="La cliente choisit le nombre configuré dans les réglages du panier.">
          <form onSubmit={saveSampleDraft} className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <label className="flex flex-col gap-1 text-[12px]">Identifiant
              <input required value={sampleDraft.id} onChange={(event) => setSampleDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Marque
              <input required value={sampleDraft.brand} onChange={(event) => setSampleDraft((value) => ({ ...value, brand: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Nom
              <input required value={sampleDraft.name} onChange={(event) => setSampleDraft((value) => ({ ...value, name: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Note
              <input required value={sampleDraft.note} onChange={(event) => setSampleDraft((value) => ({ ...value, note: event.target.value }))} className={INPUT} />
            </label>
            <label className="col-span-2 flex flex-col gap-1 text-[12px] max-md:col-span-1">Image (URL ou chemin public)
              <input value={sampleDraft.image ?? ''} onChange={(event) => setSampleDraft((value) => ({ ...value, image: event.target.value }))} className={INPUT} placeholder="/media/echantillon.jpg" />
            </label>
            <div className="col-span-2 flex gap-2 max-md:col-span-1">
              <button type="submit" className={BTN}>{editingSample ? 'Modifier l’échantillon' : 'Ajouter l’échantillon'}</button>
              {editingSample && <button type="button" className={BTN_GHOST} onClick={() => { setEditingSample(undefined); setSampleDraft(EMPTY_SAMPLE) }}>Annuler</button>}
              <button type="button" disabled={samples.loading || samples.saving} onClick={() => void samples.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
                {samples.saving ? 'Enregistrement…' : 'Enregistrer la liste'}
              </button>
            </div>
          </form>
          <ul className="mt-4 divide-y divide-filet-clair">
            {sampleItems.map((sample) => (
              <li key={sample.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <span className="flex min-w-0 items-center gap-3">
                  {sample.image && <img src={sample.image} alt="" className="h-12 w-9 shrink-0 object-cover" />}
                  <span>{sample.name} · {sample.brand} <span className="text-ardoise">— {sample.note}</span></span>
                </span>
                <span className="flex shrink-0 gap-3">
                  <button type="button" className="underline" onClick={() => { setEditingSample(sample.id); setSampleDraft({ ...sample }) }}>Modifier</button>
                  <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={samples.saving}
                    onClick={() => samples.remove((current) => current.filter((item) => item.id !== sample.id), 'Échantillon supprimé et liste enregistrée.')}>Supprimer</button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  )
}
