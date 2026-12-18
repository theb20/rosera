import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { CreditCard, Gift, Headphones, MapPin, PackageCheck, RotateCcw } from 'lucide-react'
import {
  SiApple,
  SiApplepay,
  SiAmericanexpress,
  SiFacebook,
  SiGooglepay,
  SiGoogleplay,
  SiInstagram,
  SiKlarna,
  SiMastercard,
  SiPaypal,
  SiPinterest,
  SiSnapchat,
  SiTiktok,
  SiVisa,
  SiX,
  SiYoutube,
} from 'react-icons/si'
import { FaLinkedinIn } from 'react-icons/fa6'
import Logo from './Logo'
import { SHOP, formatPrice } from '../config'
import { ROUTES } from '../routes'
import { APP_LINKS, EDITORIAL_LINKS, SOCIAL_LINKS, type EditorialLabel } from '../data/siteLinks'

const benefits = [
  { icon: PackageCheck, title: 'Livraison offerte', copy: `Dès ${formatPrice(SHOP.freeShippingFrom)} d’achat` },
  { icon: Headphones, title: 'Un conseiller à votre écoute', copy: 'Du lundi au samedi' },
  { icon: CreditCard, title: 'Paiement sécurisé', copy: 'En toute simplicité' },
  { icon: Gift, title: 'Une attention offerte', copy: 'Avec votre commande' },
  { icon: RotateCcw, title: 'Retours faciles', copy: 'Sous 30 jours' },
]

/**
 * Colonnes du pied de page.
 *
 * `EditorialLabel` est l’ensemble des libellés qui ont une destination
 * déclarée dans `data/siteLinks`. Ajouter ici un libellé sans y avoir
 * d’abord posé sa page fait échouer la compilation — c’est ce qui garantit
 * qu’aucun lien mort ne peut revenir.
 */
const linkColumns: Array<{ heading: string; links: EditorialLabel[] }> = [
  {
    heading: `Infos`,
    links: [
      'Mentions légales',
      'À propos de nous',
      'Responsabilité sociale',
      'Carrières',
      // « Réduction pour étudiants » a été retiré : la maison n’accorde
      // aucune remise sur justificatif de scolarité. Annoncer un avantage
      // qui n’existe pas, c’est faire venir quelqu’un pour rien.
      'Salle de rédaction',
      'Fiche produit — environnement',
      'Règlement sur les services numériques',
      'Déposer une plainte',
    ],
  },
  {
    heading: 'Aide',
    links: [
      'Livraison',
      'Rétractation / Retours',
      'Remboursement',
      'Commande',
      'Statut de commande',
      'Guide des tailles',
      'Les Amis de la Rosera',
      'Guide de commentaire',
      'Partenariats et affiliation',
      'Comment signaler un contenu illégal',
      'Politique de classement',
      'Informations sur le produit',
      'Accessibilité',
    ],
  },
  {
    heading: 'Contact & paiement',
    links: ['Nous contacter', 'Paiement et taxes', 'Mes points', 'Foire aux questions'],
  },
]

const socials = [
  { Icon: SiFacebook, label: 'Facebook' },
  { Icon: SiInstagram, label: 'Instagram' },
  { Icon: SiX, label: 'X' },
  { Icon: SiYoutube, label: 'YouTube' },
  { Icon: SiPinterest, label: 'Pinterest' },
  { Icon: SiSnapchat, label: 'Snapchat' },
  { Icon: SiTiktok, label: 'TikTok' },
  { Icon: FaLinkedinIn, label: 'LinkedIn' },
]

const payments = [
  { Icon: SiVisa, label: 'Visa' },
  { Icon: SiMastercard, label: 'Mastercard' },
  { Icon: SiAmericanexpress, label: 'American Express' },
  { Icon: SiPaypal, label: 'PayPal' },
  { Icon: SiKlarna, label: 'Klarna' },
  { Icon: SiApplepay, label: 'Apple Pay' },
  { Icon: SiGooglepay, label: 'Google Pay' },
]

const legalLinks: EditorialLabel[][] = [
  ['Centre de confidentialité', 'Politique de confidentialité & cookies', 'Gérer les cookies'],
  ['Conditions générales', 'Politique relative à l’IA', 'Propriété intellectuelle'],
  ['Choix d’annonce', 'Système de recommandation et paramètres personnalisés'],
]

/**
 * Formulaire d’abonnement. Rien n’est envoyé : il n’y a pas de service derrière.
 * Le message de confirmation dit ce qui s’est réellement passé.
 */
