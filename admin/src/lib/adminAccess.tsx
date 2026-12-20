import { createContext, useContext, type ReactNode } from 'react'

export interface AdminSession {
  email: string
  name: string
  role: string
  permissions?: string[] | null
}

const AdminAccessContext = createContext<AdminSession | null>(null)

export function adminCanAccess(session: AdminSession, section: string): boolean {
  return session.role === 'proprietaire' || session.permissions == null || session.permissions.includes(section)
}

export function AdminAccessProvider({ session, children }: { session: AdminSession; children: ReactNode }) {
  return <AdminAccessContext value={session}>{children}</AdminAccessContext>
}

export function useAdminAccess(): AdminSession {
  const session = useContext(AdminAccessContext)
  if (!session) throw new Error('AdminAccessProvider is required for section access.')
  return session
}
