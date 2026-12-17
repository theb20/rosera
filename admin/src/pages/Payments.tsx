import { useState, type FormEvent } from 'react'
import { PAYMENT_METHODS, type PaymentKind, type PaymentMethod } from '../domain/data/paymentMethods'
import { SHIPPING_METHODS, type CountryCode } from '../domain/data/cartConfig'
import { formatPrice } from '../domain/config'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, MUTED, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

const PAYING_COUNTRIES = [{ id: 'ci', label: 'Côte d’Ivoire' }] as const
const NATURE: Record<PaymentKind, string> = { wallet: 'Portefeuille mobile', card: 'Carte bancaire', cash: 'Espèces' }
const EMPTY_METHOD: PaymentMethod = { id: '', label: '', detail: '', kind: 'wallet', fee: 0 }

export default function Payments() {
  const config = useAdminConfig<Record<CountryCode, PaymentMethod[]>>('payment-methods', PAYMENT_METHODS)
  const country: CountryCode = 'ci'
  const [draft, setDraft] = useState<PaymentMethod>(EMPTY_METHOD)
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')
  const methods = config.value

  const submitMethod = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const item = { ...draft, id: draft.id.trim(), label: draft.label.trim(), detail: draft.detail.trim() }
    if (!item.id || !item.label || !item.detail || !Number.isSafeInteger(item.fee) || item.fee < 0) {
      setError('Renseignez un identifiant, un libellé, une description et des frais valides.')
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

  const edit = (method: PaymentMethod) => {
    setEditingId(method.id)
    setDraft({ ...method, excludesShipping: [...(method.excludesShipping ?? [])] })
  }

  return (
    <>
      <PageHeader title="Paiements" subtitle="Moyens de paiement proposés uniquement en Côte d’Ivoire." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      <p role="note" className="mb-5 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] leading-relaxed text-ardoise">
        Ces réglages décrivent les moyens présentés aux clients. Aucun prestataire de paiement n’est connecté : modifier un moyen ne déclenche ni encaissement ni remboursement.
      </p>
      {(config.error || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}

      <Card title={editingId ? 'Modifier le moyen' : 'Ajouter un moyen de paiement'} subtitle={config.configured ? 'Configuration persistée sur le serveur.' : 'Valeurs initiales du projet; enregistrez-les pour les gérer depuis la base.'}>
        <form onSubmit={submitMethod} className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
          <div className="flex flex-col gap-1 text-[12px]">
            <span>Pays</span>
            <p className={`${INPUT} flex items-center bg-fond`}>Côte d’Ivoire uniquement</p>
          </div>
          <label className="flex flex-col gap-1 text-[12px]">Identifiant
            <input required value={draft.id} disabled={Boolean(editingId)} onChange={(event) => setDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Libellé
            <input required maxLength={120} value={draft.label} onChange={(event) => setDraft((value) => ({ ...value, label: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Description
            <input required maxLength={250} value={draft.detail} onChange={(event) => setDraft((value) => ({ ...value, detail: event.target.value }))} className={INPUT} />
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Type
            <select value={draft.kind} onChange={(event) => setDraft((value) => ({ ...value, kind: event.target.value as PaymentKind }))} className={INPUT}>
              <option value="wallet">Portefeuille mobile</option><option value="card">Carte bancaire</option><option value="cash">Espèces</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px]">Frais de paiement
            <input type="number" min="0" step="1" value={draft.fee} onChange={(event) => setDraft((value) => ({ ...value, fee: Number(event.target.value) }))} className={INPUT} />
          </label>
          <fieldset className="col-span-2 rounded border border-filet p-3 max-md:col-span-1">
            <legend className="px-1 text-[12px] text-ardoise">Modes de livraison incompatibles</legend>
            <div className="flex flex-wrap gap-3">
              {SHIPPING_METHODS[country].map((shipping) => (
                <label key={shipping.id} className="flex items-center gap-2 text-[12px]">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.excludesShipping?.includes(shipping.id))}
                    onChange={(event) => setDraft((value) => ({
                      ...value,
                      excludesShipping: event.target.checked
                        ? [...(value.excludesShipping ?? []), shipping.id]
                        : (value.excludesShipping ?? []).filter((id) => id !== shipping.id),
                    }))}
                  />
                  {shipping.label}
                </label>
              ))}
            </div>
          </fieldset>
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
        {PAYING_COUNTRIES.map(({ id: code, label }) => (
          <Card key={code} flush title={label} subtitle={`${methods[code].length} moyens configurés.`}>
            <Table caption={`Moyens de paiement en ${label}`} columns={['Moyen', 'Nature', 'Annonce', 'Frais', 'Incompatible avec', 'Actions']}>
              {methods[code].length === 0 ? <EmptyRow colSpan={6}>Aucun moyen configuré pour ce pays.</EmptyRow> : methods[code].map((method) => (
                <Row key={method.id}>
                  <td className={TD}><span className="font-medium">{method.label}</span><span className="block text-[12px] text-ardoise">{method.id}</span></td>
                  <td className={TD}>{NATURE[method.kind]}</td>
                  <td className={TD}>{method.detail}</td>
                  <td className={TD}>{method.fee === 0 ? 'Aucun' : `+ ${formatPrice(method.fee)}`}</td>
                  <td className={TD}>{method.excludesShipping?.length ? <div className="flex flex-wrap gap-1.5">{method.excludesShipping.map((id) => <Chip key={id} tone="alerte">{SHIPPING_METHODS[code].find((item) => item.id === id)?.label ?? id}</Chip>)}</div> : <span className={MUTED}>—</span>}</td>
                  <td className={TD}><div className="flex gap-3">
                    <button type="button" className="underline" onClick={() => edit(method)}>Modifier</button>
                    <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving}
                      onClick={() => config.remove((current) => ({ ...current, [code]: current[code].filter((item) => item.id !== method.id) }), 'Mode de paiement supprimé et configuration enregistrée.')}>Supprimer</button>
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
