import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Mail, RefreshCw, Send } from 'lucide-react'
import { adminApi } from '../lib/api'
import Card from '../ui/Card'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN_GHOST, FOCUS, MUTED, TD } from '../ui/tokens'

/*
 * File des demandes d'avis.
 *
 * Les demandes partent par Kundello, un service tiers. Sans cet écran, savoir
 * si une demande est partie supposait d'ouvrir les journaux de l'hébergeur :
 * une intégration dont on ne peut vérifier l'état que par les logs est une
 * intégration qu'on n'ose pas toucher.
 *
 * Ce tableau dit ce que la boutique a transmis et ce que Kundello a répondu.
 * Il ne dit pas si la cliente a reçu l'e-mail ni si elle a laissé un avis :
 * cela se passe chez Kundello, et l'afficher ici serait une fausse assurance.
 */

interface Demande {
  id: string
  email: string
  nom: string
  commande: string
  produits: number
  statut: 'en-attente' | 'envoye' | 'abandonne'
  tentatives: number
  prochainEssai?: string
  derniereErreur?: string
  creeLe: string
  modifieLe: string
  service: string
}

interface FileAvis {
  configure: boolean
  compteurs: Record<string, number>
  demandes: Demande[]
  limites: { declencheur: string; maxTentatives: number }
}

const VIDE: FileAvis = {
  configure: false,
  compteurs: {},
  demandes: [],
  limites: { declencheur: 'livree', maxTentatives: 6 },
}

const ETATS: Record<Demande['statut'], { libelle: string; ton: 'gris' | 'noir' | 'alerte' }> = {
  'en-attente': { libelle: 'En attente', ton: 'gris' },
  envoye: { libelle: 'Transmise', ton: 'noir' },
  abandonne: { libelle: 'Abandonnée', ton: 'alerte' },
}

const FILTRES: Array<{ cle: string; label: string }> = [
  { cle: '', label: 'Toutes' },
  { cle: 'en-attente', label: 'En attente' },
  { cle: 'envoye', label: 'Transmises' },
  { cle: 'abandonne', label: 'Abandonnées' },
]

const quand = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString('fr-FR', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'

export default function ReviewInvitations() {
  const [file, setFile] = useState<FileAvis>(VIDE)
  const [filtre, setFiltre] = useState('')
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState('')

  const charger = useCallback(async () => {
    setChargement(true)
    setErreur('')
    try {
      const requete = filtre ? `?statut=${filtre}` : ''
      setFile(await adminApi<FileAvis>(`/v1/admin/avis-demandes${requete}`))
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'La file n’a pas pu être chargée.')
      setFile(VIDE)
    } finally {
      setChargement(false)
    }
  }, [filtre])

  useEffect(() => {
    void charger()
  }, [charger])

  const { compteurs } = file
  const total = (compteurs['en-attente'] ?? 0) + (compteurs.envoye ?? 0) + (compteurs.abandonne ?? 0)

  return (
    <div className="mt-6">
      <Card
        title="Demandes d’avis envoyées aux clientes"
        subtitle="Une commande passée en « livrée » déclenche la demande. Kundello l’envoie ensuite, après le délai réglé chez lui."
        action={
          <button type="button" onClick={() => void charger()} className={`${BTN_GHOST} ${FOCUS}`}>
            <RefreshCw size={16} aria-hidden="true" /> Actualiser
          </button>
        }
        flush
      >
        {!file.configure && !chargement && (
          <p
            role="status"
            className="mx-6 mt-5 flex items-start gap-2 rounded-lg border border-filet bg-surface-muted px-4 py-3 text-[13px] text-encre"
          >
            <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              Aucun identifiant Kundello n’est configuré sur le serveur (<code>KUNDELLO_AUTH</code>).
              Tant qu’il manque, aucune demande n’est mise en file et rien n’est transmis.
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 px-6 py-4">
          {FILTRES.map((option) => (
            <button
              key={option.cle || 'toutes'}
              type="button"
              onClick={() => setFiltre(option.cle)}
              aria-pressed={filtre === option.cle}
              className={`h-8 rounded px-3 text-[13px] transition-colors ${
                filtre === option.cle ? 'bg-noir font-medium text-white' : 'text-encre hover:bg-fond'
              }`}
            >
              {option.label}
              {option.cle && (compteurs[option.cle] ?? 0) > 0 && (
                <span className={filtre === option.cle ? ' text-white/70' : ' text-ardoise'}>
                  {' '}
                  · {compteurs[option.cle]}
                </span>
              )}
            </button>
          ))}
          <span className={`ml-auto ${MUTED}`}>
            {total} demande{total === 1 ? '' : 's'} depuis la mise en service.
          </span>
        </div>

        {erreur && (
          <p role="alert" className="mx-6 mb-4 rounded-lg bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
            {erreur}
          </p>
        )}

        {chargement ? (
          <p className={`px-6 pb-5 ${MUTED}`}>Lecture de la file…</p>
        ) : (
          <Table
            caption="Demandes d’avis transmises au service tiers"
            columns={['Cliente', 'Commande', 'État', 'Essais', 'Dernier mouvement']}
          >
            {file.demandes.length === 0 ? (
              <EmptyRow colSpan={5}>
                Aucune demande. Elle apparaît ici dès qu’une commande passe en « livrée ».
              </EmptyRow>
            ) : (
              file.demandes.map((demande) => (
                <Row key={demande.id}>
                  <td className={TD}>
                    <div className="font-medium text-encre">{demande.nom || demande.email}</div>
                    <div className={MUTED}>{demande.email}</div>
                  </td>
                  <td className={TD}>
                    <div className="text-encre">{demande.commande}</div>
                    <div className={MUTED}>
                      {demande.produits === 0
                        ? 'Avis boutique seulement'
                        : `Boutique + ${demande.produits} produit${demande.produits > 1 ? 's' : ''}`}
                    </div>
                  </td>
                  <td className={TD}>
                    <Chip tone={ETATS[demande.statut].ton}>{ETATS[demande.statut].libelle}</Chip>
                    {demande.statut === 'envoye' && (
                      <div className={`mt-1 flex items-center gap-1 ${MUTED}`}>
                        <Send size={12} aria-hidden="true" /> remise à {demande.service}
                      </div>
                    )}
                  </td>
                  <td className={TD}>
                    {demande.tentatives} / {file.limites.maxTentatives}
                    {demande.prochainEssai && (
                      <div className={MUTED}>reprise {quand(demande.prochainEssai)}</div>
                    )}
                  </td>
                  <td className={TD}>
                    {quand(demande.modifieLe)}
                    {/* Le motif est la seule chose qui dise quoi corriger: il
                        est montré tel quel, réponse du service comprise. */}
                    {demande.derniereErreur && (
                      <div className="mt-1 text-[12px] text-status-danger-text">{demande.derniereErreur}</div>
                    )}
                  </td>
                </Row>
              ))
            )}
          </Table>
        )}

        <p className={`flex items-start gap-2 border-t border-filet-clair px-6 py-4 ${MUTED}`}>
          <Mail size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            « Transmise » veut dire que {file.limites.maxTentatives > 0 ? 'Kundello' : 'le service'} a
            accepté la cliente et ses articles — pas que l’e-mail est arrivé ni qu’un avis a été
            laissé. Cela se suit depuis Kundello.
          </span>
        </p>
      </Card>
    </div>
  )
}
