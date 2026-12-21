import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CreditCard, ExternalLink, Info, RefreshCw, ShieldCheck } from 'lucide-react'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { SkeletonText } from '../ui/Skeleton'
import { BTN, BTN_GHOST, FOCUS, MUTED, TD } from '../ui/tokens'
import { formatPrice } from '../domain/config'
import {
  chargerEtatPaiement,
  chargerRappels,
  chargerTentatives,
  compterAttention,
  demandeAttention,
  expliquerTentative,
  FILTRES_TENTATIVE,
  lancerReconciliation,
  libelleIssue,
  LIBELLES_TENTATIVE,
  messageConfiguration,
  quand,
  resumeReconciliation,
  type EtatPaiementEnLigne,
  type PageTentatives,
  type RappelRecu,
  type StatutTentative,
  type Tentative,
} from '../lib/paiementsEnLigne'

/*
 * Rubrique « Paiement en ligne ».
 *
 * Elle répond à une question que personne d’autre ne peut trancher : une
 * cliente affirme avoir payé, et le registre est vide — que s’est-il passé ?
 * Sans cet écran, y répondre supposerait d’ouvrir les journaux de
 * l’hébergeur, et une intégration qu’on ne peut vérifier que par les logs est
 * une intégration que personne n’ose toucher.
 *
 * Trois partis pris d’affichage :
 *
 *   — « Aboutie » et « inscrite au registre » sont deux colonnes distinctes,
 *     pas une seule. Le prestataire peut dire « payé » sans que la boutique
 *     ait rien encaissé : montant divergent, prix non confirmé, dépassement.
 *     Les confondre donnerait une fausse assurance, et c’est exactement le
 *     cas qu’on vient chercher ici.
 *
 *   — « Incertaine » n’est pas affiché comme un échec. Il veut dire « on ne
 *     sait pas ». GeniusPay ne connaissant aucune idempotence, on ne réémet
 *     jamais une création : dire « échec » ici pousserait à refaire payer
 *     quelqu’un qui a peut-être déjà payé.
 *
 *   — Le mode réel est signalé en permanence. GeniusPay n’a pas d’adresse
 *     d’essai distincte ; seul le préfixe des clés sépare l’argent réel du
 *     bac à sable, et rien d’autre à l’écran ne le dirait.
 */
