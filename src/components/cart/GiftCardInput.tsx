import { useState, type FormEvent } from 'react'
import { FIELD, FOCUS } from './tokens'

/** Le solde d’une carte cadeau se vérifie côté serveur : rien à simuler ici. */
const NOT_WIRED = 'La vérification des cartes cadeaux sera disponible très prochainement.'

export default function GiftCardInput() {
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setNotice(NOT_WIRED)
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="flex gap-2">
        <label className="flex-1">
          <span className="sr-only">Numéro de carte cadeau</span>
          <input
            type="text"
            value={code}
            onChange={(event) => { setCode(event.target.value); setNotice('') }}
            placeholder="Numéro de la carte"
            autoComplete="off"
            className={`${FIELD} ${FOCUS}`}
          />
        </label>
        <button
          type="submit"
          disabled={code.trim() === ''}
          className={`min-h-[48px] shrink-0 border border-black px-5 text-[11px] uppercase tracking-grotesk text-black transition-opacity duration-150 hover:opacity-60 disabled:opacity-30 ${FOCUS}`}
        >
          Utiliser
        </button>
      </div>
      {notice && (
        <p role="status" className="mt-2 text-[11px] text-texte-gris">
          {notice}
        </p>
      )}
    </form>
  )
}
