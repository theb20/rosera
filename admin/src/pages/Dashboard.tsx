import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Package, ShoppingBag, TrendingUp, Users } from 'lucide-react'
import { formatPrice } from '../domain/config'
import { PRODUCTS } from '../domain/data/products'
import { STATUS_LABEL, readOrders, type OrderStatus } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { StatusBadge } from '../ui/Badge'
import { BTN_GHOST, TD } from '../ui/tokens'
import { articles, chiffre, clients, dateCourte, meilleuresVentes, panierMoyen, parJour, parStatut } from '../lib/stats'

/**
 * Tableau de bord.
 *
 * Tout vient des commandes réellement enregistrées. Rien n’est inventé
 * pour remplir un graphique : une boutique qui n’a pas encore vendu
 * affiche zéro, parce que zéro est l’information juste. Des chiffres de
 * démonstration dans un outil de pilotage, c’est la porte ouverte à une
 * décision prise sur du vent.
 */
export default function Dashboard() {
  const orders = useMemo(() => readOrders(), [])

  const ca = chiffre(orders)
  const encaissementNonConfigure = orders.some((order) => order.paymentStatus === 'not_configured')
  const moyen = panierMoyen(orders)
  const statuts = parStatut(orders)
  const ventes = meilleuresVentes(orders, 5)
  const serie = parJour(orders, 14)
  const sommet = Math.max(...serie.map((s) => s.montant), 1)
  const recentes = [...orders].slice(0, 6)

  return (
    <>
      <PageHeader
        title="Tableau de bord"
        subtitle="L’activité de la boutique, d’après les commandes enregistrées sur le serveur."
      />
      <SourceNotice source="serveur" />
      {encaissementNonConfigure && (
        <p role="status" className="mb-6 rounded-lg border border-[#e5d7b4] bg-[#fffaf0] px-5 py-4 text-[13px] leading-relaxed text-ardoise">
          Les demandes enregistrées ne sont pas des encaissements. Aucun prestataire de paiement n’est configuré;
          le chiffre d’affaires réalisé n’est donc pas disponible.
        </p>
      )}

      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2 max-sm:grid-cols-1">
        <StatTile
          label="Chiffre d’affaires"
          value={encaissementNonConfigure ? '—' : formatPrice(ca)}
          hint={encaissementNonConfigure ? 'Paiement non configuré; aucun encaissement vérifiable' : 'Commandes payées uniquement'}
          icon={<TrendingUp size={18} />}
        />
        <StatTile
          label="Commandes"
          value={orders.length}
          hint={`${statuts['en-attente']} en attente de traitement`}
          icon={<ShoppingBag size={18} />}
        />
        <StatTile
          label="Panier moyen"
          value={moyen === null ? '—' : formatPrice(Math.round(moyen))}
          hint={
            moyen === null
              ? 'Aucune commande encaissée'
              : `${articles(orders)} article${articles(orders) === 1 ? '' : 's'} vendu${articles(orders) === 1 ? '' : 's'}`
          }
          icon={<Package size={18} />}
        />
        <StatTile
          label="Clients"
          value={clients(orders).length}
          hint={`${PRODUCTS.length} références au catalogue`}
          icon={<Users size={18} />}
        />
      </div>

      <div className="mt-6 grid grid-cols-3 gap-4 max-xl:grid-cols-1">
        <Card
          className="col-span-2 max-xl:col-span-1"
          title="Quatorze derniers jours"
          subtitle="Chiffre d’affaires par jour, commandes annulées exclues."
          action={
            <Link to="/statistiques" className={BTN_GHOST}>
              Analyser
            </Link>
          }
        >
          {/*
            Histogramme en CSS plutôt qu’une bibliothèque de graphiques :
            quinze barres ne justifient pas 90 Ko de dépendance. Les jours
            sans vente restent présents, à zéro — les retirer donnerait une
            courbe qui laisse croire à une activité continue.
          */}
          <div className="flex h-[180px] items-end gap-1.5" role="img" aria-label={`Chiffre d’affaires des quatorze derniers jours. Total ${formatPrice(ca)}.`}>
            {serie.map((s) => (
              <div key={s.jour} className="group relative flex h-full flex-1 flex-col justify-end">
                <div
                  className="rounded-t bg-noir transition-opacity group-hover:opacity-70"
                  style={{ height: `${Math.max((s.montant / sommet) * 100, s.montant > 0 ? 3 : 1)}%` }}
                />
                <span className="pointer-events-none absolute -top-7 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded bg-noir px-2 py-1 text-[11px] text-white group-hover:block">
                  {formatPrice(s.montant)}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-ardoise">
            <span>{serie[0].date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}</span>
            <span>Aujourd’hui</span>
          </div>
        </Card>

        <Card title="Par statut" subtitle="Où en sont les commandes.">
          <ul className="flex flex-col gap-3">
            {(Object.keys(statuts) as OrderStatus[]).map((s) => (
              <li key={s} className="flex items-center justify-between gap-3">
                <StatusBadge status={s} label={STATUS_LABEL[s]} />
                <span className="text-[15px] text-encre">{statuts[s]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card
          flush
          title="Dernières commandes"
          action={
            <Link to="/commandes" className={BTN_GHOST}>
              Tout voir
            </Link>
          }
        >
          <Table caption="Les six dernières commandes" columns={['Numéro', 'Client', 'Date', 'Total', 'Statut']}>
            {recentes.length === 0 ? (
              <EmptyRow colSpan={5}>Aucune commande n’a encore été passée.</EmptyRow>
            ) : (
              recentes.map((o) => (
                <Row key={o.number}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <Link to={`/commandes/${o.number}`} className="font-medium underline-offset-4 hover:underline">
                      {o.number}
                    </Link>
                  </td>
                  <td className={TD}>{`${o.contact.firstName} ${o.contact.lastName}`.trim() || '—'}</td>
                  <td className={TD}>{dateCourte(o.placedAt)}</td>
                  <td className={TD}>{formatPrice(o.totals.total)}</td>
                  <td className={TD}>
                    <StatusBadge status={o.status} label={STATUS_LABEL[o.status]} />
                  </td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card
          flush
          title="Meilleures ventes"
          subtitle="D’après les lignes de commande."
          action={
            <Link to="/statistiques" className={BTN_GHOST}>
              Tout voir
            </Link>
          }
        >
          <Table caption="Les cinq produits les plus vendus" columns={['Produit', 'Unités', 'Chiffre']}>
            {ventes.length === 0 ? (
              <EmptyRow colSpan={3}>Rien de vendu pour l’instant.</EmptyRow>
            ) : (
              ventes.map((v) => (
                <Row key={v.productId}>
                  <td className={TD}>
                    <Link to={`/produits/${v.productId}`} className="underline-offset-4 hover:underline">
                      {v.name}
                    </Link>
                  </td>
                  <td className={TD}>{v.qty}</td>
                  <td className={TD}>{formatPrice(v.revenu)}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>
      </div>
    </>
  )
}
