import { useMemo, useState, type FormEvent } from 'react'
import { formatPrice } from '../domain/config'
import { CART } from '../domain/data/cartConfig'
import { TIERS, type LoyaltyTier } from '../domain/data/loyalty'
import { readOrders } from '../domain/lib/orders'
import { readProfile } from '../domain/lib/profile'
import { summarize } from '../domain/lib/loyalty'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, MUTED, TD } from '../ui/tokens'
import { useAdminConfig } from '../lib/useAdminConfig'

const EMPTY_TIER: LoyaltyTier = { id: '', name: '', from: 0, perks: [] }

export default function Loyalty() {
  const orders = useMemo(() => readOrders(), [])
  const profil = useMemo(() => readProfile(), [])
  const config = useAdminConfig<LoyaltyTier[]>('loyalty-tiers', TIERS)
  const etat = useMemo(() => summarize(orders, config.value), [orders, config.value])
  const palier = etat.tier
  const suivant = etat.next
  const [draft, setDraft] = useState<LoyaltyTier>(EMPTY_TIER)
  const [perksText, setPerksText] = useState('')
  const [editingId, setEditingId] = useState<string>()
  const [error, setError] = useState('')

  const submitTier = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    const tier = {
      ...draft,
      id: draft.id.trim(),
      name: draft.name.trim(),
      perks: perksText.split('\n').map((perk) => perk.trim()).filter(Boolean),
    }
    if (!tier.id || !tier.name || !Number.isSafeInteger(tier.from) || tier.from < 0 || !tier.perks.length) {
      setError('Renseignez un identifiant, un nom, un seuil valide et au moins un avantage.')
      return
    }
    if (config.value.some((item) => item.id === tier.id && item.id !== editingId)) {
      setError('Cet identifiant de palier existe déjà.')
      return
    }
    config.setValue((current) => editingId
      ? current.map((item) => item.id === editingId ? tier : item)
      : [...current, tier])
    setEditingId(undefined)
    setDraft(EMPTY_TIER)
    setPerksText('')
  }

  const edit = (tier: LoyaltyTier) => {
    setEditingId(tier.id)
    setDraft({ ...tier })
    setPerksText(tier.perks.join('\n'))
  }

  return (
    <>
      <PageHeader title="Fidélité" subtitle="« Les Amis de la Rosera » : paliers, avantages et points." />
      <SourceNotice source="serveur" fichier="API /v1/catalog/admin-config · SQLite" />
      {(config.error || error) && <p role="alert" className="mb-4 rounded border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">{config.error || error}</p>}
      {config.notice && <p role="status" className="mb-4 rounded border border-filet bg-white px-4 py-3 text-[13px]">{config.notice}</p>}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Membres" value={profil.member ? 1 : 0} hint="Comptes ayant adhéré, sur ce poste" />
        <StatTile label="Points cumulés" value={etat.points} hint="Hors commandes annulées" />
        <StatTile label="Palier atteint" value={palier.name} hint={palier.perks[0]} />
        <StatTile label="Prochain palier" value={suivant ? suivant.name : '—'} hint={suivant ? `Encore ${etat.remaining} points` : 'Palier le plus haut atteint'} />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title={editingId ? 'Modifier le palier' : 'Ajouter un palier'} subtitle={`Un point par tranche de ${formatPrice(CART.pointsPerUnit)} réellement payée.`}>
          <form onSubmit={submitTier} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-[12px]">Identifiant
              <input required disabled={Boolean(editingId)} value={draft.id} onChange={(event) => setDraft((value) => ({ ...value, id: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Nom du palier
              <input required value={draft.name} onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Seuil en points
              <input required type="number" min="0" step="1" value={draft.from} onChange={(event) => setDraft((value) => ({ ...value, from: Number(event.target.value) }))} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-[12px]">Avantages (un par ligne)
              <textarea required rows={4} value={perksText} onChange={(event) => setPerksText(event.target.value)} className={`${INPUT} h-auto py-2`} />
            </label>
            <div className="flex gap-2">
              <button type="submit" className={BTN}>{editingId ? 'Modifier' : 'Ajouter'}</button>
              {editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(undefined); setDraft(EMPTY_TIER); setPerksText('') }}>Annuler</button>}
              <button type="button" disabled={config.loading || config.saving} onClick={() => void config.save()} className={`${BTN_GHOST} ml-auto disabled:opacity-50`}>
                {config.saving ? 'Enregistrement…' : 'Enregistrer la liste'}
              </button>
              {config.configured && <button type="button" disabled={config.saving} onClick={() => void config.reset()} className={`${BTN_GHOST} disabled:opacity-50`}>Réinitialiser</button>}
            </div>
          </form>
        </Card>

        <Card flush title="Paliers" subtitle={config.configured ? 'Configuration persistée sur le serveur.' : 'Valeurs initiales du projet; enregistrez-les pour les gérer depuis la base.'}>
          <Table caption="Paliers du programme" columns={['Palier', 'Seuil', 'Avantages', 'Actions']}>
            {config.value.length === 0 ? <EmptyRow colSpan={4}>Aucun palier de fidélité.</EmptyRow> : config.value.map((tier) => (
              <Row key={tier.id}>
                <td className={TD}><span className="font-medium">{tier.name}</span>{tier.id === palier.id && <><br /><Chip tone="noir">Palier courant</Chip></>}</td>
                <td className={TD}>{tier.from === 0 ? 'Dès l’adhésion' : `${tier.from} points`}</td>
                <td className={TD}><ul className="flex flex-col gap-1">{tier.perks.map((perk) => <li key={perk}>{perk}</li>)}</ul></td>
                <td className={TD}><div className="flex gap-3">
                  <button type="button" className="underline" onClick={() => edit(tier)}>Modifier</button>
                  <button type="button" className="underline text-[#8c1d18] disabled:opacity-50" disabled={config.saving}
                    onClick={() => config.remove((current) => current.filter((item) => item.id !== tier.id), 'Palier supprimé et liste enregistrée.')}>Supprimer</button>
                </div></td>
              </Row>
            ))}
          </Table>
        </Card>
      </div>

      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>La fidélité est calculée à partir des commandes; la création d’avantages ou de cadeaux automatiques dépend encore d’un service client connecté.</p>
      </div>
    </>
  )
}
