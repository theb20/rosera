import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { readProfile } from '../domain/lib/profile'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN_GHOST, INPUT, MUTED, TD } from '../ui/tokens'
import { dateCourte } from '../lib/stats'
import { useSearch } from '../lib/search'
import {
  exportAdminCustomersCsv,
  fetchAdminCustomers,
  type AdminCustomer,
  type CustomerSort,
  type CustomerStatus,
} from '../lib/api'

const PAGE_SIZE = 25

const TRIS: Array<{ value: CustomerSort; label: string }> = [
  { value: 'recent', label: 'Inscription, plus récente' },
  { value: 'ancien', label: 'Inscription, plus ancienne' },
  { value: 'depense', label: 'Montant dépensé' },
  { value: 'commandes', label: 'Nombre de commandes' },
  { value: 'nom', label: 'Nom' },
]

const STATUTS: Array<{ value: CustomerStatus | ''; label: string }> = [
  { value: '', label: 'Tous les états' },
  { value: 'actif', label: 'Comptes actifs' },
  { value: 'bloque', label: 'Comptes bloqués' },
  { value: 'anonymise', label: 'Fiches anonymisées' },
]

/**
 * Clients.
 *
 * La liste, ses filtres et ses agrégats viennent du serveur : les montants
 * ne comptent que les commandes payées, et le compte des commandes porte
 * sur la base entière, pas sur la page affichée.
 */
