import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../domain/config'
import { readOrders } from '../domain/lib/orders'
import { readProfile } from '../domain/lib/profile'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { MUTED, TD } from '../ui/tokens'
import { clients, dateCourte } from '../lib/stats'
import { matches, useSearch } from '../lib/search'

/**
 * Clients.
 *
 * Il n’y a pas de base de clients : il y a des commandes, et chaque
 * commande porte des coordonnées. Une adresse e-mail vaut donc une
 * personne. C’est imparfait — une même personne qui commande avec deux
 * adresses compte double — et l’écran le dit plutôt que de laisser croire
 * à un fichier client qui n’existe pas.
 */
export default function Customers() {
  const orders = useMemo(() => readOrders(), [])
  const liste = useMemo(() => clients(orders), [orders])
  const profil = useMemo(() => readProfile(), [])
  const { query } = useSearch()

  const filtres = liste.filter((c) => matches(`${c.nom} ${c.email} ${c.phone}`, query))

  return (
    <>
      <PageHeader
        title="Clients"
        subtitle="Déduits des commandes : une adresse e-mail, une personne."
      />
      <SourceNotice source="locale" fichier="rosera-commandes · rosera-profil" />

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

      <Card flush>
        <Table
          caption="Liste des clients"
          columns={['Client', 'Téléphone', 'Commandes', 'Total dépensé', 'Dernière commande']}
        >
          {filtres.length === 0 ? (
            <EmptyRow colSpan={5}>
              {liste.length === 0
                ? 'Personne n’a encore commandé depuis ce navigateur.'
                : 'Aucun client ne correspond à cette recherche.'}
            </EmptyRow>
          ) : (
            filtres.map((c) => (
              <Row key={c.email}>
                <td className={TD}>
                  <span className="block font-medium">{c.nom || '—'}</span>
                  <a href={`mailto:${c.email}`} className="text-[12px] text-ardoise underline-offset-4 hover:underline">
                    {c.email}
                  </a>
                </td>
                <td className={TD}>{c.phone || '—'}</td>
                <td className={TD}>
                  <div className="flex flex-wrap gap-1.5">
                    {c.commandes.map((o) => (
                      <Link key={o.number} to={`/commandes/${o.number}`}>
                        <Chip>{o.number}</Chip>
                      </Link>
                    ))}
                  </div>
                </td>
                <td className={TD}>{formatPrice(c.total)}</td>
                <td className={TD}>{dateCourte(c.derniere)}</td>
              </Row>
            ))
          )}
        </Table>
      </Card>
    </>
  )
}
