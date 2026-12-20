import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, Download, LogOut, ShieldCheck, Trash2, X } from 'lucide-react'
import { STATUS_LABEL, type OrderStatus } from '../domain/lib/orders'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, BTN_TEXT, INPUT, MUTED, TD } from '../ui/tokens'
import { dateCourte, dateLongue } from '../lib/stats'
import {
  CUSTOMER_SEGMENT_LABELS,
  customerSegments,
  formatCustomerMoney,
  formatCustomerSpending,
} from '../lib/customerSegments'
import {
  addAdminCustomerNote,
  closeAdminCustomerSessions,
  deleteAdminCustomer,
  exportAdminCustomerData,
  fetchAdminCustomer,
  removeAdminCustomerNote,
  reopenAdminCustomerMail,
  setAdminCustomerStatus,
  setAdminCustomerTags,
  updateAdminCustomer,
  type CustomerDetail as Fiche,
  type CustomerStatus,
} from '../lib/api'

const NOTE_MAX = 2000
const RAISON_MAX = 300
const ETIQUETTES_MAX = 20

/**
 * Les vocabulaires des autres tables, traduits une fois.
 *
 * Un back-office qui affiche « livree » ou « published » demande à la
 * gérante de connaître le schéma de la base. La valeur brute est gardée en
 * dernier recours : un état inconnu doit se voir, pas disparaître.
 */
const AVIS_LABEL: Record<string, string> = {
  pending: 'À modérer',
  published: 'En ligne',
  rejected: 'Refusé',
}

const COURRIER_LABEL: Record<string, string> = {
  'en-attente': 'En attente d’envoi',
  envoye: 'Envoyé',
  abandonne: 'Abandonné',
}

const SUPPRESSION_LABEL: Record<string, string> = {
  rebond: 'adresse en rebond',
  plainte: 'plainte pour courrier indésirable',
  desabonnement: 'désabonnement',
}

const AUDIT_LABEL: Record<string, string> = {
  'customer-updated': 'Fiche modifiée',
  'customer-blocked': 'Compte bloqué',
  'customer-unblocked': 'Compte débloqué',
  'customer-sessions-closed': 'Sessions fermées',
  'customer-note-added': 'Note ajoutée',
  'customer-note-removed': 'Note retirée',
  'customer-tags-set': 'Étiquettes posées',
  'customer-mail-reopened': 'Envoi rouvert',
  'customer-anonymised': 'Fiche anonymisée',
  'customer-deleted': 'Fiche supprimée',
}

const lisible = (table: Record<string, string>, valeur: string) => table[valeur] ?? valeur

const STATUT_LABEL: Record<CustomerStatus, string> = {
  actif: 'Compte actif',
  bloque: 'Compte bloqué',
  anonymise: 'Fiche anonymisée',
}

/** Une ligne « intitulé : valeur », reprise des autres fiches du back-office. */
function Ligne({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2">
      <dt className="w-[150px] shrink-0 text-[13px] text-ardoise">{label}</dt>
      <dd className="min-w-0 text-[13px] text-encre">{children}</dd>
    </div>
  )
}

/**
 * Pastille d’état du compte.
 *
 * Jamais la couleur seule : chaque état porte son mot, et « bloqué » doit
 * se lire sans distinguer un rouge d’un gris.
 */
function EtatCompte({ statut }: { statut: CustomerStatus }) {
  if (statut === 'bloque') return <Chip tone="alerte">{STATUT_LABEL.bloque}</Chip>
  if (statut === 'anonymise') return <Chip tone="noir">{STATUT_LABEL.anonymise}</Chip>
  return <Chip>{STATUT_LABEL.actif}</Chip>
}

/**
 * Fiche cliente.
 *
 * Tout ce que la base sait rattacher à une personne, et les gestes qu’on
 * peut poser dessus. Les paniers abandonnés n’y figurent pas : la table
 * `carts` ne porte ni identifiant de cliente ni adresse, rien ne permet de
 * les rattacher. Mieux vaut le dire que d’afficher une section vide.
 */
