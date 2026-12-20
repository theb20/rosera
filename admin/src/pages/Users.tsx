import { useCallback, useEffect, useMemo, useState } from 'react'
import { KeyRound, Lock, ShieldUser, UserPlus } from 'lucide-react'
import { adminApi } from '../lib/api'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import StatTile from '../ui/StatTile'
import Table, { EmptyRow, Row } from '../ui/Table'
import { Chip } from '../ui/Badge'
import { BTN, BTN_GHOST, FOCUS, INPUT, MUTED, TD } from '../ui/tokens'

/*
 * Comptes du back-office et attribution des rôles.
 *
 * Avant cet écran, ouvrir un accès à une employée demandait un terminal sur la
 * machine qui porte la base (`cmd/adminuser`), et tous les comptes avaient les
 * mêmes pouvoirs.
 *
 * Les rôles affichés sont ceux que le serveur sait réellement faire respecter,
 * et c'est lui qui en donne la liste (`roles` dans la réponse) : une liste
 * recopiée ici finirait par promettre des restrictions qui n'existent pas.
 *
 * L'écran n'applique rien. Masquer un bouton n'est pas une protection : les
 * refus viennent du serveur, qui vérifie le rôle à chaque requête. Ce qui est
 * caché ici l'est pour ne pas proposer une action vouée au refus.
 */

interface Compte {
  id: string
  email: string
  nom: string
  role: string
  statut: 'active' | 'suspended'
  creeLe: string
  creePar?: string
  derniereConnexion?: string
  sessionsActives: number
}

interface RoleDecrit {
  cle: string
  libelle: string
  description: string
}

interface Reponse {
  moi: { email: string; role: string; peutGerer: boolean; peutEcrire: boolean }
  comptes: Compte[]
  roles: RoleDecrit[]
}

const VIDE: Reponse = {
  moi: { email: '', role: '', peutGerer: false, peutEcrire: false },
  comptes: [],
  roles: [],
}

const dateCourte = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'

