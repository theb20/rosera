import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Ban, Clock, Download, Landmark, Scale, Wallet, XCircle } from 'lucide-react'
import { formatPrice } from '../domain/config'
import type { Currency } from '../domain/config'
import { adminApi } from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN_GHOST, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'

/*
 * Registre financier : chaque franc entré ou sorti, avec son état.
 *
 * La page Statistiques dit ce que la boutique a vendu, la Comptabilité ce
 * qu'elle a dépensé. Il manquait le journal : d'où vient et où va l'argent,
 * et surtout dans quel état. Un encaissement en attente, un paiement refusé,
 * une commande annulée et un remboursement ne pèsent pas pareil ; les
 * confondre donnerait une trésorerie flatteuse et fausse.
 *
 * Rien n'est calculé ici : le serveur tient le compte (`/v1/admin/finances`),
 * parce que les mouvements vivent dans une table que le navigateur ne peut
 * lire que commande par commande.
 */

interface Mouvement {
  id: string
  date: string
  sens: 'entree' | 'sortie'
  nature: 'encaissement' | 'remboursement' | 'depense'
  etat: string
  montant: number
  devise: string
  libelle: string
  commande?: string
  moyen?: string
  reference?: string
  recu?: string
  auteur?: string
  note?: string
  /** Part de TVA contenue dans ce mouvement. Absente pour une dépense. */
  tva?: number
}

interface Engagement {
  numero: string
  date: string
  statut: string
  total: number
  encaisse: number
  rembourse: number
  reste: number
  devise: string
}

interface Totaux {
  devise: string
  encaisse: number
  rembourse: number
  enAttente: number
  echoue: number
  depensesReglees: number
  depensesAnnulees: number
  resteAEncaisser: number
  commandesAnnulees: number
  soldeNet: number
  tvaCollectee: number
  tvaRemboursee: number
  tvaNette: number
}

interface Registre {
  debut: string
  fin: string
  totaux: Totaux[]
  mouvements: Mouvement[]
  engagements: Engagement[]
}

const VIDE: Registre = { debut: '', fin: '', totaux: [], mouvements: [], engagements: [] }

/** Libellé et ton de chaque état, pour que la lecture ne demande pas de glossaire. */
const ETATS: Record<string, { libelle: string; ton: 'gris' | 'noir' | 'alerte' }> = {
  encaisse: { libelle: 'Encaissé', ton: 'noir' },
  'en-attente': { libelle: 'En cours', ton: 'gris' },
  echoue: { libelle: 'Échoué', ton: 'alerte' },
  rembourse: { libelle: 'Remboursé', ton: 'alerte' },
  regle: { libelle: 'Réglée', ton: 'noir' },
  annule: { libelle: 'Annulée', ton: 'alerte' },
}

const NATURES: Record<Mouvement['nature'], string> = {
  encaissement: 'Encaissement',
  remboursement: 'Remboursement',
  depense: 'Dépense',
}

const STATUTS_COMMANDE: Record<string, string> = {
  'en-attente': 'En attente',
  confirmee: 'Confirmée',
  expediee: 'Expédiée',
  livree: 'Livrée',
  annulee: 'Annulée',
}

const dateCourte = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })

const leJour = (iso: string) => (iso ? iso.slice(0, 10) : '')

/** Un montant est toujours rendu dans sa propre devise, jamais convertie. */
const somme = (montant: number, devise: string) => formatPrice(montant, devise as Currency)

