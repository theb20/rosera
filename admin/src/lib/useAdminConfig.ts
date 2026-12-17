import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  fetchAdminConfig,
  resetAdminConfig,
  saveAdminConfig,
  type AdminConfigKey,
} from './api'

function copy<T>(value: T): T {
  return structuredClone(value)
}

export function useAdminConfig<T>(key: AdminConfigKey, defaults: T) {
  const [value, setValue] = useState<T>(() => copy(defaults))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await fetchAdminConfig<T>(key)
      setValue(result.value === null ? copy(defaults) : result.value)
      setConfigured(result.value !== null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La configuration n’a pas pu être chargée.')
    } finally {
      setLoading(false)
    }
  }, [defaults, key])

  useEffect(() => {
    void load()
  }, [load])

  /**
   * Applique une transformation à la liste puis l'enregistre aussitôt sur le serveur.
   * Sert aux suppressions: un bouton « Supprimer » qui exigerait un second geste
   * pour être conservé est un piège, alors le geste est fait ici.
   * Si le serveur refuse, l'élément retiré est remis en place.
   */
  const apply = async (
    transform: (current: T) => T,
    message = 'Modifications enregistrées sur le serveur.',
  ): Promise<boolean> => {
    const previous = value
    const next = transform(previous)
    setValue(next)
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await saveAdminConfig(key, next)
      setValue(result.value ?? next)
      setConfigured(true)
      setNotice(message)
      return true
    } catch (cause) {
      setValue(previous)
      setError(cause instanceof Error ? cause.message : 'La modification n’a pas pu être enregistrée.')
      return false
    } finally {
      setSaving(false)
    }
  }

  const remove = (transform: (current: T) => T, message = 'Élément supprimé et liste enregistrée.') =>
    void apply(transform, message)

  const save = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await saveAdminConfig(key, value)
      setValue(result.value ?? value)
      setConfigured(true)
      setNotice('Modifications enregistrées sur le serveur.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La configuration n’a pas pu être enregistrée.')
    } finally {
      setSaving(false)
    }
  }

  const reset = async () => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await resetAdminConfig(key)
      setValue(copy(defaults))
      setConfigured(false)
      setNotice('Configuration enregistrée supprimée; les valeurs initiales sont de nouveau affichées.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La configuration n’a pas pu être réinitialisée.')
    } finally {
      setSaving(false)
    }
  }

  return { value, setValue, remove, apply, loading, saving, configured, error, notice, save, reset, reload: load }
}