export default function Users() {
  const [donnees, setDonnees] = useState<Reponse>(VIDE)
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState('')
  const [message, setMessage] = useState('')
  const [enCours, setEnCours] = useState('')

  const charger = useCallback(async () => {
    setChargement(true)
    setErreur('')
    try {
      setDonnees(await adminApi<Reponse>('/v1/admin/utilisateurs'))
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'Les comptes n’ont pas pu être chargés.')
      setDonnees(VIDE)
    } finally {
      setChargement(false)
    }
  }, [])

  useEffect(() => {
    void charger()
  }, [charger])

  const { moi, comptes, roles } = donnees
  const libelleRole = useMemo(() => {
    const table = new Map(roles.map((r) => [r.cle, r.libelle]))
    return (cle: string) => table.get(cle) ?? cle
  }, [roles])

  const actifs = comptes.filter((c) => c.statut === 'active')
  const connectes = comptes.filter((c) => c.sessionsActives > 0)

  /** Une action sur un compte : elle recharge la liste, seule source de vérité. */
  async function agir(id: string, action: () => Promise<unknown>, succes: string) {
    setEnCours(id)
    setErreur('')
    setMessage('')
    try {
      await action()
      setMessage(succes)
      await charger()
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'L’action a échoué.')
    } finally {
      setEnCours('')
    }
  }

  const changerRole = (compte: Compte, role: string) =>
    agir(
      compte.id,
      () =>
        adminApi(`/v1/admin/utilisateurs/${compte.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ role }),
        }),
      `${compte.email} est désormais ${libelleRole(role).toLowerCase()}.`,
    )

  const changerStatut = (compte: Compte) => {
    const statut = compte.statut === 'active' ? 'suspended' : 'active'
    if (statut === 'suspended' && !confirm(`Suspendre l’accès de ${compte.email} ? Ses sessions ouvertes seront fermées.`)) {
      return
    }
    return agir(
      compte.id,
      () =>
        adminApi(`/v1/admin/utilisateurs/${compte.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ statut }),
        }),
      statut === 'suspended' ? `Accès de ${compte.email} suspendu.` : `Accès de ${compte.email} rétabli.`,
    )
  }

  const changerMotDePasse = (compte: Compte) => {
    const motDePasse = prompt(`Nouveau mot de passe pour ${compte.email} (10 caractères minimum) :`)
    if (!motDePasse) return
    return agir(
      compte.id,
      () =>
        adminApi(`/v1/admin/utilisateurs/${compte.id}/mot-de-passe`, {
          method: 'POST',
          body: JSON.stringify({ motDePasse }),
        }),
      `Mot de passe changé. Les sessions de ${compte.email} ont été fermées : transmettez-lui le nouveau mot de passe.`,
    )
  }

  return (
    <>
      <PageHeader
        title="Utilisateurs & rôles"
        subtitle="Les comptes qui accèdent au back-office, et ce que chacun a le droit d’y faire."
      />
      <SourceNotice source="serveur" fichier="API /v1/admin/utilisateurs · SQLite" />

      {erreur && (
        <p role="alert" className="mt-4 rounded-lg bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
          {erreur}
        </p>
      )}
      {message && (
        <p role="status" className="mt-4 rounded-lg border border-filet bg-surface-muted px-4 py-3 text-[13px] text-encre">
          {message}
        </p>
      )}

      {chargement && <p className={`mt-4 ${MUTED}`}>Chargement des comptes…</p>}

      {!chargement && (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatTile
              label="Comptes actifs"
              value={String(actifs.length)}
              hint={`${comptes.length - actifs.length} suspendu(s).`}
              icon={<ShieldUser size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Connectés en ce moment"
              value={String(connectes.length)}
              hint="Comptes ayant au moins une session ouverte."
              icon={<Lock size={18} aria-hidden="true" />}
            />
            <StatTile
              label="Votre rôle"
              value={libelleRole(moi.role)}
              hint={moi.peutGerer ? 'Vous pouvez créer des comptes et attribuer des rôles.' : 'La gestion des comptes est réservée aux propriétaires.'}
              icon={<KeyRound size={18} aria-hidden="true" />}
            />
          </div>

          <div className="mt-6">
            <Card title="Ce que peut faire chaque rôle" subtitle="Ces règles sont appliquées par le serveur, à chaque requête.">
              <dl className="grid gap-4 sm:grid-cols-3">
                {roles.map((role) => (
                  <div key={role.cle}>
                    <dt className="text-[13px] font-semibold text-encre">{role.libelle}</dt>
                    <dd className={`mt-1 ${MUTED}`}>{role.description}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>

          {moi.peutGerer && <FormulaireCreation roles={roles} onCree={charger} />}

          <div className="mt-6">
            <Card title="Comptes" subtitle="Un compte suspendu est déconnecté immédiatement." flush>
              <Table
                caption="Comptes du back-office"
                columns={['Compte', 'Rôle', 'Accès', 'Dernière connexion', moi.peutGerer ? 'Actions' : '']}
              >
                {comptes.length === 0 ? (
                  <EmptyRow colSpan={5}>Aucun compte.</EmptyRow>
                ) : (
                  comptes.map((compte) => {
                    const cestMoi = compte.email.toLowerCase() === moi.email.toLowerCase()
                    const occupe = enCours === compte.id
                    return (
                      <Row key={compte.id}>
                        <td className={TD}>
                          <div className="font-medium text-encre">{compte.nom}</div>
                          <div className={MUTED}>{compte.email}</div>
                          {compte.creePar && <div className={MUTED}>Créé par {compte.creePar}</div>}
                        </td>
                        <td className={TD}>
                          {moi.peutGerer && !cestMoi ? (
                            <select
                              value={compte.role}
                              disabled={occupe}
                              onChange={(e) => void changerRole(compte, e.target.value)}
                              className={`${INPUT} ${FOCUS}`}
                              aria-label={`Rôle de ${compte.email}`}
                            >
                              {roles.map((role) => (
                                <option key={role.cle} value={role.cle}>
                                  {role.libelle}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <Chip tone={compte.role === 'proprietaire' ? 'noir' : 'gris'}>
                              {libelleRole(compte.role)}
                            </Chip>
                          )}
                          {cestMoi && <div className={`mt-1 ${MUTED}`}>Votre compte</div>}
                        </td>
                        <td className={TD}>
                          <Chip tone={compte.statut === 'active' ? 'gris' : 'alerte'}>
                            {compte.statut === 'active' ? 'Actif' : 'Suspendu'}
                          </Chip>
                          {compte.sessionsActives > 0 && (
                            <div className={`mt-1 ${MUTED}`}>
                              {compte.sessionsActives} session{compte.sessionsActives > 1 ? 's' : ''} ouverte
                              {compte.sessionsActives > 1 ? 's' : ''}
                            </div>
                          )}
                        </td>
                        <td className={TD}>
                          {dateCourte(compte.derniereConnexion)}
                          <div className={MUTED}>créé le {dateCourte(compte.creeLe)}</div>
                        </td>
                        <td className={TD}>
                          {moi.peutGerer && !cestMoi && (
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() => void changerStatut(compte)}
                                className={`${BTN_GHOST} ${FOCUS}`}
                              >
                                {compte.statut === 'active' ? 'Suspendre' : 'Réactiver'}
                              </button>
                              <button
                                type="button"
                                disabled={occupe}
                                onClick={() => void changerMotDePasse(compte)}
                                className={`${BTN_GHOST} ${FOCUS}`}
                              >
                                Mot de passe
                              </button>
                            </div>
                          )}
                        </td>
                      </Row>
                    )
                  })
                )}
              </Table>
            </Card>
          </div>

          <p className={`mt-6 ${MUTED}`}>
            Un rôle ne découpe pas encore les droits par domaine : un gestionnaire peut tout modifier
            dans la boutique, sauf les comptes et les rôles. Les trois rôles proposés sont les seuls
            que le serveur sait réellement faire respecter.
          </p>
        </>
      )}
    </>
  )
}

/** Création d'un compte. Le mot de passe est posé ici, puis transmis de vive voix. */
function FormulaireCreation({ roles, onCree }: { roles: RoleDecrit[]; onCree: () => Promise<void> }) {
  const [email, setEmail] = useState('')
  const [nom, setNom] = useState('')
  const [role, setRole] = useState('gestionnaire')
  const [motDePasse, setMotDePasse] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState('')
  const [succes, setSucces] = useState('')

  async function soumettre(evenement: React.FormEvent) {
    evenement.preventDefault()
    setErreur('')
    setSucces('')
    if (motDePasse.length < 10) {
      setErreur('Le mot de passe doit faire au moins 10 caractères.')
      return
    }
    setEnvoi(true)
    try {
      await adminApi('/v1/admin/utilisateurs', {
        method: 'POST',
        body: JSON.stringify({ email, nom, role, motDePasse }),
      })
      setSucces(`Compte créé pour ${email.trim().toLowerCase()}. Transmettez-lui son mot de passe : il n’est envoyé par aucun e-mail.`)
      setEmail('')
      setNom('')
      setMotDePasse('')
      await onCree()
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : 'Le compte n’a pas pu être créé.')
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <div className="mt-6">
      <Card
        title="Créer un compte"
        subtitle="La personne se connecte ensuite avec son adresse et ce mot de passe."
      >
        <form onSubmit={soumettre} className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className={MUTED}>Adresse e-mail</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`${INPUT} ${FOCUS}`}
              placeholder="prenom@rosera.com"
            />
          </label>
          <label className="grid gap-1">
            <span className={MUTED}>Nom affiché</span>
            <input
              type="text"
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              className={`${INPUT} ${FOCUS}`}
              placeholder="Facultatif"
            />
          </label>
          <label className="grid gap-1">
            <span className={MUTED}>Rôle</span>
            <select value={role} onChange={(e) => setRole(e.target.value)} className={`${INPUT} ${FOCUS}`}>
              {roles.map((option) => (
                <option key={option.cle} value={option.cle}>
                  {option.libelle}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className={MUTED}>Mot de passe provisoire</span>
            <input
              type="password"
              required
              minLength={10}
              value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)}
              className={`${INPUT} ${FOCUS}`}
              placeholder="10 caractères minimum"
              autoComplete="new-password"
            />
          </label>
          <div className="sm:col-span-2 flex items-center gap-3">
            <button type="submit" disabled={envoi} className={`${BTN} ${FOCUS}`}>
              <UserPlus size={16} aria-hidden="true" /> {envoi ? 'Création…' : 'Créer le compte'}
            </button>
            {erreur && <span role="alert" className="text-[13px] text-status-danger-text">{erreur}</span>}
            {succes && <span role="status" className={MUTED}>{succes}</span>}
          </div>
        </form>
      </Card>
    </div>
  )
}
