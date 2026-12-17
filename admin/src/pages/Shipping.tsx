import { useState, type FormEvent } from 'react'
import { SHOP, formatPrice } from '../domain/config'
import { SHIPPING_METHODS, type CountryCode, type ShippingMethod } from '../domain/data/cartConfig'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, MUTED, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

const PAYS: Record<CountryCode, string> = { ci: 'Côte d’Ivoire' }
const EMPTY_METHOD: ShippingMethod = { id: '', label: '', detail: '', price: 0, delay: [1, 1] }

export default function Shipping() {
  const config = useAdminConfig<Record<CountryCode, ShippingMethod[]>>('shipping-methods', SHIPPING_METHODS)
  const [country, setCountry] = useState<CountryCode>('ci')
  const [draft, setDraft] = useState<ShippingMethod>(EMPTY_METHOD)
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')
  const methods = config.value

  const submitMethod = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const item = { ...draft, id: draft.id.trim(), label: draft.label.trim(), detail: draft.detail.trim() }
    if (!item.id || !item.label || !item.detail || !Number.isSafeInteger(item.price) || item.price < 0 ||
      !item.delay.every((days) => Number.isSafeInteger(days) && days >= 0) || item.delay[0] > item.delay[1]) {
      setError('Renseignez un identifiant, un libellé, une précision, un tarif et une fenêtre valides.')
      return
    }
    if (methods[country].some((method) => method.id === item.id && method.id !== editingId)) {
      setError('Cet identifiant existe déjà pour ce pays.')
      return
    }
    config.setValue((current) => ({
      ...current,
      [country]: editingId
        ? current[country].map((method) => method.id === editingId ? item : method)
        : [...current[country], item],
    }))
    setEditingId(undefined)
    setDraft(EMPTY_METHOD)
  }

  const edit = (method: ShippingMethod) => {
    setEditingId(method.id)
    setDraft({ ...method, delay: [...method.delay] })
  }

  return (
    <>
      <PageHeader title="Livraison" subtitle={`Modes, délais et tarifs. Livraison offerte dès ${formatPrice(SHOP.freeShippingFrom)} d’achat.`} />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      <p role="note" className="mb-5 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Les tarifs configurés sont conservés dans le back-office. Aucun transporteur n’est connecté : la préparation, l’expédition et le suivi restent gérés manuellement.
      </p>
      {(config.error || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}

      <Card title={editingId ? 'Modifier le mode' : 'Ajouter un mode de livraison'} subtitle={config.configured ? 'Configuration persistée sur le serveur.' : 'Valeurs initiales du projet; enregistrez-les pour les gérer depuis la base.'}>
        <form onSubmit={submitMethod} className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <p className="text-[12px]">Pays de livraison : <strong>{PAYS[country]}</strong></p>
          <label className="flex flex-col gap-1 text-[12px]">Identifiant
            <input required value={draft.id} disabled={Boolean(editingId)} onChange={(event) => setDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Libellé
            <input required maxLength={120} value={draft.label} onChange={(event) => setDraft((value) => ({ ...value, label: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Précision affichée
            <input required maxLength={250} value={draft.detail} onChange={(event) => setDraft((value) => ({ ...value, detail: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Tarif (unité de la devise du pays)
            <input required type="number" min="0" step="1" value={draft.price} onChange={(event) => setDraft((value) => ({ ...value, price: Number(event.target.value) }))} className={INPUT} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Délai minimum (jours)
              <input required type="number" min="0" step="1" value={draft.delay[0]} onChange={(event) => setDraft((value) => ({ ...value, delay: [Number(event.target.value), value.delay[1]] }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Délai maximum (jours)
              <input required type="number" min="0" step="1" value={draft.delay[1]} onChange={(event) => setDraft((value) => ({ ...value, delay: [value.delay[0], Number(event.target.value)] }))} className={INPUT} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={Boolean(draft.pickup)} onChange={(event) => setDraft((value) => ({ ...value, pickup: event.target.checked }))} /> Retrait sans livraison</label>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={Boolean(draft.alwaysPaid)} onChange={(event) => setDraft((value) => ({ ...value, alwaysPaid: event.target.checked }))} /> Toujours facturé, même après le seuil de gratuité</label>
          <div className="col-span-2 flex gap-2 max-md:col-span-1">
            <button type="submit" className={BTN}>{editingId ? 'Modifier' : 'Ajouter'}</button>
            {editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(undefined); setDraft(EMPTY_METHOD) }}>Annuler</button>}
            <button type="button" disabled={config.loading || config.saving} onClick={() => void config.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
              {config.saving ? 'Enregistrement…' : 'Enregistrer la configuration'}
            </button>
            {config.configured && <button type="button" disabled={config.saving} onClick={() => void config.reset()} className={`${BTN_GHOST} disabled:opacity-50`}>Réinitialiser</button>}
          </div>
        </form>
      </Card>

      <div className="mt-5 flex flex-col gap-4">
        {(Object.keys(PAYS) as CountryCode[]).map((code) => (
          <Card key={code} flush title={PAYS[code]} subtitle={`${methods[code].length} modes configurés.`}>
            <Table caption={`Modes de livraison en ${PAYS[code]}`} columns={['Mode', 'Précision', 'Fenêtre', 'Tarif', 'Options', 'Actions']}>
              {methods[code].length === 0 ? <EmptyRow colSpan={6}>Aucun mode de livraison pour ce pays.</EmptyRow> : methods[code].map((method) => (
                <Row key={method.id}>
                  <td className={TD}><span className="font-medium">{method.label}</span><span className="block text-[12px] text-ardoise">{method.id}</span></td>
                  <td className={TD}>{method.detail}</td>
                  <td className={TD}>{method.delay[0] === method.delay[1] ? `${method.delay[0]} jour(s)` : `${method.delay[0]} à ${method.delay[1]} jours`}</td>
                  <td className={TD}>{method.price === 0 ? 'Gratuit' : formatPrice(method.price, SHOP.currency)}</td>
                  <td className={TD}><div className="flex flex-wrap gap-1.5">
                    {method.pickup && <Chip>Retrait</Chip>}
                    {method.alwaysPaid && <Chip tone="alerte">Toujours facturé</Chip>}
                    {!method.pickup && !method.alwaysPaid && <span className={MUTED}>—</span>}
                  </div></td>
                  <td className={TD}><div className="flex gap-3">
                    <button type="button" className="underline" onClick={() => { setCountry(code); edit(method) }}>Modifier</button>
                    <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving}
                      onClick={() => config.remove((current) => ({ ...current, [code]: current[code].filter((item) => item.id !== method.id) }), 'Mode de livraison supprimé et configuration enregistrée.')}>Supprimer</button>
                  </div></td>
                </Row>
              ))}
            </Table>
          </Card>
        ))}
      </div>
    </>
  )
}
