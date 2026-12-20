import { describe, expect, it } from 'vitest'
import { adminCanAccess } from './adminAccess'

describe('accès aux sections', () => {
  it('limite un compte aux sections attribuées', () => {
    const session = {
      email: 'gestionnaire@example.test',
      name: 'Gestionnaire',
      role: 'gestionnaire',
      permissions: ['integrations'],
    }

    expect(adminCanAccess(session, 'integrations')).toBe(true)
    expect(adminCanAccess(session, 'retours')).toBe(false)
  })

  it('interprète une liste vide comme aucun accès et conserve les sessions sans liste', () => {
    expect(adminCanAccess({
      email: 'lecteur@example.test',
      name: 'Lecteur',
      role: 'lecteur',
      permissions: [],
    }, 'dashboard')).toBe(false)
    expect(adminCanAccess({
      email: 'ancien@example.test',
      name: 'Ancien compte',
      role: 'gestionnaire',
    }, 'dashboard')).toBe(true)
  })

  it('ne restreint pas une propriétaire', () => {
    expect(adminCanAccess({
      email: 'proprietaire@example.test',
      name: 'Propriétaire',
      role: 'proprietaire',
      permissions: [],
    }, 'utilisateurs')).toBe(true)
  })
})