export default function Customers() {
  const [items, setItems] = useState<AdminCustomer[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [statut, setStatut] = useState<CustomerStatus | ''>('')
  const [etiquette, setEtiquette] = useState('')
  const [tri, setTri] = useState<CustomerSort>('recent')
  const [loading, setLoading] = useState(true)
  const [exportEnCours, setExportEnCours] = useState(false)
  const [error, setError] = useState('')
  const profil = useMemo(() => readProfile(), [])
  const { query } = useSearch()

  const filtres = useMemo(
    () => ({ limit: PAGE_SIZE, offset, search: query, statut, etiquette, tri }),
    [offset, query, statut, etiquette, tri],
  )

  const charger = useCallback(() => {
    setLoading(true)
    setError('')
    fetchAdminCustomers(filtres)
      .then((page) => {
        setItems(page.items)
        setTotal(page.total)
        setTags(page.tags)
      })
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Impossible de charger les clients.'),
      )
      .finally(() => setLoading(false))
  }, [filtres])

  useEffect(() => {
    charger()
  }, [charger])

  // Un filtre qui change remet à la première page : rester à l'offset 120
  // d'une sélection qui n'a plus que huit lignes afficherait un tableau vide.
  useEffect(() => {
    setOffset(0)
  }, [query, statut, etiquette, tri])

  const exporter = async () => {
    setExportEnCours(true)
    setError('')
    try {
      await exportAdminCustomersCsv(filtres)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'L’export a échoué.')
    } finally {
      setExportEnCours(false)
    }
  }

  const pageStart = total === 0 ? 0 : offset + 1
  const pageEnd = Math.min(offset + PAGE_SIZE, total)

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle={`${total} client${total === 1 ? '' : 's'} dans la sélection.`}
        action={
          <button type="button" className={BTN_GHOST} disabled={exportEnCours || total === 0} onClick={exporter}>
            <Download size={15} aria-hidden="true" />
            {exportEnCours ? 'Export en cours…' : 'Exporter en CSV'}
          </button>
        }
      />
      <SourceNotice source="serveur" />

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]">
          {error}{' '}
          <button type="button" className="underline" onClick={charger}>
            Réessayer
          </button>
        </div>
      )}

      {profil.email && (
        <Card
          className="mb-4"
          title="Compte ouvert sur ce poste"
          subtitle="Le profil enregistré dans ce navigateur, qu’il ait commandé ou non."
        >
          <dl className="grid grid-cols-4 gap-4 max-md:grid-cols-2">
            <div>
              <dt className={MUTED}>Nom</dt>
              <dd className="mt-1 text-[13px]">{`${profil.firstName} ${profil.lastName}`.trim() || '—'}</dd>
            </div>
            <div>
              <dt className={MUTED}>E-mail</dt>
              <dd className="mt-1 text-[13px]">{profil.email}</dd>
            </div>
            <div>
              <dt className={MUTED}>Téléphone</dt>
              <dd className="mt-1 text-[13px]">{profil.phone || '—'}</dd>
            </div>
            <div>
              <dt className={MUTED}>Programme</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {profil.member ? (
                  <Chip tone="noir">Membre depuis le {dateCourte(profil.memberSince)}</Chip>
                ) : (
                  <Chip>Non adhérent</Chip>
                )}
                {profil.newsletter && <Chip>E-mail accepté</Chip>}
                {profil.sms && <Chip>SMS accepté</Chip>}
              </dd>
            </div>
          </dl>
        </Card>
      )}

      <Card className="mb-4">
        <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
          <label className="block">
            <span className={MUTED}>État du compte</span>
            <select
              className={`${INPUT} mt-1`}
              value={statut}
              onChange={(e) => setStatut(e.target.value as CustomerStatus | '')}
            >
              {STATUTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={MUTED}>Étiquette</span>
            <select className={`${INPUT} mt-1`} value={etiquette} onChange={(e) => setEtiquette(e.target.value)}>
              <option value="">Toutes les étiquettes</option>
              {tags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
              {/* Le filtre en cours reste proposé même si la page affichée
                  ne contient plus aucune fiche qui le porte. */}
              {etiquette && !tags.includes(etiquette) && <option value={etiquette}>{etiquette}</option>}
            </select>
          </label>
          <label className="block">
            <span className={MUTED}>Trier par</span>
            <select className={`${INPUT} mt-1`} value={tri} onChange={(e) => setTri(e.target.value as CustomerSort)}>
              {TRIS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {tags.length === 0 && <p className={`${MUTED} mt-3`}>Aucune étiquette n’a encore été posée.</p>}
      </Card>

      <Card flush>
        <Table
          caption="Liste des clients"
          columns={['Client', 'État', 'Étiquettes', 'Commandes', 'Dépensé', 'Dernière commande']}
        >
          {items.length === 0 ? (
            <EmptyRow colSpan={6}>
              {loading
                ? 'Chargement des clients…'
                : query || statut || etiquette
                  ? 'Aucun client ne correspond à cette sélection.'
                  : 'Aucun client enregistré.'}
            </EmptyRow>
          ) : (
            items.map((c) => {
              const nom = `${c.firstName} ${c.lastName}`.trim()
              return (
                <Row key={c.id}>
                  <td className={TD}>
                    <Link
                      to={`/clients/${encodeURIComponent(c.id)}`}
                      className="block font-medium underline-offset-4 hover:underline"
                    >
                      {nom || c.email || c.id}
                    </Link>
                    <span className="text-[12px] text-ardoise">{c.email || '—'}</span>
                    {c.phone && <span className="block text-[12px] text-ardoise">{c.phone}</span>}
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {c.status === 'bloque' && <Chip tone="alerte">Bloqué</Chip>}
                      {c.status === 'anonymise' && <Chip tone="noir">Anonymisée</Chip>}
                      {c.status === 'actif' && <Chip>Actif</Chip>}
                      {c.suppressed && <Chip tone="alerte">Courrier suspendu</Chip>}
                    </div>
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {c.tags.length === 0 ? <span className={MUTED}>—</span> : c.tags.map((t) => <Chip key={t}>{t}</Chip>)}
                    </div>
                  </td>
                  <td className={TD}>{c.orders}</td>
                  <td className={TD}>{formatPrice(c.spent)}</td>
                  <td className={TD}>{c.lastOrderAt ? dateCourte(c.lastOrderAt) : '—'}</td>
                </Row>
              )
            })
          )}
        </Table>
        <div className="flex items-center justify-between border-t border-filet px-6 py-3">
          <span className={MUTED}>
            Affichage {pageStart}–{pageEnd} sur {total} clients
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
              className="rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40"
            >
              Précédent
            </button>
            <button
              type="button"
              disabled={offset + PAGE_SIZE >= total || loading}
              onClick={() => setOffset((v) => v + PAGE_SIZE)}
              className="rounded border border-filet px-3 py-1.5 text-[12px] disabled:opacity-40"
            >
              Suivant
            </button>
          </div>
        </div>
      </Card>
    </>
  )
}