export default function FinancialLedger() {
  const aujourdhui = new Date().toISOString().slice(0, 10)
  const ilYA90Jours = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10)

  const [debut, setDebut] = useState(ilYA90Jours)
  const [fin, setFin] = useState(aujourdhui)
  const [registre, setRegistre] = useState<Registre>(VIDE)
  const [sens, setSens] = useState<'' | 'entree' | 'sortie'>('')
  const [etat, setEtat] = useState('')
  const [recherche, setRecherche] = useState('')
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState('')

  const charger = useCallback(async () => {
    setChargement(true)
    setErreur('')
    try {
      setRegistre(await adminApi<Registre>(`/v1/admin/finances?debut=${debut}&fin=${fin}`))
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'Le registre n’a pas pu être chargé.')
      setRegistre(VIDE)
    } finally {
      setChargement(false)
    }
  }, [debut, fin])

  useEffect(() => {
    void charger()
  }, [charger])

  const mouvements = useMemo(() => {
    const terme = recherche.trim().toLowerCase()
    return registre.mouvements.filter((m) => {
      if (sens && m.sens !== sens) return false
      if (etat && m.etat !== etat) return false
      if (!terme) return true
      return [m.libelle, m.commande, m.moyen, m.reference, m.recu, m.auteur]
        .some((champ) => (champ ?? '').toLowerCase().includes(terme))
    })
  }, [registre.mouvements, sens, etat, recherche])

  /** Les commandes encore dues, les plus lourdes d’abord. */
  const aRecouvrer = useMemo(
    () => registre.engagements.filter((e) => e.reste > 0).sort((a, b) => b.reste - a.reste),
    [registre.engagements],
  )
  const annulees = useMemo(
    () => registre.engagements.filter((e) => e.statut === 'annulee'),
    [registre.engagements],
  )

  function exporterCSV() {
    const entetes = ['Date', 'Sens', 'Nature', 'État', 'Montant', 'TVA', 'Devise', 'Libellé',
      'Commande', 'Moyen', 'Référence', 'Reçu', 'Saisi par', 'Note']
    const cellule = (valeur: string | number | undefined) =>
      `"${String(valeur ?? '').replace(/"/g, '""')}"`
    const lignes = mouvements.map((m) => [
      m.date, m.sens === 'entree' ? 'Entrée' : 'Sortie', NATURES[m.nature],
      ETATS[m.etat]?.libelle ?? m.etat, m.montant, m.tva ?? 0, m.devise, m.libelle,
      m.commande, m.moyen, m.reference, m.recu, m.auteur, m.note,
    ].map(cellule).join(','))
    const contenu = `\uFEFF${entetes.map(cellule).join(',')}\n${lignes.join('\n')}\n`
    const url = URL.createObjectURL(new Blob([contenu], { type: 'text/csv;charset=utf-8' }))
    const lien = document.createElement('a')
    lien.href = url
    lien.download = `registre-financier-${leJour(registre.debut)}-${leJour(registre.fin)}.csv`
    lien.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <PageHeader
        title="Registre financier"
        subtitle="Toutes les entrées et sorties d’argent, avec leur état : encaissé, en cours, échoué, remboursé ou annulé."
        action={
          <button
            type="button"
            onClick={exporterCSV}
            disabled={mouvements.length === 0}
            className={`${BTN_GHOST} ${FOCUS} disabled:opacity-40`}
          >
            <Download size={16} aria-hidden="true" /> Exporter en CSV
          </button>
        }
      />
      <SourceNotice source="serveur" fichier="API /v1/admin/finances · SQLite" />

      <Card title="Période" subtitle="Les mouvements sont datés du jour où l’argent a bougé.">
        <div className="flex flex-wrap items-end gap-4">
          <label className="grid gap-1">
            <span className={MUTED}>Du</span>
            <input type="date" value={debut} max={fin} onChange={(e) => setDebut(e.target.value)} className={INPUT} />
          </label>
          <label className="grid gap-1">
            <span className={MUTED}>Au</span>
            <input type="date" value={fin} min={debut} onChange={(e) => setFin(e.target.value)} className={INPUT} />
          </label>
        </div>
      </Card>

      {erreur && (
        <p role="alert" className="mt-4 rounded-lg bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
          {erreur}
        </p>
      )}

      {chargement && <p className={`mt-4 ${MUTED}`}>Établissement du registre…</p>}

      {!chargement && registre.totaux.length === 0 && !erreur && (
        <p className={`mt-4 ${MUTED}`}>Aucun mouvement sur cette période.</p>
      )}

      {registre.totaux.map((compte) => (
        <section key={compte.devise} className="mt-6">
          {registre.totaux.length > 1 && (
            <h2 className="mb-3 text-[15px] font-medium text-encre">Comptes en {compte.devise}</h2>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label="Encaissé"
              value={somme(compte.encaisse, compte.devise)}
              hint="Paiements aboutis, argent réellement reçu."
              icon={<ArrowDownLeft size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Sorti"
              value={somme(compte.rembourse + compte.depensesReglees, compte.devise)}
              hint={`Dont ${somme(compte.rembourse, compte.devise)} de remboursements.`}
              icon={<ArrowUpRight size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Solde net"
              value={somme(compte.soldeNet, compte.devise)}
              hint="Encaissé − remboursé − dépenses réglées."
              icon={<Scale size={18} aria-hidden="true" />}
            />
            <StatTile
              label="TVA collectée"
              value={somme(compte.tvaNette, compte.devise)}
              hint={
                compte.tvaRemboursee > 0
                  ? `${somme(compte.tvaCollectee, compte.devise)} encaissés, moins ${somme(compte.tvaRemboursee, compte.devise)} rendus.`
                  : 'Part de taxe des paiements aboutis, au prorata.'
              }
              icon={<Landmark size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Reste à encaisser"
              value={somme(compte.resteAEncaisser, compte.devise)}
              hint="Commandes non soldées. Pas encore de l’argent reçu."
              icon={<Clock size={18} aria-hidden="true" />}
            />
            <StatTile
              label="En cours de paiement"
              value={somme(compte.enAttente, compte.devise)}
              hint="Paiements engagés, pas encore aboutis."
              icon={<Wallet size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Paiements échoués"
              value={somme(compte.echoue, compte.devise)}
              hint="Refusés : jamais comptés comme reçus."
              icon={<XCircle size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Commandes annulées"
              value={somme(compte.commandesAnnulees, compte.devise)}
              hint="Suivies, mais jamais attendues."
              icon={<Ban size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Dépenses annulées"
              value={somme(compte.depensesAnnulees, compte.devise)}
              hint="Exclues du solde."
              icon={<Ban size={18} aria-hidden="true" />}
            />
          </div>
        </section>
      ))}

      <div className="mt-6">
        <Card
          title="Journal des mouvements"
          subtitle="Une ligne par mouvement d’argent réel. Les montants restent dans leur devise, jamais convertis."
          flush
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="registre-recherche">Rechercher</label>
              <input
                id="registre-recherche"
                type="search"
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Commande, moyen, reçu…"
                className={INPUT}
              />
              <label className="sr-only" htmlFor="registre-sens">Sens</label>
              <select
                id="registre-sens"
                value={sens}
                onChange={(e) => setSens(e.target.value as '' | 'entree' | 'sortie')}
                className={INPUT}
              >
                <option value="">Tous les sens</option>
                <option value="entree">Entrées</option>
                <option value="sortie">Sorties</option>
              </select>
              <label className="sr-only" htmlFor="registre-etat">État</label>
              <select id="registre-etat" value={etat} onChange={(e) => setEtat(e.target.value)} className={INPUT}>
                <option value="">Tous les états</option>
                {Object.entries(ETATS).map(([cle, { libelle }]) => (
                  <option key={cle} value={cle}>{libelle}</option>
                ))}
              </select>
            </div>
          }
        >
          <Table
            caption="Journal des entrées et sorties d’argent"
            columns={['Date', 'Sens', 'Nature', 'Libellé', 'Moyen', 'Référence', 'État', 'Montant']}
          >
            {mouvements.length === 0 ? (
              <EmptyRow colSpan={8}>
                {registre.mouvements.length === 0
                  ? 'Aucun mouvement sur cette période.'
                  : 'Aucun mouvement ne correspond à ces filtres.'}
              </EmptyRow>
            ) : (
              mouvements.map((m) => (
                <Row key={m.id}>
                  <td className={TD}>{dateCourte(m.date)}</td>
                  <td className={TD}>
                    {m.sens === 'entree' ? (
                      <span className="inline-flex items-center gap-1 text-encre">
                        <ArrowDownLeft size={14} aria-hidden="true" /> Entrée
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-ardoise">
                        <ArrowUpRight size={14} aria-hidden="true" /> Sortie
                      </span>
                    )}
                  </td>
                  <td className={TD}>{NATURES[m.nature]}</td>
                  <td className={TD}>
                    {m.libelle}
                    {m.note && <span className="block text-[12px] text-ardoise">{m.note}</span>}
                  </td>
                  <td className={TD}>{m.moyen || '—'}</td>
                  <td className={TD}>
                    {m.recu || m.reference || '—'}
                    {m.auteur && <span className="block text-[12px] text-ardoise">{m.auteur}</span>}
                  </td>
                  <td className={TD}>
                    <Chip tone={ETATS[m.etat]?.ton ?? 'gris'}>{ETATS[m.etat]?.libelle ?? m.etat}</Chip>
                  </td>
                  <td className={`${TD} whitespace-nowrap font-medium`}>
                    {m.sens === 'entree' ? '+' : '−'} {somme(m.montant, m.devise)}
                  </td>
                </Row>
              ))
            )}
          </Table>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card
          title="Reste à encaisser"
          subtitle="Commandes dont tout n’est pas réglé. Ce n’est pas encore de l’argent reçu."
          flush
        >
          <Table caption="Commandes non soldées" columns={['Commande', 'Date', 'Statut', 'Total', 'Encaissé', 'Reste']}>
            {aRecouvrer.length === 0 ? (
              <EmptyRow colSpan={6}>Toutes les commandes de la période sont soldées.</EmptyRow>
            ) : (
              aRecouvrer.map((e) => (
                <Row key={e.numero}>
                  <td className={TD}>{e.numero}</td>
                  <td className={TD}>{dateCourte(e.date)}</td>
                  <td className={TD}>{STATUTS_COMMANDE[e.statut] ?? e.statut}</td>
                  <td className={TD}>{somme(e.total, e.devise)}</td>
                  <td className={TD}>
                    {somme(e.encaisse, e.devise)}
                    {e.rembourse > 0 && (
                      <span className="block text-[12px] text-ardoise">
                        dont {somme(e.rembourse, e.devise)} remboursés
                      </span>
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap font-medium`}>{somme(e.reste, e.devise)}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>

        <Card
          title="Commandes annulées"
          subtitle="Suivies pour mémoire : elles n’entrent ni dans le solde, ni dans l’attendu."
          flush
        >
          <Table caption="Commandes annulées de la période" columns={['Commande', 'Date', 'Montant']}>
            {annulees.length === 0 ? (
              <EmptyRow colSpan={3}>Aucune commande annulée sur cette période.</EmptyRow>
            ) : (
              annulees.map((e) => (
                <Row key={e.numero}>
                  <td className={TD}>{e.numero}</td>
                  <td className={TD}>{dateCourte(e.date)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{somme(e.total, e.devise)}</td>
                </Row>
              ))
            )}
          </Table>
        </Card>
      </div>
    </>
  )
}