function SubscribeField({
  id,
  label,
  placeholder,
  type = 'text',
  prefix,
  cta,
  dark = false,
}: {
  id: string
  label: string
  placeholder: string
  type?: string
  prefix?: string
  cta: string
  dark?: boolean
}) {
  const [value, setValue] = useState('')
  const [done, setDone] = useState(false)

  return (
    <form
      className="flex items-stretch"
      onSubmit={(event) => {
        event.preventDefault()
        if (!value.trim()) return
        setDone(true)
        setValue('')
      }}
    >
      <label className="sr-only" htmlFor={id}>{label}</label>
      {prefix && (
        <span className={`flex shrink-0 items-center border border-r-0 px-3 text-xs ${dark ? 'border-white/30 text-[#F4C6D0]' : 'border-[#d9d9de] text-[#2a2a2e]'}`}>
          {prefix}
        </span>
      )}
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => { setValue(event.target.value); setDone(false) }}
        placeholder={done ? 'Merci, c’est noté.' : placeholder}
        className={`h-12 min-w-0 flex-1 border px-4 text-sm outline-none ${
          dark
            ? 'border-white/30 bg-white/5 text-white placeholder:text-white/60 focus:border-[#F4C6D0]'
            : 'border-[#d9d9de] text-[#2a2a2e] placeholder:text-[#6b6b73] focus:border-[#2a2a2e]'
        }`}
      />
      <button
        type="submit"
        className={`h-12 shrink-0 px-6 text-xs font-semibold uppercase tracking-[.06em] transition-colors ${
          dark ? 'bg-[#F4C6D0] text-[#66002C] hover:bg-white' : 'bg-[#111113] text-white hover:bg-[#2a2a2e]'
        }`}
      >
        {cta}
      </button>
    </form>
  )
}

function FooterHeading({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <h2 className={dark ? 'mb-5 font-home-display text-[20px] font-extrabold uppercase text-[#F4C6D0]' : 'mb-5 dancing text-2xl font-semibold text-[#111113]'}>{children}</h2>
  )
}