export default function OnlinePayments() {
  const [etat, setEtat] = useState<EtatPaiementEnLigne>()
  const [page, setPage] = useState<PageTentatives>()
  const [rappels, setRappels] = useState<RappelRecu[]>()
  const [filtre, setFiltre] = useState<StatutTentative | ''>('')
  const [erreur, setErreur] = useState('')
  const [chargement, setChargement] = useState(true)
  const [reconciliation, setReconciliation] = useState(false)
  const [resume, setResume] = useState('')

  const charger = useCallback(
    async (statut: StatutTentative | '') => {
      setChargement(true)
      setErreur('')
      try {
        const [unEtat, unePage, desRappels] = await Promise.all([
          chargerEtatPaiement(),
          chargerTentatives(statut),
          chargerRappels('', 25),
        ])
        setEtat(unEtat)
        setPage(unePage)
        setRappels(desRappels.items)
      } catch (cause: unknown) {
        setErreur(cause instanceof Error ? cause.message : 'Le serveur est injoignable.')
      } finally {
        setChargement(false)
      }
    },
    [],
  )

  useEffect(() => {
    void charger(filtre)
  }, [charger, filtre])

  const reconcilier = async () => {
    setReconciliation(true)
    setResume('')
    setErreur('')
    try {
      const rapport = await lancerReconciliation()
      setResume(resumeReconciliation(rapport))
      await charger(filtre)
    } catch (cause: unknown) {
      setErreur(cause instanceof Error ? cause.message : 'La vérification a échoué.')
    } finally {
      setReconciliation(false)
    }
  }

  const avis = etat ? messageConfiguration(etat) : null
  const tentatives = page?.items ?? []
  const attention = compterAttention(tentatives)

  return (
    <>
      <PageHeader
        title="Paiement en ligne"
        subtitle="Les tentatives de paiement GeniusPay, et ce que la boutique en a réellement encaissé."
      />
      <SourceNotice source="serveur" />

      {avis && (
        <div
          role={avis.ton === 'alerte' ? 'alert' : undefined}
          className="mt-5 flex items-start gap-3 rounded-lg border border-filet-clair bg-surface-muted px-5 py-4"
        >
          <span aria-hidden="true" className="mt-0.5 shrink-0 text-ardoise">
            {avis.ton === 'alerte' ? <AlertTriangle size={16} /> : <Info size={16} />}
          </span>
          <p className="text-[13px] leading-relaxed text-encre">{avis.texte}</p>
        </div>
      )}

      {erreur && (
        <p role="alert" className="mt-5 rounded-lg border border-filet-clair bg-surface-muted px-5 py-4 text-[13px] text-encre">
          {erreur}
        </p>
      )}

      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Passerelle"
          value={etat ? (etat.active ? (etat.sandbox ? 'Essai' : 'Production') : 'Éteinte') : '—'}
          hint={etat?.active ? `Minimum ${formatPrice(etat.minimumAmount)}` : 'Aucune clé configurée'}
          icon={<CreditCard size={16} />}
        />
        <StatTile
          label="Rappels signés"
          value={etat ? (etat.webhookConfigured ? 'Oui' : 'Non') : '—'}
          hint={etat?.webhookConfigured ? 'Les rappels sont authentifiés' : 'Tous les rappels sont refusés'}
          icon={<ShieldCheck size={16} />}
        />
        <StatTile
          label="Vérification auto"
          value={etat ? (etat.reconcileMinutes > 0 ? `${etat.reconcileMinutes} min` : 'Éteinte') : '—'}
          hint="Relecture des tentatives restées ouvertes"
          icon={<RefreshCw size={16} />}
        />
        <StatTile
          label="À regarder"
          value={attention}
          hint={attention === 0 ? 'Rien ne réclame d’intervention' : 'Tentatives douteuses ou non inscrites'}
          icon={<AlertTriangle size={16} />}
        />
      </div>

      <Card
        className="mt-5"
        title="Tentatives de paiement"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="filtre-tentatives">
              Filtrer par état
            </label>
            <select
              id="filtre-tentatives"
              value={filtre}
              onChange={(event) => setFiltre(event.target.value as StatutTentative | '')}
              className={`${BTN_GHOST} ${FOCUS}`}
            >
              {FILTRES_TENTATIVE.map((option) => (
                <option key={option.valeur || 'toutes'} value={option.valeur}>
                  {option.libelle}
                </option>
              ))}
            </select>
            <button type="button" onClick={reconcilier} disabled={reconciliation || !etat?.active} className={`${BTN} ${FOCUS}`}>
              {reconciliation ? 'Vérification…' : 'Vérifier maintenant'}
            </button>
          </div>
        }
      >
        {resume && <p className={`${MUTED} mb-4`}>{resume}</p>}
        {chargement && !page ? (
          <SkeletonText lines={4} />
        ) : (
          <Table
            caption="Tentatives de paiement en ligne"
            columns={['Commande', 'Montant', 'État', 'Registre', 'Référence', 'Ouverte le', '']}
          >
            {tentatives.length === 0 ? (
              <EmptyRow colSpan={7}>
                {filtre
                  ? 'Aucune tentative dans cet état.'
                  : 'Aucune tentative de paiement en ligne pour le moment.'}
              </EmptyRow>
            ) : (
              tentatives.map((tentative) => <LigneTentative key={tentative.id} tentative={tentative} />)
            )}
          </Table>
        )}
      </Card>

      <Card className="mt-5" title="Derniers rappels reçus">
        <p className={`${MUTED} mb-4`}>
          Un rappel signé dit où regarder, pas qu’un paiement a eu lieu : chacun déclenche une relecture chez le
          prestataire, et c’est elle qui décide d’un encaissement.
        </p>
        {chargement && !rappels ? (
          <SkeletonText lines={3} />
        ) : (
          <Table caption="Rappels GeniusPay" columns={['Événement', 'Référence', 'Reçu le', 'Traité le', 'Issue']}>
            {!rappels || rappels.length === 0 ? (
              <EmptyRow colSpan={5}>Aucun rappel reçu pour le moment.</EmptyRow>
            ) : (
              rappels.map((rappel) => (
                <Row key={rappel.id}>
                  <td className={TD}>{rappel.event || '—'}</td>
                  <td className={`${TD} font-mono text-[12px]`}>{rappel.reference || '—'}</td>
                  <td className={TD}>{quand(rappel.receivedAt)}</td>
                  <td className={TD}>{quand(rappel.processedAt)}</td>
                  <td className={TD}>{libelleIssue(rappel.outcome)}</td>
                </Row>
              ))
            )}
          </Table>
        )}
      </Card>
    </>
  )
}

function LigneTentative({ tentative }: { tentative: Tentative }) {
  const alerte = demandeAttention(tentative)
  return (
    <Row>
      <td className={`${TD} font-medium`}>{tentative.orderNumber || '—'}</td>
      <td className={TD}>{formatPrice(tentative.amount)}</td>
      <td className={TD}>
        <Chip tone={alerte ? 'alerte' : tentative.status === 'abouti' ? 'noir' : 'gris'}>
          {LIBELLES_TENTATIVE[tentative.status] ?? tentative.status}
        </Chip>
        <span className="mt-1.5 block max-w-[280px] text-[12px] leading-relaxed text-ardoise">
          {expliquerTentative(tentative)}
        </span>
        {tentative.errorCode && (
          <span className="mt-1 block font-mono text-[11px] text-ardoise">{tentative.errorCode}</span>
        )}
      </td>
      <td className={TD}>{tentative.settled ? 'Inscrit' : '—'}</td>
      <td className={`${TD} font-mono text-[12px]`}>{tentative.reference || '—'}</td>
      <td className={TD}>{quand(tentative.createdAt)}</td>
      <td className={TD}>
        {tentative.checkoutUrl && tentative.status === 'en-cours' && (
          <a
            href={tentative.checkoutUrl}
            target="_blank"
            rel="noreferrer noopener"
            className={`inline-flex items-center gap-1.5 text-[12px] text-ardoise underline ${FOCUS}`}
          >
            Page de paiement
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </td>
    </Row>
  )
}
