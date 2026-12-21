import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Clock,
  Copy,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Stethoscope,
  X,
} from 'lucide-react'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { SkeletonText } from '../ui/Skeleton'
import { BTN, BTN_GHOST, BTN_TEXT, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'
import {
  apercu,
  chargerMessagesSms,
  chargerStatistiquesSms,
  chargerStatutSms,
  compterSegments,
  envoyerSms,
  etatPagination,
  ETATS_SMS,
  FILTRES_SMS,
  masquerNumero,
  messageErreurReseau,
  messageErreurSms,
  NATURES_SMS,
  quand,
  resumeSegments,
  resumeSonde,
  testerPasserelleSms,
  verifierSaisieNumero,
  type MessageSms,
  type PageSms,
  type StatistiquesSms,
  type StatutPasserelle,
  type StatutSms,
} from '../lib/sms'

/*
 * Rubrique SMS.
 *
 * Elle existe pour la même raison que la file des demandes d'avis : sans
 * elle, savoir si un SMS est parti supposerait d'ouvrir les journaux de
 * l'hébergeur, et une intégration qu'on ne peut vérifier que par les logs est
 * une intégration qu'on n'ose pas toucher. Un SMS coûte de l'argent à chaque
 * envoi, ce qui rend la question « est-il parti ? » plus pressante encore que
 * pour un e-mail.
 *
 * Trois partis pris d'affichage :
 *
 *   — « Envoyé » et « Livré » sont deux colonnes de compte distinctes, pas une
 *     seule. « Envoyé » veut dire que la passerelle a accepté le message;
 *     « livré », que le téléphone l'a reçu. Les confondre donnerait une
 *     fausse assurance, exactement comme pour les demandes d'avis.
 *
 *   — Le coût est annoncé avant l'envoi, pas après. Un « é » ajouté à un
 *     message plein triple la facture, et cela ne se devine pas à la saisie.
 *
 *   — Le numéro complet n'est montré que dans le détail d'un message, jamais
 *     dans la liste : un écran de back-office se projette en réunion et se
 *     photographie.
 */

const ONGLETS_NATURE: Array<{ cle: '' | 'manuel' | 'test' | 'automatique'; label: string }> = [
  { cle: '', label: 'Toutes natures' },
  { cle: 'manuel', label: 'Envois manuels' },
  { cle: 'test', label: 'Tests' },
  { cle: 'automatique', label: 'Déclencheurs' },
]

const TAILLE_PAGE = 25

/** Bouton de copie. Le retour visuel est indispensable : sans lui, rien ne
 *  distingue un clic qui a copié d'un clic qui n'a rien fait. */
function BoutonCopier({ valeur, intitule }: { valeur: string; intitule: string }) {
  const [copie, setCopie] = useState(false)

  useEffect(() => {
    if (!copie) return
    const minuterie = window.setTimeout(() => setCopie(false), 1800)
    return () => window.clearTimeout(minuterie)
  }, [copie])

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(valeur)
      setCopie(true)
    } catch {
      // Le presse-papiers est refusé hors contexte sécurisé et dans certains
      // navigateurs. Plutôt que d'échouer en silence, on sélectionne : la
      // personne finit son geste au clavier.
      const zone = document.createElement('textarea')
      zone.value = valeur
      zone.setAttribute('readonly', '')
      zone.style.position = 'fixed'
      zone.style.opacity = '0'
      document.body.append(zone)
      zone.select()
      try {
        setCopie(document.execCommand('copy'))
      } catch {
        setCopie(false)
      }
      zone.remove()
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copier()}
      title={`Copier ${intitule}`}
      aria-label={copie ? `${intitule} copié` : `Copier ${intitule}`}
      className={`${FOCUS} inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-ardoise transition-colors hover:bg-surface-muted hover:text-encre`}
    >
      {copie ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  )
}