export default function Footer() {
  const { pathname, search } = useLocation()
  const dark = pathname === ROUTES.catalog && search === ''
  // Bandeau de réassurance : il travaille devant la vitrine et le panier, pas
  // dans l’espace client, où il ne fait que remplir la page.
  const reassurance = pathname !== ROUTES.account && !dark

  return (
    <footer className={`mt-0 pt-9 ${dark ? 'bg-[#66002C] text-[#F4C6D0]' : 'bg-white text-[#2a2a2e]'}`}>
      {reassurance && (
      <div className="grid min-h-[200px] grid-cols-5  max-md:grid-cols-2">
        {benefits.map(({ icon: Icon, title, copy }) => (
          <div className="flex flex-col items-center gap-6 px-4 py-[30px] text-center text-[#6b6b73] max-md:py-5" key={title}>
            <Icon aria-hidden="true" size={32} strokeWidth={1.2} />
            <p className="flex flex-col gap-1.5 leading-relaxed">
              <strong className="font-medium text-[#2a2a2e]">{title}</strong>
              <span>{copy}</span>
            </p>
          </div>
        ))}
      </div>
      )}

      <div className="mx-auto grid max-w-[1600px] grid-cols-[repeat(3,minmax(0,1fr))_1.6fr] gap-x-10 gap-y-12 px-8 max-lg:grid-cols-2 max-md:grid-cols-1 max-md:px-5 ">
        {linkColumns.map(({ heading, links }) => (
          <nav key={heading} aria-label={heading}>
            <FooterHeading dark={dark}>{heading}</FooterHeading>
            <ul className="flex flex-col gap-3 text-sm">
              {links.map((label) => (
                <li key={label}>
                  <Link className={`hover:underline ${dark ? 'hover:text-white' : 'hover:text-[#111113]'}`} to={EDITORIAL_LINKS[label]}>
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}

        <div className="flex flex-col gap-10">
          <div className="flex flex-wrap gap-x-10 gap-y-8">
            <div>
              <FooterHeading dark={dark}>Trouvez-nous sur</FooterHeading>
              <ul className="flex flex-wrap gap-2">
                {socials
                  .filter(({ label }) => SOCIAL_LINKS[label])
                  .map(({ Icon, label }) => (
                    <li key={label}>
                      <a
                        href={SOCIAL_LINKS[label] as string}
                        aria-label={label}
                        target="_blank"
                        // noreferrer avec noopener : le premier retire
                        // l’accès à cette page depuis l’onglet ouvert, le
                        // second cache d’où vient la visite.
                        rel="noopener noreferrer"
                        className={`grid place-items-center transition-opacity hover:opacity-60 ${
                          dark ? 'h-10 w-10 rounded-full bg-white/10 text-[#F4C6D0]' : 'h-8 w-8 text-[#111113]'
                        }`}
                      >
                        <Icon aria-hidden="true" size={20} />
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
            {/* Le bloc entier disparaît tant qu’aucune application n’est
                publiée : proposer un téléchargement qui n’existe pas est la
                promesse la plus facile à démentir. */}
            {(APP_LINKS['App Store'] || APP_LINKS['Google Play']) && (
              <div>
                <FooterHeading dark={dark}>Application</FooterHeading>
                <ul className="flex gap-3">
                  {[
                    { Icon: SiApple, store: 'App Store', label: `${SHOP.name} sur l’App Store` },
                    { Icon: SiGoogleplay, store: 'Google Play', label: `${SHOP.name} sur Google Play` },
                  ]
                    .filter(({ store }) => APP_LINKS[store])
                    .map(({ Icon, store, label }) => (
                      <li key={store}>
                        <a
                          href={APP_LINKS[store] as string}
                          aria-label={label}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`grid h-8 w-8 place-items-center transition-opacity hover:opacity-60 ${dark ? 'text-[#F4C6D0]' : 'text-[#111113]'}`}
                        >
                          <Icon aria-hidden="true" size={24} />
                        </a>
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>

          <div>
            <h2 className={`mb-4 max-w-[640px] font-home-display text-xs font-extrabold uppercase leading-relaxed tracking-[.05em] ${dark ? 'text-[#F4C6D0]' : 'text-[#111113]'}`}>
              Abonnez-vous à notre newsletter pour suivre toute l’actualité {SHOP.name} en avant-première
              <span className={`font-normal normal-case tracking-normal ${dark ? 'text-white/75' : 'text-[#2a2a2e]'}`}> (vous pouvez vous désabonner à tout moment).</span>
            </h2>
            <div className="flex max-w-[760px] flex-col gap-3">
              <SubscribeField id="newsletter-email" label="Votre adresse e-mail" type="email" placeholder="Votre adresse e-mail" cta="S’abonner" dark={dark} />
              <SubscribeField id="newsletter-sms" label="Votre numéro de téléphone pour les SMS" type="tel" prefix="CI + 225" placeholder="Votre numéro de téléphone pour les SMS" cta="Abonnez-vous" dark={dark} />
              <SubscribeField id="newsletter-whatsapp" label="Votre compte WhatsApp" type="tel" prefix="CI + 225" placeholder="Compte WhatsApp" cta="S’abonner" dark={dark} />
            </div>
            <p className={`mt-4 max-w-[760px] text-xs leading-relaxed ${dark ? 'text-white/75' : ''}`}>
              En cliquant sur « S’abonner », vous acceptez notre{' '}
              <Link className={`underline ${dark ? 'hover:text-white' : 'hover:text-[#111113]'}`} to={EDITORIAL_LINKS['Politique de confidentialité & cookies']}>politique de confidentialité &amp; cookies</Link>, et consentez à
              l’utilisation de pixels dans les e-mails afin d’optimiser la fréquence et le canal d’envoi. Si vous souhaitez vous
              désabonner, visitez notre{' '}
              <Link className={`underline ${dark ? 'hover:text-white' : 'hover:text-[#111113]'}`} to={EDITORIAL_LINKS['Centre de confidentialité']}>centre de confidentialité</Link>.
            </p>
          </div>

          <div>
            <FooterHeading dark={dark}>Nous acceptons</FooterHeading>
            <ul className="flex flex-wrap items-center gap-1.5">
              {payments.map(({ Icon, label }) => (
                <li
                  key={label}
                  className={`grid h-9 w-[52px] place-items-center border ${dark ? 'border-white/25 text-[#F4C6D0]' : 'border-[#f5f5f6] text-[#111113]'}`}
                  title={label}
                >
                  <Icon aria-hidden="true" size={24} />
                  <span className="sr-only">{label}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className={dark ? 'bg-[#590026] mt-5' : ''}>
        <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-8 py-8 max-md:px-5">
          <Logo variant="wordmark" size={40} tone={dark ? 'light' : 'dark'} />
          <p className="text-xs">© {new Date().getFullYear()} {SHOP.name}. Tous droits réservés.</p>
          {legalLinks.map((row, index) => (
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs" key={index}>
              {row.map((label, position) => (
                <li className="flex items-center gap-4" key={label}>
                  <Link className={`underline ${dark ? 'hover:text-white' : 'hover:text-[#111113]'}`} to={EDITORIAL_LINKS[label]}>
                    {label}
                  </Link>
                  {/* Séparateur entre deux liens seulement, jamais en fin de ligne. */}
                  {position < row.length - 1 && <span aria-hidden="true" className={dark ? 'text-white/40' : 'text-[#d9d9de]'}>|</span>}
                </li>
              ))}
              {index === legalLinks.length - 1 && (
                <li className="flex items-center gap-1.5">
                  <MapPin aria-hidden="true" size={14} />
                  <Link className={`underline ${dark ? 'hover:text-white' : 'hover:text-[#111113]'}`} to={EDITORIAL_LINKS['Côte d’Ivoire']}>
                    Côte d’Ivoire
                  </Link>
                </li>
              )}
            </ul>
          ))}
        </div>
      </div>
    </footer>
  )
}
