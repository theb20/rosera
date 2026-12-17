export const ADMIN_TOKEN_KEY = 'rosera-admin-token'

export function getAdminToken(): string | null {
  return sessionStorage.getItem(ADMIN_TOKEN_KEY) ?? localStorage.getItem(ADMIN_TOKEN_KEY)
}

export function saveAdminToken(token: string, persistent: boolean) {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY)
  localStorage.removeItem(ADMIN_TOKEN_KEY)
  if (persistent) {
    localStorage.setItem(ADMIN_TOKEN_KEY, token)
  } else {
    sessionStorage.setItem(ADMIN_TOKEN_KEY, token)
  }
}

export function clearAdminToken() {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY)
  localStorage.removeItem(ADMIN_TOKEN_KEY)
}
