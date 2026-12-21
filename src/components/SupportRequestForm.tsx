import { useState, type FormEvent } from 'react'
import { apiRequest } from '../lib/api'
import TurnstileWidget from './TurnstileWidget'
import { useTurnstile } from '../lib/useTurnstile'

export default function SupportRequestForm() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [orderNumber, setOrderNumber] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reference, setReference] = useState('')
  const turnstile = useTurnstile()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setReference('')
    if (!turnstile.token) {
      setError('Veuillez effectuer la vérification anti-bot.')
      return
    }
    setSaving(true)
    try {
      const ticket = await apiRequest<{ id: string }>('/v1/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ name, email, orderNumber, subject, message, turnstileToken: turnstile.token }),
      })
      setReference(ticket.id)
      setName('')
      setEmail('')
      setOrderNumber('')
      setSubject('')
      setMessage('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Votre demande n’a pas pu être enregistrée.')
    } finally {
      setSaving(false)
      turnstile.reset()
    }
  }

  return (
    <div className="mt-8 rounded border border-[#f5f5f6] bg-white p-5">
      <h2 className="text-[17px] font-medium text-[#111113]">Écrire au service client</h2>
      <p className="mt-2 text-[13px] leading-relaxed text-[#6b6b73]">
        Votre demande sera enregistrée dans le back-office. L’envoi automatique d’une réponse par e-mail n’est pas encore configuré.
      </p>
      <form onSubmit={submit} className="mt-5 grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5 text-[13px] text-[#2a2a2e]">
            Nom
            <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="h-10 rounded border border-[#f5f5f6] px-3 outline-none focus:border-[#6b6b73]" />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#2a2a2e]">
            Adresse e-mail
            <input required type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="h-10 rounded border border-[#f5f5f6] px-3 outline-none focus:border-[#6b6b73]" />
          </label>
        </div>
        <label className="grid gap-1.5 text-[13px] text-[#2a2a2e]">
          Numéro de commande (facultatif)
          <input maxLength={50} value={orderNumber} onChange={(event) => setOrderNumber(event.target.value)} className="h-10 rounded border border-[#f5f5f6] px-3 outline-none focus:border-[#6b6b73]" />
        </label>
        <label className="grid gap-1.5 text-[13px] text-[#2a2a2e]">
          Sujet
          <input required maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} className="h-10 rounded border border-[#f5f5f6] px-3 outline-none focus:border-[#6b6b73]" />
        </label>
        <label className="grid gap-1.5 text-[13px] text-[#2a2a2e]">
          Votre message
          <textarea required maxLength={5000} rows={5} value={message} onChange={(event) => setMessage(event.target.value)} className="rounded border border-[#f5f5f6] px-3 py-2 outline-none focus:border-[#6b6b73]" />
        </label>
        <TurnstileWidget action="contact" onToken={turnstile.setToken} resetKey={turnstile.resetKey} />
        {error && <p role="alert" className="text-[13px] text-[#b11c47]">{error}</p>}
        {reference && (
          <p role="status" className="rounded bg-[#f7f5f3] px-4 py-3 text-[13px] text-[#2a2a2e]">
            Demande enregistrée. Référence : <strong>{reference}</strong>. Le service client peut la consulter dans le back-office.
          </p>
        )}
        <button type="submit" disabled={saving || !turnstile.token} className="h-10 w-fit rounded bg-[#111113] px-5 text-[13px] font-medium text-white hover:bg-[#2a2a2e] disabled:opacity-50">
          {saving ? 'Envoi…' : 'Envoyer la demande'}
        </button>
      </form>
    </div>
  )
}