/** Détail d'un message. C'est le seul endroit où le numéro complet paraît. */
function DetailMessage({ message, onFermer }: { message: MessageSms; onFermer: () => void }) {
  const etat = ETATS_SMS[message.statut]
  return (
    <Card
      title="Détail du message"
      subtitle={`${NATURES_SMS[message.nature]} · ${quand(message.creeLe)}`}
      action={
        <button type="button" onClick={onFermer} className={`${BTN_TEXT} ${FOCUS}`}>
          <X size={16} aria-hidden="true" /> Fermer
        </button>
      }
      className="mb-6"
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 max-md:grid-cols-1">
        <div className="min-w-0">
          <dt className={MUTED}>Destinataire</dt>
          <dd className="mt-1 flex items-center gap-1 text-[13px] text-encre">
            <span className="min-w-0 break-all font-medium tabular-nums">{message.destinataire}</span>
            <BoutonCopier valeur={message.destinataire} intitule="le numéro" />
          </dd>
        </div>
        <div className="min-w-0">
          <dt className={MUTED}>État</dt>
          <dd className="mt-1 text-[13px] text-encre">
            <Chip tone={etat.ton}>{etat.libelle}</Chip>
            <span className={`mt-1 block ${MUTED}`}>{etat.aide}</span>
          </dd>
        </div>
        <div className="min-w-0 col-span-2 max-md:col-span-1">
          <dt className={MUTED}>Message</dt>
          <dd className="mt-1 flex items-start gap-1">
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-lg border border-filet bg-surface-muted px-3 py-2 text-[13px] text-encre">
              {message.contenu}
            </p>
            <BoutonCopier valeur={message.contenu} intitule="le message" />
          </dd>
        </div>
        <div>
          <dt className={MUTED}>Coût</dt>
          <dd className="mt-1 text-[13px] tabular-nums text-encre">
            {message.segments} SMS facturé{message.segments > 1 ? 's' : ''}
          </dd>
        </div>
        <div>
          <dt className={MUTED}>Envoyé par</dt>
          <dd className="mt-1 break-all text-[13px] text-encre">{message.envoyePar || '—'}</dd>
        </div>
        <div>
          <dt className={MUTED}>Dernier mouvement</dt>
          <dd className="mt-1 text-[13px] text-encre">{quand(message.modifieLe)}</dd>
        </div>
        <div className="min-w-0">
          <dt className={MUTED}>Référence passerelle</dt>
          <dd className="mt-1 break-all text-[13px] tabular-nums text-encre">
            {message.identifiantDistant || '—'}
          </dd>
        </div>
        {message.codeErreur && (
          <div className="col-span-2 max-md:col-span-1">
            <dt className={MUTED}>Motif de l’échec</dt>
            <dd className="mt-1 rounded-lg bg-status-danger px-3 py-2 text-[13px] text-status-danger-text">
              {messageErreurSms(message.codeErreur, message.detailErreur)}
            </dd>
          </div>
        )}
      </dl>
    </Card>
  )
}

