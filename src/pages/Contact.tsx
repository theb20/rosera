import type { ReactNode } from 'react'
import EditorialPage, { Facts } from '../components/editorial/EditorialPage'
import SupportRequestForm from '../components/SupportRequestForm'
import { SHOP } from '../config'
import { STATIC_PAGES } from '../data/staticPages'

/* Titre, résumé et adresse : voir `data/staticPages.ts`. Ils sont partagés avec
   le HTML pré-rendu au build, qui est ce que lisent les moteurs. */
const PAGE = STATIC_PAGES.contact

export default function Contact() {
  const { contact } = SHOP
  const rows: Array<[string, ReactNode]> = []

  if (contact.email) {
    rows.push([
      'E-mail',
      <a className="underline underline-offset-4" href={`mailto:${contact.email}`}>{contact.email}</a>,
    ])
  }
  if (contact.phone) {
    rows.push([
      'Téléphone',
      <a className="underline underline-offset-4" href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>{contact.phone}</a>,
    ])
  }
  if (contact.whatsapp) rows.push(['WhatsApp', contact.whatsapp])
  if (contact.hours) rows.push(['Horaires', contact.hours])
  if (contact.address) rows.push(['Adresse', contact.address])

  return (
    <EditorialPage
      title={PAGE.title}
      description={PAGE.description}
      path={PAGE.path}
      intro={
        <p>
          Une question sur un produit ou une commande ? Écrivez à notre service client. Ajoutez votre numéro de
          commande si votre demande la concerne.
        </p>
      }
    >
      {rows.length > 0 && (
        <section className="mb-12 rounded border border-[#f5f5f6] p-5">
          <h2 className="mb-5 text-[18px] text-[#111113]">Coordonnées</h2>
          <Facts rows={rows} />
        </section>
      )}
      <SupportRequestForm />
    </EditorialPage>
  )
}
