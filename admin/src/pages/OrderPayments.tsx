import { useCallback, useEffect, useState } from 'react'
import { Banknote, RotateCcw } from 'lucide-react'
import { formatPrice } from '../domain/config'
import type { Order } from '../domain/lib/orders'
import Card from '../ui/Card'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, INPUT, MUTED, TD } from '../ui/tokens'
import { dateLongue } from '../lib/stats'
import {
  ETAT_MOUVEMENT,
  ETAT_PAIEMENT,
  enregistrerEncaissement,
  enregistrerRemboursement,
  lireRegistre,
  type Registre,
} from '../lib/ordersAdmin'

/**
 * Registre d’encaissement d’une commande.
 *
 * Aucune passerelle n’est branchée : cet écran ne déclenche pas de
 * paiement, il enregistre ce que la boutique a réellement reçu. C’est
 * exactement ce qui se passe aujourd’hui — espèces remises au livreur,
 * transfert Wave ou Orange Money constaté sur le téléphone. Le jour où un
 * prestataire sera branché, il écrira dans le même registre.
 *
 * Un encaissement « en attente » n’est pas de l’argent reçu : il ne solde
 * rien et ne fait partir aucun reçu. La distinction est faite par le
 * serveur, pas ici.
 */
export default function OrderPayments({ order }: { order: Order }) {
  const [registre, setRegistre] = useState<Registre | null>(null)
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const [canal, setCanal] = useState('')
  const [montant, setMontant] = useState('')
  const [reference, setReference] = useState('')
  const [etat, setEtat] = useState<'paid' | 'pending' | 'failed'>('paid')
  const [genre, setGenre] = useState<'encaissement' | 'remboursement'>('encaissement')

  const charger = useCallback(() => {
    setChargement(true)
    setErreur('')
    lireRegistre(order.number)
      .then(setRegistre)
      .catch((cause: unknown) =>
        setErreur(cause instanceof Error ? cause.message : 'Impossible de lire le registre.'),
      )
      .finally(() => setChargement(false))
  }, [order.number])

  useEffect(() => {
    charger()
  }, [charger])

  // Le reste dû alimente le champ: le cas courant est d'encaisser
  // exactement ce qui reste, et le resaisir à la main invite à la faute.
  useEffect(() => {
    if (registre && montant === '') setMontant(String(registre.due))
  }, [registre, montant])

  const tarifee = order.pricingStatus === 'confirmed'

  const enregistrer = async () => {
    setEnvoi(true)
    setErreur('')
    try {
      const saisie = {
        provider: canal.trim(),
        amount: Number.parseInt(montant, 10) || 0,
        reference: reference.trim(),
        ...(genre === 'encaissement' ? { status: etat } : {}),
      }
      const suite =
        genre === 'encaissement'
          ? await enregistrerEncaissement(order.number, saisie)
          : await enregistrerRemboursement(order.number, saisie)
      setRegistre(suite)
      setReference('')
      setMontant(String(suite.due))
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'L’enregistrement a échoué.')
    } finally {
      setEnvoi(false)
    }
  }

  if (!tarifee) {
    return (
      <Card title="Encaissement" subtitle="Rien ne peut être encaissé tant que le prix n’est pas arrêté.">
        <p className={MUTED}>
          Confirmez d’abord la commande à son prix : encaisser un montant que personne n’a confirmé n’aurait
          pas de pièce justificative.
        </p>
      </Card>
    )
  }

  return (
    <Card
      flush
      title="Encaissement"
      subtitle={
        registre
          ? `${ETAT_PAIEMENT[registre.status]} · ${formatPrice(registre.paid - registre.refunded)} sur ${formatPrice(registre.total)}`
          : 'Lecture du registre…'
      }
    >
      <div className="border-b border-filet-clair px-6 py-5">
        {erreur && (
          <div role="alert" className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#8c1d18]">
            {erreur}
          </div>
        )}

        <div className="mb-4 flex gap-2">
          {(['encaissement', 'remboursement'] as const).map((valeur) => (
            <button
              key={valeur}
              type="button"
              className={genre === valeur ? BTN : BTN_GHOST}
              onClick={() => setGenre(valeur)}
            >
              {valeur === 'encaissement' ? (
                <Banknote size={15} aria-hidden="true" />
              ) : (
                <RotateCcw size={15} aria-hidden="true" />
              )}
              {valeur === 'encaissement' ? 'Encaisser' : 'Rembourser'}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-4 gap-4 max-lg:grid-cols-2">
          <label className="block">
            <span className={MUTED}>Canal</span>
            <input
              className={`${INPUT} mt-1`}
              list="canaux-de-paiement"
              value={canal}
              placeholder="Wave, espèces…"
              onChange={(e) => setCanal(e.target.value)}
            />
            <datalist id="canaux-de-paiement">
              {['Wave', 'Orange Money', 'MTN Mobile Money', 'Espèces', 'Virement', 'Carte bancaire'].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className="block">
            <span className={MUTED}>Montant</span>
            <input
              type="number"
              min={1}
              className={`${INPUT} mt-1`}
              value={montant}
              onChange={(e) => setMontant(e.target.value)}
            />
          </label>
          <label className="block">
            <span className={MUTED}>Référence</span>
            <input
              className={`${INPUT} mt-1`}
              value={reference}
              placeholder="N° de transaction"
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          {genre === 'encaissement' ? (
            <label className="block">
              <span className={MUTED}>État</span>
              <select
                className={`${INPUT} mt-1`}
                value={etat}
                onChange={(e) => setEtat(e.target.value as 'paid' | 'pending' | 'failed')}
              >
                <option value="paid">Encaissé</option>
                <option value="pending">En attente</option>
                <option value="failed">Refusé</option>
              </select>
            </label>
          ) : (
            <div />
          )}
        </div>

        <p className="mt-3 text-[12px] leading-relaxed text-ardoise">
          {genre === 'encaissement'
            ? '« Encaissé » envoie le reçu à la cliente et attribue un numéro. « En attente » n’encaisse rien et n’envoie rien. « Refusé » la prévient que le paiement n’est pas passé.'
            : 'Le remboursement est annoncé à la cliente, en totalité ou en partie selon ce qui reste.'}
        </p>

        <button
          type="button"
          className={`${BTN} mt-4`}
          disabled={envoi || canal.trim() === '' || !(Number.parseInt(montant, 10) > 0)}
          onClick={() => void enregistrer()}
        >
          {envoi ? 'Enregistrement…' : genre === 'encaissement' ? 'Enregistrer l’encaissement' : 'Enregistrer le remboursement'}
        </button>
      </div>

      <Table
        caption="Mouvements enregistrés"
        columns={['Date', 'Canal', 'État', 'Montant', 'Reçu', 'Constaté par']}
      >
        {!registre || registre.movements.length === 0 ? (
          <EmptyRow colSpan={6}>
            {chargement ? 'Lecture du registre…' : 'Aucun mouvement enregistré sur cette commande.'}
          </EmptyRow>
        ) : (
          registre.movements.map((m) => (
            <Row key={m.id}>
              <td className={TD}>{dateLongue(m.createdAt)}</td>
              <td className={TD}>
                {m.provider}
                {m.reference && <span className="block text-[12px] text-ardoise">{m.reference}</span>}
              </td>
              <td className={TD}>
                {m.kind === 'remboursement' ? (
                  <Chip tone="noir">Remboursement</Chip>
                ) : m.status === 'paid' ? (
                  <Chip tone="noir">{ETAT_MOUVEMENT.paid}</Chip>
                ) : m.status === 'failed' ? (
                  <Chip tone="alerte">{ETAT_MOUVEMENT.failed}</Chip>
                ) : (
                  <Chip>{ETAT_MOUVEMENT[m.status] ?? m.status}</Chip>
                )}
              </td>
              <td className={TD}>
                {m.kind === 'remboursement' ? '−' : ''}
                {formatPrice(m.amount)}
              </td>
              <td className={TD}>{m.receipt || '—'}</td>
              <td className={TD}>{m.recordedBy}</td>
            </Row>
          ))
        )}
      </Table>

      {registre && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-filet px-6 py-3 text-[13px]">
          <span className={MUTED}>
            Encaissé {formatPrice(registre.paid)}
            {registre.refunded > 0 && ` · remboursé ${formatPrice(registre.refunded)}`}
          </span>
          <span className={registre.due > 0 ? 'font-medium text-encre' : MUTED}>
            {registre.due > 0 ? `Reste à régler ${formatPrice(registre.due)}` : 'Commande soldée'}
          </span>
        </div>
      )}
    </Card>
  )
}