export default function Sms() {
  const [statut, setStatut] = useState<StatutPasserelle | null>(null)
  const [stats, setStats] = useState<StatistiquesSms | null>(null)
  const [page, setPage] = useState<PageSms | null>(null)

  const [filtreStatut, setFiltreStatut] = useState<StatutSms | ''>('')
  const [filtreNature, setFiltreNature] = useState<'' | 'manuel' | 'test' | 'automatique'>('')
  const [rechercheSaisie, setRechercheSaisie] = useState('')
  const [recherche, setRecherche] = useState('')
  const [decalage, setDecalage] = useState(0)

  const [chargementListe, setChargementListe] = useState(true)
  const [chargementStatut, setChargementStatut] = useState(true)
  const [erreur, setErreur] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [detail, setDetail] = useState<MessageSms | null>(null)

  const [destinataire, setDestinataire] = useState('')
  const [contenu, setContenu] = useState('')
  const [erreurNumero, setErreurNumero] = useState('')
  const [envoiEnCours, setEnvoiEnCours] = useState(false)
  const [testEnCours, setTestEnCours] = useState(false)
  const [confirmationCout, setConfirmationCout] = useState<{ segments: number } | null>(null)

  const maxSegments = statut?.maxSegments ?? 4

  const chargerEtat = useCallback(async () => {
    setChargementStatut(true)
    try {
      const [etat, mesures] = await Promise.all([chargerStatutSms(), chargerStatistiquesSms()])
      setStatut(etat)
      setStats(mesures)
    } catch (cause) {
      setErreur(messageErreurReseau(cause, 'L’état de la passerelle n’a pas pu être lu.'))
    } finally {
      setChargementStatut(false)
    }
  }, [])

  const chargerListe = useCallback(async () => {
    setChargementListe(true)
    try {
      setPage(
        await chargerMessagesSms({
          statut: filtreStatut,
          nature: filtreNature,
          recherche,
          limite: TAILLE_PAGE,
          decalage,
        }),
      )
    } catch (cause) {
      setErreur(messageErreurReseau(cause, 'Le registre des SMS n’a pas pu être lu.'))
      setPage({ messages: [], total: 0, limite: TAILLE_PAGE, decalage: 0 })
    } finally {
      setChargementListe(false)
    }
  }, [filtreStatut, filtreNature, recherche, decalage])

  useEffect(() => {
    void chargerEtat()
  }, [chargerEtat])

  useEffect(() => {
    void chargerListe()
  }, [chargerListe])

  // Un changement de filtre remet à la première page : rester à la page 4
  // d'une sélection qui n'en compte qu'une afficherait un tableau vide sans
  // dire pourquoi.
  useEffect(() => {
    setDecalage(0)
  }, [filtreStatut, filtreNature, recherche])

  const sonde = useMemo(() => resumeSonde(statut), [statut])
  const segments = useMemo(() => resumeSegments(contenu, maxSegments), [contenu, maxSegments])
  const pagination = useMemo(
    () => etatPagination(page?.total ?? 0, page?.limite ?? TAILLE_PAGE, page?.decalage ?? 0),
    [page],
  )

  const reinitialiserRetours = () => {
    setErreur('')
    setConfirmation('')
  }

  async function soumettre(confirme: boolean) {
    reinitialiserRetours()
    const refus = verifierSaisieNumero(destinataire)
    setErreurNumero(refus)
    if (refus) return
    if (!contenu.trim()) {
      setErreur('Écrivez le message à envoyer.')
      return
    }
    if (segments.bloquant) {
      setErreur(`Ce message occupe ${segments.texte}. La limite est de ${maxSegments} SMS.`)
      return
    }

    setEnvoiEnCours(true)
    try {
      const reponse = await envoyerSms(destinataire, contenu, confirme)
      setConfirmationCout(null)
      if (reponse.message.statut === 'echoue') {
        setErreur(messageErreurSms(reponse.code, reponse.message.detailErreur))
      } else {
        setConfirmation(
          `${messageErreurSms(reponse.code, reponse.lisible)} Destinataire : ${reponse.message.destinataireMasque}.`,
        )
        setContenu('')
        setDestinataire('')
      }
      await Promise.all([chargerListe(), chargerEtat()])
    } catch (cause) {
      // 409 « confirmation-requise » n'est pas une erreur : c'est une
      // question. L'écran affiche le coût et repropose le même envoi.
      const code =
        cause instanceof Error && 'status' in cause && Number((cause as { status?: number }).status) === 409
          ? 'confirmation-requise'
          : ''
      if (code) {
        setConfirmationCout({ segments: compterSegments(contenu).segments })
      } else {
        setErreur(messageErreurReseau(cause, 'L’envoi n’a pas abouti.'))
      }
    } finally {
      setEnvoiEnCours(false)
    }
  }

  async function tester() {
    reinitialiserRetours()
    const refus = verifierSaisieNumero(destinataire)
    setErreurNumero(refus)
    if (refus) {
      setErreur('Indiquez d’abord le numéro qui doit recevoir le message de test.')
      return
    }
    setTestEnCours(true)
    try {
      const reponse = await testerPasserelleSms(destinataire)
      if (reponse.message.statut === 'echoue') {
        setErreur(messageErreurSms(reponse.code, reponse.message.detailErreur))
      } else {
        setConfirmation(
          `Message de test ${
            reponse.message.statut === 'simule' ? 'enregistré (mode test, rien n’est parti)' : 'remis à la passerelle'
          } pour ${reponse.message.destinataireMasque}.`,
        )
      }
      await Promise.all([chargerListe(), chargerEtat()])
    } catch (cause) {
      setErreur(messageErreurReseau(cause, 'Le test n’a pas abouti.'))
    } finally {
      setTestEnCours(false)
    }
  }

  const compteur = (cle: StatutSms) => stats?.parStatut?.[cle] ?? 0

  const TONS_SONDE = {
    ok: 'border-filet bg-surface-muted text-encre',
    attention: 'border-status-warning-text/30 bg-status-warning text-status-warning-text',
    panne: 'border-status-danger-text/30 bg-status-danger text-status-danger-text',
  } as const

  return (
    <div>
      <PageHeader
        title="SMS"
        subtitle="Messages envoyés par la boutique, état de la passerelle et envoi manuel."
        action={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                reinitialiserRetours()
                void chargerEtat()
                void chargerListe()
              }}
              className={`${BTN_GHOST} ${FOCUS}`}
            >
              <RefreshCw size={16} aria-hidden="true" /> Actualiser
            </button>
          </div>
        }
      />
      <SourceNotice source="serveur" />

      {/* ── État de la passerelle ─────────────────────────────────── */}
      {chargementStatut && !statut ? (
        <div className="mb-6 rounded-2xl border border-filet bg-surface p-5">
          <SkeletonText lines={2} />
        </div>
      ) : (
        <section
          role="status"
          aria-live="polite"
          className={`mb-6 flex items-start gap-3 rounded-2xl border px-5 py-4 ${TONS_SONDE[sonde.ton]}`}
        >
          {sonde.ton === 'ok' ? (
            <CheckCheck size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-[14px] font-semibold">{sonde.titre}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed">{sonde.detail}</p>
            {statut && (
              <p className="mt-1 text-[12px] opacity-80">
                Indicatif par défaut +{statut.paysParDefaut || '—'}
                {statut.expediteur ? ` · expéditeur « ${statut.expediteur} »` : ''}
                {` · ${statut.maxSegments} SMS au plus par message`}
                {` · ${statut.cadence.parNumero} envois par numéro toutes les ${statut.cadence.parNumeroMinutes} min`}
              </p>
            )}
          </div>
        </section>
      )}

      {/* ── Cartes ────────────────────────────────────────────────── */}
      <div className="mb-6 grid grid-cols-4 gap-3 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <StatTile
          label="Envoyés"
          value={compteur('envoye')}
          hint="Acceptés par la passerelle. La réception n’est pas confirmée."
          icon={<Send size={18} />}
        />
        <StatTile
          label="Livrés"
          value={compteur('livre')}
          hint="Le téléphone a accusé réception."
          icon={<CheckCheck size={18} />}
        />
        <StatTile
          label="En attente"
          value={compteur('en-attente')}
          hint="Enregistrés, pas encore remis à la passerelle."
          icon={<Clock size={18} />}
        />
        <StatTile
          label="Échoués"
          value={compteur('echoue')}
          hint="Non partis. Le motif figure sur chaque ligne."
          icon={<AlertTriangle size={18} />}
        />
      </div>

      {stats && (
        <p className={`mb-6 ${MUTED}`}>
          {stats.segmentsEnvoyes} SMS facturé{stats.segmentsEnvoyes > 1 ? 's' : ''} au total ·{' '}
          {stats.sur7Jours} message{stats.sur7Jours > 1 ? 's' : ''} sur sept jours
          {compteur('simule') > 0 ? ` · ${compteur('simule')} simulé(s) en mode test` : ''}
          {stats.suppressions > 0
            ? ` · ${stats.suppressions} numéro(s) en liste de refus`
            : ''}
        </p>
      )}

      {/* ── Retours ───────────────────────────────────────────────── */}
      {erreur && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-3 rounded-lg bg-status-danger px-5 py-4 text-[13px] text-status-danger-text"
        >
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">{erreur}</span>
          <button type="button" onClick={() => setErreur('')} aria-label="Masquer l’erreur" className={`${FOCUS} rounded p-0.5`}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {confirmation && (
        <p
          role="status"
          className="mb-4 flex items-start gap-3 rounded-lg bg-status-success px-5 py-4 text-[13px] text-status-success-text"
        >
          <Check size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{confirmation}</span>
        </p>
      )}

      {detail && <DetailMessage message={detail} onFermer={() => setDetail(null)} />}

      {/* ── Formulaire d'envoi ────────────────────────────────────── */}
      <Card
        title="Envoyer un SMS"
        subtitle="Le message part immédiatement. Son coût est indiqué sous le champ, avant l’envoi."
        className="mb-6"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void soumettre(false)
          }}
          className="grid gap-4"
        >
          <div className="grid grid-cols-[320px_minmax(0,1fr)] gap-4 max-md:grid-cols-1">
            <div className="grid gap-1.5">
              <label htmlFor="sms-destinataire" className="text-[13px] font-medium text-encre">
                Numéro du destinataire
              </label>
              <input
                id="sms-destinataire"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder="07 12 34 56 78"
                value={destinataire}
                onChange={(event) => {
                  setDestinataire(event.target.value)
                  if (erreurNumero) setErreurNumero('')
                  setConfirmationCout(null)
                }}
                aria-invalid={erreurNumero ? true : undefined}
                aria-describedby={erreurNumero ? 'sms-destinataire-erreur' : 'sms-destinataire-aide'}
                className={`${INPUT} ${FOCUS} tabular-nums ${
                  erreurNumero ? 'border-status-danger-text focus:border-status-danger-text' : ''
                }`}
              />
              {erreurNumero ? (
                <p id="sms-destinataire-erreur" role="alert" className="text-xs text-status-danger-text">
                  {erreurNumero}
                </p>
              ) : (
                <p id="sms-destinataire-aide" className="text-xs text-ardoise">
                  Forme nationale ou internationale.
                  {destinataire.trim() ? ` Sera envoyé à ${masquerNumero(destinataire)}.` : ''}
                </p>
              )}
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="sms-contenu" className="text-[13px] font-medium text-encre">
                Message
              </label>
              <textarea
                id="sms-contenu"
                rows={4}
                value={contenu}
                placeholder="Votre commande RO-2026-0042 est prete au retrait."
                onChange={(event) => {
                  setContenu(event.target.value)
                  setConfirmationCout(null)
                }}
                aria-describedby="sms-contenu-cout"
                className={`${INPUT} ${FOCUS} min-h-24 resize-y py-2 leading-relaxed`}
              />
              <p
                id="sms-contenu-cout"
                className={`text-xs tabular-nums ${
                  segments.bloquant
                    ? 'text-status-danger-text'
                    : segments.avertissement
                      ? 'font-medium text-encre'
                      : 'text-ardoise'
                }`}
              >
                {segments.texte}
              </p>
            </div>
          </div>

          {/*
            La confirmation du coût n'apparaît que lorsqu'elle est due. Une
            confirmation posée à chaque envoi n'est plus lue au troisième.
          */}
          {confirmationCout && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-lg border border-status-warning-text/30 bg-status-warning px-4 py-3 text-[13px] text-status-warning-text"
            >
              <AlertTriangle size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1">
                Ce message sera facturé comme {confirmationCout.segments} SMS. Confirmer l’envoi ?
              </span>
              <button
                type="button"
                onClick={() => void soumettre(true)}
                disabled={envoiEnCours}
                className={`${BTN} ${FOCUS}`}
              >
                {envoiEnCours ? 'Envoi…' : `Confirmer (${confirmationCout.segments} SMS)`}
              </button>
              <button
                type="button"
                onClick={() => setConfirmationCout(null)}
                className={`${BTN_TEXT} ${FOCUS}`}
              >
                Annuler
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={envoiEnCours || testEnCours || segments.bloquant}
              className={`${BTN} ${FOCUS}`}
            >
              <Send size={16} aria-hidden="true" />
              {envoiEnCours ? 'Envoi en cours…' : 'Envoyer le message'}
            </button>
            <button
              type="button"
              onClick={() => void tester()}
              disabled={envoiEnCours || testEnCours}
              className={`${BTN_GHOST} ${FOCUS}`}
              title="Envoie un court message d’essai au numéro indiqué, par le même chemin qu’un envoi réel."
            >
              <Stethoscope size={16} aria-hidden="true" />
              {testEnCours ? 'Test en cours…' : 'Envoyer un SMS de test'}
            </button>
            {statut?.modeTest && (
              <span className={MUTED}>Mode test : rien ne partira réellement.</span>
            )}
          </div>
        </form>
      </Card>

      {/* ── Filtres ───────────────────────────────────────────────── */}
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filtrer par état">
        {FILTRES_SMS.map((option) => (
          <button
            key={option.cle || 'tous'}
            type="button"
            aria-pressed={filtreStatut === option.cle}
            onClick={() => setFiltreStatut(option.cle)}
            className={`${FOCUS} h-8 rounded-full px-3.5 text-[13px] transition-colors ${
              filtreStatut === option.cle
                ? 'bg-encre text-white'
                : 'border border-filet bg-surface text-encre hover:bg-surface-muted'
            }`}
          >
            {option.label}
            {option.cle && (
              <span className="ml-2 tabular-nums opacity-70">{compteur(option.cle)}</span>
            )}
          </button>
        ))}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          setRecherche(rechercheSaisie)
        }}
        className="mb-4 grid grid-cols-[minmax(0,1fr)_220px_auto] items-end gap-3 max-md:grid-cols-1"
      >
        <div className="grid gap-1.5">
          <label htmlFor="sms-recherche" className="text-[12px] font-medium text-encre">
            Rechercher
          </label>
          <input
            id="sms-recherche"
            type="search"
            placeholder="Numéro ou texte du message"
            value={rechercheSaisie}
            onChange={(event) => setRechercheSaisie(event.target.value)}
            className={`${INPUT} ${FOCUS}`}
          />
        </div>
        <label className="grid gap-1.5 text-[12px] font-medium text-encre">
          Nature
          <select
            value={filtreNature}
            onChange={(event) =>
              setFiltreNature(event.target.value as '' | 'manuel' | 'test' | 'automatique')
            }
            aria-label="Filtrer par nature d’envoi"
            className={`${INPUT} ${FOCUS}`}
          >
            {ONGLETS_NATURE.map((option) => (
              <option key={option.cle || 'toutes'} value={option.cle}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button type="submit" className={`${BTN_GHOST} ${FOCUS}`}>
            <Search size={16} aria-hidden="true" /> Chercher
          </button>
          {(recherche || filtreStatut || filtreNature) && (
            <button
              type="button"
              onClick={() => {
                setRechercheSaisie('')
                setRecherche('')
                setFiltreStatut('')
                setFiltreNature('')
              }}
              className={`${BTN_TEXT} ${FOCUS}`}
            >
              Tout effacer
            </button>
          )}
        </div>
      </form>

      {/* ── Liste : tableau en large, cartes en étroit ─────────────── */}
      <Card flush>
        {chargementListe ? (
          <div className="px-6 py-5">
            <SkeletonText lines={4} />
          </div>
        ) : (
          <>
            <div className="max-md:hidden">
              <Table
                caption="Derniers SMS envoyés par la boutique"
                columns={['Destinataire', 'Message', 'État', 'Coût', 'Envoyé par', 'Date', '']}
              >
                {(page?.messages.length ?? 0) === 0 ? (
                  <EmptyRow colSpan={7}>
                    {recherche || filtreStatut || filtreNature
                      ? 'Aucun message ne correspond à cette recherche.'
                      : 'Aucun SMS n’a encore été envoyé. Le premier apparaîtra ici.'}
                  </EmptyRow>
                ) : (
                  page?.messages.map((message) => (
                    <Row key={message.id}>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>
                        {message.destinataireMasque || message.destinataire}
                      </td>
                      <td className={`${TD} max-w-[320px]`}>
                        <span className="block break-words">{apercu(message.contenu)}</span>
                        {message.codeErreur && (
                          <span className="mt-1 block text-[12px] text-status-danger-text">
                            {messageErreurSms(message.codeErreur, message.detailErreur)}
                          </span>
                        )}
                      </td>
                      <td className={TD}>
                        <Chip tone={ETATS_SMS[message.statut].ton}>
                          {ETATS_SMS[message.statut].libelle}
                        </Chip>
                      </td>
                      <td className={`${TD} tabular-nums`}>{message.segments}</td>
                      <td className={`${TD} break-all`}>{message.envoyePar || '—'}</td>
                      <td className={`${TD} whitespace-nowrap`}>{quand(message.creeLe)}</td>
                      <td className={TD}>
                        <button
                          type="button"
                          onClick={() => setDetail(message)}
                          className={`${BTN_TEXT} ${FOCUS}`}
                        >
                          Détails
                        </button>
                      </td>
                    </Row>
                  ))
                )}
              </Table>
            </div>

            {/*
              En écran étroit, un tableau de sept colonnes défile
              horizontalement et devient illisible. Les mêmes données sont
              présentées en cartes, dans le même ordre.
            */}
            <ul className="grid gap-3 px-4 py-4 md:hidden">
              {(page?.messages.length ?? 0) === 0 ? (
                <li className="px-2 py-10 text-center text-[13px] text-ardoise">
                  {recherche || filtreStatut || filtreNature
                    ? 'Aucun message ne correspond à cette recherche.'
                    : 'Aucun SMS n’a encore été envoyé.'}
                </li>
              ) : (
                page?.messages.map((message) => (
                  <li key={message.id} className="rounded-xl border border-filet p-4">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-all text-[13px] font-medium tabular-nums text-encre">
                        {message.destinataireMasque || message.destinataire}
                      </span>
                      <Chip tone={ETATS_SMS[message.statut].ton}>
                        {ETATS_SMS[message.statut].libelle}
                      </Chip>
                    </div>
                    <p className="mt-2 break-words text-[13px] text-encre">{apercu(message.contenu, 120)}</p>
                    {message.codeErreur && (
                      <p className="mt-2 rounded bg-status-danger px-2 py-1 text-[12px] text-status-danger-text">
                        {messageErreurSms(message.codeErreur, message.detailErreur)}
                      </p>
                    )}
                    <p className={`mt-2 ${MUTED}`}>
                      {quand(message.creeLe)} · {message.segments} SMS · {NATURES_SMS[message.nature]}
                    </p>
                    <button
                      type="button"
                      onClick={() => setDetail(message)}
                      className={`${BTN_TEXT} ${FOCUS} mt-1 px-0`}
                    >
                      Détails
                    </button>
                  </li>
                ))
              )}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-filet-clair px-6 py-4">
              <span className={`${MUTED} tabular-nums`}>{pagination.resume}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pagination.precedentPossible}
                  onClick={() => setDecalage(Math.max(0, decalage - TAILLE_PAGE))}
                  className={`${BTN_GHOST} ${FOCUS}`}
                >
                  Précédent
                </button>
                <span className={`${MUTED} tabular-nums`}>
                  Page {pagination.page} / {pagination.pages}
                </span>
                <button
                  type="button"
                  disabled={!pagination.suivantPossible}
                  onClick={() => setDecalage(decalage + TAILLE_PAGE)}
                  className={`${BTN_GHOST} ${FOCUS}`}
                >
                  Suivant
                </button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* ── Déclencheurs, documentés et éteints ───────────────────── */}
      {statut && statut.declencheurs.length > 0 && (
        <Card
          title="Envois automatiques"
          subtitle="Préparés, documentés, et volontairement inactifs : aucun message ne part sans qu’on appuie sur un bouton."
          className="mt-6"
          flush
        >
          <ul className="divide-y divide-filet-clair">
            {statut.declencheurs.map((declencheur) => (
              <li key={declencheur.cle} className="px-6 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <MessageSquare size={15} aria-hidden="true" className="shrink-0 text-ardoise" />
                  <span className="text-[13px] font-medium text-encre">{declencheur.libelle}</span>
                  <Chip tone={declencheur.actif ? 'noir' : 'gris'}>
                    {declencheur.actif ? 'Actif' : 'Inactif'}
                  </Chip>
                </div>
                <p className="mt-2 break-words rounded border border-filet bg-surface-muted px-3 py-2 text-[12px] text-encre">
                  {declencheur.gabarit}
                </p>
                <p className={`mt-1 ${MUTED}`}>Consentement : {declencheur.consentement}</p>
              </li>
            ))}
          </ul>
          <p className={`border-t border-filet-clair px-6 py-4 ${MUTED}`}>
            Activer l’un de ces envois demande une intervention sur le serveur. Un déclencheur
            automatique envoie des messages facturés à de vraies personnes sans qu’on appuie sur un
            bouton : l’activation doit être une décision, pas un réglage.
          </p>
        </Card>
      )}
    </div>
  )
}
