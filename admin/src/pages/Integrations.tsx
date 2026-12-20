import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchAdminIntegrations,
  startAdminCanvaOAuth,
  type AdminIntegrationStatus,
} from '../lib/api'
import { adminCanAccess, useAdminAccess } from '../lib/adminAccess'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { FOCUS, MUTED } from '../ui/tokens'

const ETATS: Record<AdminIntegrationStatus['state'], { label: string; tone: string }> = {
  ready: { label: 'Opérationnel', tone: 'bg-[#e7f4ec] text-[#23643b]' },
  connected: { label: 'Connecté', tone: 'bg-[#e7f4ec] text-[#23643b]' },
  'not-connected': { label: 'À connecter', tone: 'bg-[#fff4d6] text-[#765500]' },
  'needs-configuration': { label: 'À configurer', tone: 'bg-[#fff4d6] text-[#765500]' },
  'not-available': { label: 'Non disponible', tone: 'bg-surface-muted text-ardoise' },
}

export default function Integrations() {
  const session = useAdminAccess()
  const [services, setServices] = useState<AdminIntegrationStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [connectingCanva, setConnectingCanva] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetchAdminIntegrations()
      setServices(response.services)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les intégrations n’ont pas pu être chargées.')
    } finally {
      setLoading(false)
    }
  }, [])

  const connectCanva = async () => {
    setConnectingCanva(true)
    setError('')
    try {
      const { authorizationUrl } = await startAdminCanvaOAuth()
      window.location.assign(authorizationUrl)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La connexion Canva n’a pas pu démarrer.')
      setConnectingCanva(false)
    }
  }

  useEffect(() => {
    void load()
  }, [load])

  return (
    <>
      <PageHeader
        title="Intégrations"
        subtitle="État vérifié des services réellement configurés dans le back-office."
      />
      <SourceNotice source="serveur" fichier="API /v1/admin/integrations · configuration serveur" />

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className={`${FOCUS} rounded-lg border border-filet bg-surface px-4 py-2 text-[13px] text-encre disabled:opacity-50`}
        >
          {loading ? 'Vérification…' : 'Actualiser les statuts'}
        </button>
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-status-danger bg-status-danger px-4 py-3 text-[13px] text-status-danger-text">
          {error}
        </div>
      )}

      {loading && services.length === 0 ? (
        <p className={`mt-6 ${MUTED}`} aria-busy="true">Vérification des services…</p>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {services.map((service) => {
            const state = ETATS[service.state]
            return (
              <Card key={service.key} title={service.name}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="max-w-xl text-[13px] leading-relaxed text-ardoise">{service.detail}</p>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${state.tone}`}>
                    {state.label}
                  </span>
                </div>
                {service.path && adminCanAccess(
                  session,
                  service.path === '/paiements' ? 'paiements' : 'emails',
                ) && (
                  <Link
                    to={service.path}
                    className={`${FOCUS} mt-4 inline-flex rounded-lg border border-filet px-3 py-2 text-[12px] font-medium text-encre hover:bg-surface-muted`}
                  >
                    Ouvrir le module associé
                  </Link>
                )}
                {service.key === 'canva' &&
                  service.state === 'not-connected' &&
                  adminCanAccess(session, 'emails') && (
                    <button
                      type="button"
                      disabled={connectingCanva}
                      onClick={() => void connectCanva()}
                      className={`${FOCUS} mt-4 ml-2 inline-flex rounded-lg bg-noir px-3 py-2 text-[12px] font-medium text-white disabled:opacity-50`}
                    >
                      {connectingCanva ? 'Ouverture de Canva…' : 'Connecter Canva'}
                    </button>
                  )}
              </Card>
            )
          })}
        </div>
      )}

      <p className={`mt-6 ${MUTED}`}>
        Les clés et identifiants restent côté serveur : cette page n’affiche que leur état de configuration.
        Les webhooks et les paiements en ligne ne sont pas encore implémentés.
      </p>
    </>
  )
}
