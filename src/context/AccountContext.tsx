import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { fetchAccount, signin as apiSignin, signout as apiSignout, signup as apiSignup, readToken, type Account, type SignupInput } from '../lib/account'
import { signinWithFacebook as apiFacebook, signinWithGoogle as apiGoogle } from '../lib/googleSignIn'

/**
 * `inconnu` tant que le serveur n'a pas répondu : c'est un état à part entière,
 * et non un synonyme de « déconnectée ». Les confondre ferait clignoter la page
 * compte vers la connexion à chaque rechargement, le temps d'un aller-retour.
 */
export type EtatSession = 'inconnu' | 'connectee' | 'deconnectee'

interface AccountContextValue {
  account: Account | null
  etat: EtatSession
  /** Vrai quand le service n'a pas répondu : on ne sait pas, on ne jette personne dehors. */
  indisponible: boolean
  signin: (email: string, password: string, turnstileToken: string) => Promise<Account>
  signinWithGoogle: (turnstileToken: string) => Promise<Account>
  signinWithFacebook: (turnstileToken: string) => Promise<Account>
  signup: (input: SignupInput) => Promise<Account>
  signout: () => Promise<void>
  refresh: () => Promise<void>
}

const AccountContext = createContext<AccountContextValue | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null)
  const [etat, setEtat] = useState<EtatSession>(() => (readToken() ? 'inconnu' : 'deconnectee'))
  const [indisponible, setIndisponible] = useState(false)

  const refresh = useCallback(async () => {
    if (!readToken()) {
      setAccount(null)
      setEtat('deconnectee')
      setIndisponible(false)
      return
    }
    try {
      const found = await fetchAccount()
      setAccount(found)
      setEtat(found ? 'connectee' : 'deconnectee')
      setIndisponible(false)
    } catch (cause) {
      const status = cause && typeof cause === 'object' && 'status' in cause ? cause.status : undefined
      if (status === 401) {
        setAccount(null)
        setEtat('deconnectee')
        setIndisponible(false)
        return
      }
      // Service injoignable : la cliente a peut-être une session valable. On le
      // signale sans la déconnecter, pour ne pas lui faire perdre son panier.
      setAccount(null)
      setEtat('deconnectee')
      setIndisponible(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo<AccountContextValue>(
    () => ({
      account,
      etat,
      indisponible,
      refresh,
      signin: async (email, password, turnstileToken) => {
        const found = await apiSignin(email, password, turnstileToken)
        setAccount(found)
        setEtat('connectee')
        setIndisponible(false)
        return found
      },
      signinWithGoogle: async (turnstileToken) => {
        const found = await apiGoogle(turnstileToken)
        setAccount(found)
        setEtat('connectee')
        setIndisponible(false)
        return found
      },
      signinWithFacebook: async (turnstileToken) => {
        const found = await apiFacebook(turnstileToken)
        setAccount(found)
        setEtat('connectee')
        setIndisponible(false)
        return found
      },
      signup: async (input) => {
        const created = await apiSignup(input)
        setAccount(created)
        setEtat('connectee')
        setIndisponible(false)
        return created
      },
      signout: async () => {
        await apiSignout()
        setAccount(null)
        setEtat('deconnectee')
      },
    }),
    [account, etat, indisponible, refresh],
  )

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
}

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext)
  if (!value) throw new Error('useAccount doit être utilisé dans AccountProvider')
  return value
}