export default function CustomerDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [fiche, setFiche] = useState<Fiche | null>(null)
  const [loading, setLoading] = useState(true)
  const [occupe, setOccupe] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const charger = useCallback(() => {
    setLoading(true)
    setError('')
    fetchAdminCustomer(id)
      .then(setFiche)
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Impossible de charger la fiche.'),
      )
      .finally(() => setLoading(false))
  }, [id])

  useEffect(() => {
    charger()
  }, [charger])

  /**
   * Exécute un geste et reprend la fiche que le serveur renvoie.
   *
   * Aucun état n’est deviné côté écran : c’est la réponse du serveur qui
   * fait foi, sinon un refus silencieux laisserait l’écran mentir.
   */
  const agir = useCallback(
    async (action: () => Promise<Fiche | void>, succes: string) => {
      setOccupe(true)
      setError('')
      setMessage('')
      try {
        const suite = await action()
        if (suite) setFiche(suite)
        else charger()
        setMessage(succes)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'L’opération a échoué.')
      } finally {
        setOccupe(false)
      }
    },
    [charger],
  )

  if (loading) return <PageHeader title="Fiche cliente" subtitle="Chargement depuis le serveur…" />

  if (!fiche) {
    return (
      <>
        <PageHeader
          title={error ? 'Fiche indisponible' : 'Fiche introuvable'}
          subtitle={error || `Aucune cliente ne porte l’identifiant ${id}.`}
        />
        <Card>
          {error && (
            <button type="button" onClick={charger} className={`${BTN} mb-4`}>
              Réessayer
            </button>
          )}
          <Link to="/clients" className={BTN}>
            Revenir aux clients
          </Link>
        </Card>
      </>
    )
  }

  const nom = `${fiche.firstName} ${fiche.lastName}`.trim()
  const anonyme = fiche.status === 'anonymise'
  const segments = customerSegments(fiche)

  return (
    <>
      <PageHeader
        title={nom || fiche.email || 'Cliente'}
        subtitle={
          <>
            Compte ouvert le {dateLongue(fiche.createdAt)}
            {fiche.updatedAt && ` · modifié le ${dateCourte(fiche.updatedAt)}`}
          </>
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/clients" className={BTN_TEXT}>
              <ArrowLeft size={15} aria-hidden="true" /> Tous les clients
            </Link>
            {!anonyme && fiche.email && (
              <button
                type="button"
                className={BTN_GHOST}
                disabled={occupe}
                onClick={() =>
                  agir(async () => {
                    await exportAdminCustomerData(fiche.id, fiche.email)
                  }, 'Export des données téléchargé.')
                }
              >
                <Download size={15} aria-hidden="true" /> Export des données
              </button>
            )}
          </div>
        }
      />
      <SourceNotice source="serveur" />

      {segments.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Segments de la cliente">
          <span className={MUTED}>Segments :</span>
          {segments.map((segment) => (
            <Chip key={segment} tone={segment === 'vip' ? 'noir' : undefined}>
              {CUSTOMER_SEGMENT_LABELS[segment]}
            </Chip>
          ))}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4 text-[13px] text-[#8c1d18]"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-filet bg-white px-5 py-4 text-[13px] text-encre"
        >
          <span>{message}</span>
          <button type="button" aria-label="Fermer" onClick={() => setMessage('')} className="text-ardoise">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="mb-4 grid grid-cols-5 gap-4 max-xl:grid-cols-3 max-lg:grid-cols-2 max-sm:grid-cols-1">
        <StatTile label="Commandes" value={fiche.orders} hint="Toutes commandes rattachées, annulations comprises." />
        <StatTile
          label="Dépensé"
          value={formatCustomerSpending(fiche.spendingByCurrency ?? [])}
          hint="Commandes payées et tarifées, séparées par devise."
        />
        <StatTile
          label="Panier moyen"
          value={formatCustomerSpending(fiche.spendingByCurrency ?? [], true)}
          hint="Moyenne des commandes payées et tarifées par devise."
        />
        <StatTile
          label="Dernière commande"
          value={fiche.lastOrderAt ? dateCourte(fiche.lastOrderAt) : '—'}
          hint={fiche.lastOrderAt ? undefined : 'Aucune commande enregistrée.'}
        />
        <StatTile
          label="Sessions ouvertes"
          value={fiche.sessions.length}
          hint={fiche.hasAccount ? 'Compte avec mot de passe.' : 'Fiche sans compte ouvert.'}
        />
      </div>

      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4 max-xl:grid-cols-1">
        <div className="flex flex-col gap-4">
          <Identite fiche={fiche} occupe={occupe} agir={agir} />
          <Commandes fiche={fiche} />
          <Avis fiche={fiche} />
          <Courrier fiche={fiche} occupe={occupe} agir={agir} />
          <Journal fiche={fiche} />
        </div>
        <div className="flex flex-col gap-4">
          <Acces fiche={fiche} occupe={occupe} agir={agir} />
          <Etiquettes fiche={fiche} occupe={occupe} agir={agir} />
          <Notes fiche={fiche} occupe={occupe} agir={agir} />
          <Effacement
            fiche={fiche}
            occupe={occupe}
            agir={agir}
            apresSuppression={() => navigate('/clients', { replace: true })}
          />
        </div>
      </div>
    </>
  )
}

type Agir = (action: () => Promise<Fiche | void>, succes: string) => Promise<void>

interface Bloc {
  fiche: Fiche
  occupe: boolean
  agir: Agir
}

/* ------------------------------------------------------------------ */
/* Identité et consentements                                           */
/* ------------------------------------------------------------------ */

function Identite({ fiche, occupe, agir }: Bloc) {
  const [brouillon, setBrouillon] = useState({
    email: fiche.email,
    firstName: fiche.firstName,
    lastName: fiche.lastName,
    phone: fiche.phone,
    newsletter: fiche.newsletter,
    sms: fiche.sms,
  })

  // Le serveur renvoie la fiche après chaque geste : le formulaire doit
  // suivre, sinon il réécrirait par-dessus une valeur qu'il ignore.
  useEffect(() => {
    setBrouillon({
      email: fiche.email,
      firstName: fiche.firstName,
      lastName: fiche.lastName,
      phone: fiche.phone,
      newsletter: fiche.newsletter,
      sms: fiche.sms,
    })
  }, [fiche])

  const anonyme = fiche.status === 'anonymise'
  const modifie =
    brouillon.email !== fiche.email ||
    brouillon.firstName !== fiche.firstName ||
    brouillon.lastName !== fiche.lastName ||
    brouillon.phone !== fiche.phone ||
    brouillon.newsletter !== fiche.newsletter ||
    brouillon.sms !== fiche.sms

  if (anonyme) {
    return (
      <Card title="Identité" subtitle="Cette fiche a été anonymisée : il n’y a plus de personne à modifier.">
        <dl>
          <Ligne label="État">
            <EtatCompte statut={fiche.status} />
          </Ligne>
          {fiche.statusChangedAt && <Ligne label="Anonymisée le">{dateLongue(fiche.statusChangedAt)}</Ligne>}
          <Ligne label="Commandes conservées">
            {fiche.orders} commande{fiche.orders === 1 ? '' : 's'}, rattachées à une fiche sans nom.
          </Ligne>
        </dl>
      </Card>
    )
  }

  return (
    <Card
      title="Identité et consentements"
      subtitle="Ce que la boutique enregistre sur la personne, et ce qu’elle a accepté de recevoir."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void agir(
            () => updateAdminCustomer(fiche.id, brouillon),
            'Fiche enregistrée.',
          )
        }}
      >
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <label className="block">
            <span className={MUTED}>Prénom</span>
            <input
              className={`${INPUT} mt-1`}
              value={brouillon.firstName}
              onChange={(e) => setBrouillon({ ...brouillon, firstName: e.target.value })}
            />
          </label>
          <label className="block">
            <span className={MUTED}>Nom</span>
            <input
              className={`${INPUT} mt-1`}
              value={brouillon.lastName}
              onChange={(e) => setBrouillon({ ...brouillon, lastName: e.target.value })}
            />
          </label>
          <label className="block">
            <span className={MUTED}>E-mail</span>
            <input
              type="email"
              required
              className={`${INPUT} mt-1`}
              value={brouillon.email}
              onChange={(e) => setBrouillon({ ...brouillon, email: e.target.value })}
            />
          </label>
          <label className="block">
            <span className={MUTED}>Téléphone</span>
            <input
              className={`${INPUT} mt-1`}
              value={brouillon.phone}
              onChange={(e) => setBrouillon({ ...brouillon, phone: e.target.value })}
            />
          </label>
        </div>
        <fieldset className="flex flex-wrap gap-6">
          <legend className={`${MUTED} mb-1`}>Courrier accepté</legend>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={brouillon.newsletter}
              onChange={(e) => setBrouillon({ ...brouillon, newsletter: e.target.checked })}
            />
            Lettre d’information
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={brouillon.sms}
              onChange={(e) => setBrouillon({ ...brouillon, sms: e.target.checked })}
            />
            SMS
          </label>
        </fieldset>
        <div className="flex items-center gap-2">
          <button type="submit" className={BTN} disabled={occupe || !modifie}>
            Enregistrer
          </button>
          {modifie && <span className={MUTED}>Modifications non enregistrées.</span>}
        </div>
      </form>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Compte et accès                                                     */
/* ------------------------------------------------------------------ */

function Acces({ fiche, occupe, agir }: Bloc) {
  const [raison, setRaison] = useState('')
  const anonyme = fiche.status === 'anonymise'
  const bloque = fiche.status === 'bloque'

  return (
    <Card title="Compte et accès" subtitle="L’état du compte prend effet immédiatement, sessions comprises.">
      <dl className="mb-4">
        <Ligne label="État">
          <EtatCompte statut={fiche.status} />
        </Ligne>
        {fiche.statusReason && <Ligne label="Motif">{fiche.statusReason}</Ligne>}
        {fiche.statusChangedAt && <Ligne label="Depuis le">{dateLongue(fiche.statusChangedAt)}</Ligne>}
        <Ligne label="Sessions ouvertes">
          {fiche.sessions.length === 0 ? (
            <span className={MUTED}>Aucune.</span>
          ) : (
            <ul className="space-y-1">
              {fiche.sessions.map((s) => (
                <li key={s.createdAt + s.expiresAt}>
                  Ouverte le {dateCourte(s.createdAt)}, valable jusqu’au {dateCourte(s.expiresAt)}
                </li>
              ))}
            </ul>
          )}
        </Ligne>
      </dl>

      {!anonyme && (
        <div className="flex flex-col gap-3 border-t border-filet-clair pt-4">
          {bloque ? (
            <button
              type="button"
              className={BTN_GHOST}
              disabled={occupe}
              onClick={() => void agir(() => setAdminCustomerStatus(fiche.id, 'actif'), 'Compte débloqué.')}
            >
              <ShieldCheck size={15} aria-hidden="true" /> Débloquer le compte
            </button>
          ) : (
            <>
              <label className="block">
                <span className={MUTED}>Motif du blocage (obligatoire)</span>
                <input
                  className={`${INPUT} mt-1`}
                  maxLength={RAISON_MAX}
                  value={raison}
                  placeholder="Impayés répétés, demande de la cliente…"
                  onChange={(e) => setRaison(e.target.value)}
                />
              </label>
              <button
                type="button"
                className={BTN_GHOST}
                disabled={occupe || raison.trim() === ''}
                onClick={() =>
                  void agir(async () => {
                    const suite = await setAdminCustomerStatus(fiche.id, 'bloque', raison.trim())
                    setRaison('')
                    return suite
                  }, 'Compte bloqué et sessions fermées.')
                }
              >
                <Ban size={15} aria-hidden="true" /> Bloquer le compte
              </button>
            </>
          )}
          <button
            type="button"
            className={BTN_GHOST}
            disabled={occupe || fiche.sessions.length === 0}
            onClick={() =>
              void agir(async () => {
                await closeAdminCustomerSessions(fiche.id)
              }, 'Toutes les sessions ont été fermées.')
            }
          >
            <LogOut size={15} aria-hidden="true" /> Déconnecter toutes les sessions
          </button>
          <p className="text-[12px] leading-relaxed text-ardoise">
            Le lien de réinitialisation de mot de passe n’est pas encore disponible : la boutique n’a pas
            de système de réinitialisation. En attendant, la cliente doit en faire la demande au service
            client.
          </p>
        </div>
      )}
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Étiquettes                                                          */
/* ------------------------------------------------------------------ */

function Etiquettes({ fiche, occupe, agir }: Bloc) {
  const [saisie, setSaisie] = useState('')
  const [liste, setListe] = useState<string[]>(fiche.tags)

  useEffect(() => setListe(fiche.tags), [fiche])

  // Une fiche anonymisée a vu ses étiquettes effacées. Lui en reposer
  // reconstituerait une donnée sur quelqu'un qui a demandé l'effacement.
  if (fiche.status === 'anonymise') {
    return (
      <Card title="Étiquettes" subtitle="Effacées avec le reste lors de l’anonymisation.">
        <p className={MUTED}>Il n’y a plus de personne à étiqueter sur cette fiche.</p>
      </Card>
    )
  }

  const ajouter = () => {
    const valeur = saisie.trim()
    if (!valeur) return
    if (liste.some((t) => t.toLowerCase() === valeur.toLowerCase())) {
      setSaisie('')
      return
    }
    setListe([...liste, valeur])
    setSaisie('')
  }

  const modifie = liste.join('\u0000') !== fiche.tags.join('\u0000')

  return (
    <Card title="Étiquettes" subtitle="Elles servent de filtre dans la liste des clients.">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {liste.length === 0 && <span className={MUTED}>Aucune étiquette.</span>}
        {liste.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded bg-fond px-2 py-0.5 text-[12px] text-ardoise">
            {tag}
            <button
              type="button"
              aria-label={`Retirer l’étiquette ${tag}`}
              onClick={() => setListe(liste.filter((t) => t !== tag))}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          className={INPUT}
          value={saisie}
          maxLength={40}
          placeholder="VIP, grossiste, à relancer…"
          disabled={liste.length >= ETIQUETTES_MAX}
          onChange={(e) => setSaisie(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              ajouter()
            }
          }}
        />
        <button type="button" className={BTN_GHOST} onClick={ajouter} disabled={liste.length >= ETIQUETTES_MAX}>
          Ajouter
        </button>
      </div>
      {liste.length >= ETIQUETTES_MAX && (
        <p className={`${MUTED} mt-2`}>Vingt étiquettes au maximum par fiche.</p>
      )}
      <button
        type="button"
        className={`${BTN} mt-3`}
        disabled={occupe || !modifie}
        onClick={() => void agir(() => setAdminCustomerTags(fiche.id, liste), 'Étiquettes enregistrées.')}
      >
        Enregistrer les étiquettes
      </button>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Notes internes                                                      */
/* ------------------------------------------------------------------ */

function Notes({ fiche, occupe, agir }: Bloc) {
  const [texte, setTexte] = useState('')

  // Même raison que pour les étiquettes : l'anonymisation a effacé les
  // notes, en écrire de nouvelles la défairait.
  if (fiche.status === 'anonymise') {
    return (
      <Card title="Notes internes" subtitle="Effacées avec le reste lors de l’anonymisation.">
        <p className={MUTED}>Il n’y a plus de personne sur qui écrire.</p>
      </Card>
    )
  }

  return (
    <Card
      title="Notes internes"
      subtitle="Signées et datées. Elles font partie des données personnelles et figurent dans l’export."
    >
      <form
        className="mb-4"
        onSubmit={(event) => {
          event.preventDefault()
          void agir(async () => {
            await addAdminCustomerNote(fiche.id, texte.trim())
            setTexte('')
          }, 'Note ajoutée.')
        }}
      >
        <textarea
          className="w-full rounded border border-filet px-3 py-2 text-[13px] outline-none focus:border-noir focus:ring-1 focus:ring-noir"
          rows={3}
          maxLength={NOTE_MAX}
          value={texte}
          placeholder="Ce qu’un collègue doit savoir avant de rappeler cette personne."
          onChange={(e) => setTexte(e.target.value)}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className={MUTED}>
            {texte.length}/{NOTE_MAX}
          </span>
          <button type="submit" className={BTN} disabled={occupe || texte.trim() === ''}>
            Ajouter la note
          </button>
        </div>
      </form>

      {fiche.notes.length === 0 ? (
        <p className={MUTED}>Aucune note sur cette fiche.</p>
      ) : (
        <ul className="space-y-3 border-t border-filet-clair pt-4">
          {fiche.notes.map((note) => (
            <li key={note.id}>
              <div className="flex items-start justify-between gap-3">
                <p className="whitespace-pre-wrap text-[13px] text-encre">{note.body}</p>
                <button
                  type="button"
                  aria-label="Retirer cette note"
                  className="shrink-0 text-ardoise"
                  disabled={occupe}
                  onClick={() =>
                    void agir(async () => {
                      await removeAdminCustomerNote(fiche.id, note.id)
                    }, 'Note retirée.')
                  }
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              <p className={`${MUTED} mt-1`}>
                {note.author} · {dateLongue(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Commandes, avis, courrier, journal                                  */
/* ------------------------------------------------------------------ */

function Commandes({ fiche }: { fiche: Fiche }) {
  return (
    <Card
      flush
      title="Commandes"
      subtitle="Rattachées par identifiant, ou à défaut par l’adresse figée dans la commande."
    >
      <Table caption="Commandes de la cliente" columns={['Numéro', 'Date', 'État', 'Paiement', 'Total']}>
        {fiche.orderLog.length === 0 ? (
          <EmptyRow colSpan={5}>Aucune commande rattachée à cette fiche.</EmptyRow>
        ) : (
          fiche.orderLog.map((o) => (
            <Row key={o.id}>
              <td className={TD}>
                <Link to={`/commandes/${o.number}`} className="underline-offset-4 hover:underline">
                  {o.number}
                </Link>
              </td>
              <td className={TD}>{dateCourte(o.placedAt)}</td>
              <td className={TD}>{STATUS_LABEL[o.status as OrderStatus] ?? o.status}</td>
              <td className={TD}>{o.paid ? <Chip tone="noir">Payée</Chip> : <Chip>Non payée</Chip>}</td>
              <td className={TD}>{formatCustomerMoney(o.total, o.currency)}</td>
            </Row>
          ))
        )}
      </Table>
      <p className="border-t border-filet px-6 py-3 text-[12px] text-ardoise">
        Les paniers abandonnés ne figurent pas ici : la table des paniers ne porte ni identifiant de
        cliente ni adresse, rien ne permet de les rattacher à une personne.
      </p>
    </Card>
  )
}

function Avis({ fiche }: { fiche: Fiche }) {
  if (fiche.reviews.length === 0) {
    return (
      <Card title="Avis" subtitle="Avis déposés par cette adresse.">
        <p className={MUTED}>Aucun avis déposé.</p>
      </Card>
    )
  }
  return (
    <Card flush title="Avis" subtitle="Avis déposés par cette adresse.">
      <Table caption="Avis de la cliente" columns={['Produit', 'Note', 'Titre', 'État', 'Déposé le']}>
        {fiche.reviews.map((a) => (
          <Row key={a.id}>
            <td className={TD}>
              <Link to={`/produits/${a.productId}`} className="underline-offset-4 hover:underline">
                {a.productId}
              </Link>
            </td>
            <td className={TD}>{a.rating}/5</td>
            <td className={TD}>{a.title || '—'}</td>
            <td className={TD}>{lisible(AVIS_LABEL, a.status)}</td>
            <td className={TD}>{dateCourte(a.createdAt)}</td>
          </Row>
        ))}
      </Table>
    </Card>
  )
}

function Courrier({ fiche, occupe, agir }: Bloc) {
  return (
    <Card
      flush
      title="Courrier envoyé"
      subtitle="Les e-mails que la boutique a adressés à cette personne."
      action={
        fiche.suppressed ? (
          <button
            type="button"
            className={BTN_GHOST}
            disabled={occupe}
            onClick={() => void agir(() => reopenAdminCustomerMail(fiche.id), 'L’envoi est rouvert.')}
          >
            Rouvrir l’envoi
          </button>
        ) : undefined
      }
    >
      {fiche.suppressed && (
        <p className="border-b border-filet-clair bg-[#fef7e0] px-6 py-3 text-[13px] text-[#8a6116]">
          Cette adresse est sur la liste de suppression ({lisible(SUPPRESSION_LABEL, fiche.suppressed)}) : aucun e-mail ne lui part
          plus. Ne la rouvrir qu’à la demande de la personne.
        </p>
      )}
      <Table caption="E-mails envoyés" columns={['Objet', 'Gabarit', 'État', 'Tentatives', 'Date']}>
        {fiche.emails.length === 0 ? (
          <EmptyRow colSpan={5}>Aucun e-mail envoyé à cette adresse.</EmptyRow>
        ) : (
          fiche.emails.map((m) => (
            <Row key={m.id}>
              <td className={TD}>
                {m.subject || '—'}
                {m.lastError && <span className="mt-1 block text-[12px] text-[#c5221f]">{m.lastError}</span>}
              </td>
              <td className={TD}>{m.template}</td>
              <td className={TD}>{lisible(COURRIER_LABEL, m.status)}</td>
              <td className={TD}>{m.attempts}</td>
              <td className={TD}>{dateCourte(m.createdAt)}</td>
            </Row>
          ))
        )}
      </Table>
    </Card>
  )
}

function Journal({ fiche }: { fiche: Fiche }) {
  return (
    <Card flush title="Journal" subtitle="Les gestes posés sur cette fiche depuis le back-office.">
      <Table caption="Journal d’audit de la fiche" columns={['Action', 'Par', 'Détail', 'Date']}>
        {fiche.audit.length === 0 ? (
          <EmptyRow colSpan={4}>Rien n’a encore été consigné.</EmptyRow>
        ) : (
          fiche.audit.map((e) => (
            <Row key={e.id}>
              <td className={TD}>{lisible(AUDIT_LABEL, e.action)}</td>
              <td className={TD}>{e.actor}</td>
              <td className={`${TD} max-w-[320px] break-words font-mono text-[12px]`}>
                {e.payload == null ? '—' : JSON.stringify(e.payload)}
              </td>
              <td className={TD}>{dateLongue(e.createdAt)}</td>
            </Row>
          ))
        )}
      </Table>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Effacement                                                          */
/* ------------------------------------------------------------------ */

/**
 * Anonymiser ou supprimer.
 *
 * Deux gestes qui n’ont pas les mêmes conséquences, donc deux boutons et
 * non un menu. La suppression définitive demande de recopier l’adresse :
 * c’est le seul garde-fou qui résiste à un clic de trop.
 */
function Effacement({
  fiche,
  occupe,
  agir,
  apresSuppression,
}: Bloc & { apresSuppression: () => void }) {
  const [confirmation, setConfirmation] = useState('')
  const anonyme = fiche.status === 'anonymise'
  const recopieJuste = confirmation.trim().toLowerCase() === fiche.email.trim().toLowerCase()

  if (anonyme) {
    return (
      <Card title="Effacement" subtitle="Cette fiche est déjà anonymisée.">
        <p className={MUTED}>
          Il ne reste plus de donnée personnelle à effacer. Les {fiche.orders} commande
          {fiche.orders === 1 ? '' : 's'} rattachée{fiche.orders === 1 ? '' : 's'} restent en
          comptabilité, sans nom.
        </p>
      </Card>
    )
  }

  return (
    <Card title="Effacement" subtitle="Deux gestes distincts, et ils ne se valent pas.">
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-[13px] leading-relaxed text-encre">
            <strong className="font-medium">Anonymiser</strong> vide le nom, l’adresse, le téléphone, le
            mot de passe, les sessions, les notes et les étiquettes. La fiche reste, et les commandes
            restent rattachées à une fiche sans nom : c’est ce qui permet d’honorer une demande
            d’effacement sans détruire de pièce comptable.
          </p>
          <button
            type="button"
            className={`${BTN_GHOST} mt-2`}
            disabled={occupe}
            onClick={() => {
              if (!window.confirm(`Anonymiser définitivement la fiche de ${fiche.email} ?`)) return
              void agir(async () => {
                await deleteAdminCustomer(fiche.id, 'anonymiser')
              }, 'Fiche anonymisée.')
            }}
          >
            Anonymiser la fiche
          </button>
        </div>

        <div className="border-t border-filet-clair pt-4">
          <p className="text-[13px] leading-relaxed text-encre">
            <strong className="font-medium">Supprimer définitivement</strong> fait disparaître la ligne.
            Le serveur le refuse dès qu’une commande existe : il détacherait les commandes sans les
            effacer, en promettant un effacement qu’il ne réalise pas.
          </p>
          {fiche.orders > 0 ? (
            <p className={`${MUTED} mt-2`}>
              Indisponible : {fiche.orders} commande{fiche.orders === 1 ? '' : 's'} sont rattachées à
              cette fiche. Anonymiser est le geste qui convient.
            </p>
          ) : (
            <>
              <label className="mt-2 block">
                <span className={MUTED}>Recopier l’adresse pour confirmer</span>
                <input
                  className={`${INPUT} mt-1`}
                  value={confirmation}
                  placeholder={fiche.email}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
              </label>
              <button
                type="button"
                className={`${BTN_GHOST} mt-2 border-[#f3b4b1] text-[#c5221f]`}
                disabled={occupe || !recopieJuste}
                onClick={() =>
                  void agir(async () => {
                    await deleteAdminCustomer(fiche.id, 'supprimer')
                    apresSuppression()
                  }, 'Fiche supprimée.')
                }
              >
                <Trash2 size={15} aria-hidden="true" /> Supprimer définitivement
              </button>
            </>
          )}
        </div>
      </div>
    </Card>
  )
}
