import { SHOP, formatPrice } from '../domain/config'
import { CART } from '../domain/data/cartConfig'
import Card from '../ui/Card'
import PageHeader from '../ui/PageHeader'
import SourceNotice from '../ui/SourceNotice'
import { Chip } from '../ui/Badge'
import { MUTED } from '../ui/tokens'

/** Une valeur, ou l’aveu qu’elle manque. Jamais un tiret ambigu. */
function Valeur({ children }: { children: string | null | undefined }) {
  return children ? (
    <span className="text-[13px] text-encre">{children}</span>
  ) : (
    <Chip tone="alerte">À renseigner</Chip>
  )
}

function Ligne({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2.5">
      <dt className="w-[200px] shrink-0 text-[13px] text-ardoise">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

export default function Settings() {
  const manquants = [
    ...Object.values(SHOP.contact),
    ...Object.values(SHOP.legal),
  ].filter((v) => !v).length

  return (
    <>
      <PageHeader title="Réglages" subtitle="Identité de la maison, coordonnées, devise et mentions obligatoires." />
      <SourceNotice source="code" fichier="src/config.ts" />

      {manquants > 0 && (
        <div className="mb-6 rounded-lg border border-[#f3b4b1] bg-[#fce8e6] px-5 py-4">
          <p className="text-[13px] leading-relaxed text-[#8c1d18]">
            <strong className="font-medium">{manquants} champs obligatoires ne sont pas renseignés.</strong> Tant
            qu’une valeur est vide, elle n’est affichée nulle part : les pages d’aide et les mentions légales
            s’adaptent, et indiquent « à publier ». Inventer un numéro de téléphone ou un numéro RCCM serait plus grave
            qu’une case vide — c’est une information sur laquelle un client s’appuie, et qu’un registre public dément.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 max-xl:grid-cols-1">
        <Card title="Boutique">
          <dl className="flex flex-col divide-y divide-filet-clair">
            <Ligne label="Nom">
              <Valeur>{SHOP.name}</Valeur>
            </Ligne>
            <Ligne label="Signature">
              <Valeur>{SHOP.slogan}</Valeur>
            </Ligne>
            <Ligne label="Devise">
              <span className="text-[13px]">
                {SHOP.currency} — exemple : {formatPrice(25000)}
              </span>
            </Ligne>
            <Ligne label="Livraison offerte dès">
              <span className="text-[13px]">{formatPrice(SHOP.freeShippingFrom)}</span>
            </Ligne>
            <Ligne label="Délai de rétractation">
              <span className="text-[13px]">{SHOP.returnDays} jours après réception</span>
            </Ligne>
          </dl>
        </Card>

        <Card title="Coordonnées">
          <dl className="flex flex-col divide-y divide-filet-clair">
            <Ligne label="E-mail">
              <Valeur>{SHOP.contact.email}</Valeur>
            </Ligne>
            <Ligne label="Téléphone">
              <Valeur>{SHOP.contact.phone}</Valeur>
            </Ligne>
            <Ligne label="WhatsApp">
              <Valeur>{SHOP.contact.whatsapp}</Valeur>
            </Ligne>
            <Ligne label="Adresse">
              <Valeur>{SHOP.contact.address}</Valeur>
            </Ligne>
            <Ligne label="Horaires">
              <Valeur>{SHOP.contact.hours}</Valeur>
            </Ligne>
          </dl>
        </Card>

        <Card title="Identité légale" subtitle="Reprise telle quelle dans les mentions légales.">
          <dl className="flex flex-col divide-y divide-filet-clair">
            <Ligne label="Raison sociale">
              <Valeur>{SHOP.legal.companyName}</Valeur>
            </Ligne>
            <Ligne label="Forme juridique">
              <Valeur>{SHOP.legal.form}</Valeur>
            </Ligne>
            <Ligne label="Immatriculation">
              <Valeur>{SHOP.legal.registration}</Valeur>
            </Ligne>
            <Ligne label="Numéro fiscal">
              <Valeur>{SHOP.legal.taxId}</Valeur>
            </Ligne>
            <Ligne label="Capital">
              <Valeur>{SHOP.legal.capital}</Valeur>
            </Ligne>
            <Ligne label="Directeur de publication">
              <Valeur>{SHOP.legal.publisher}</Valeur>
            </Ligne>
            <Ligne label="Hébergeur">
              <Valeur>{SHOP.legal.host}</Valeur>
            </Ligne>
          </dl>
        </Card>

        <Card title="Règles du panier">
          <dl className="flex flex-col divide-y divide-filet-clair">
            <Ligne label="Quantité maximale par ligne">
              <span className="text-[13px]">{CART.maxQtyPerLine}</span>
            </Ligne>
            <Ligne label="Emballage cadeau">
              <span className="text-[13px]">
                {CART.giftWrapPrice === 0 ? 'Offert' : formatPrice(CART.giftWrapPrice)}
              </span>
            </Ligne>
            <Ligne label="Gravure">
              <span className="text-[13px]">{CART.engravingMaxLength} caractères au plus</span>
            </Ligne>
            <Ligne label="Message cadeau">
              <span className="text-[13px]">{CART.giftMessageMaxLength} caractères au plus</span>
            </Ligne>
            <Ligne label="Échantillons par commande">
              <span className="text-[13px]">{CART.samplesMax}</span>
            </Ligne>
            <Ligne label="Points de fidélité">
              <span className="text-[13px]">
                1 point par {formatPrice(CART.pointsPerUnit)} · {CART.pointsPerGift} points pour un cadeau
              </span>
            </Ligne>
          </dl>
        </Card>
      </div>

      <div className="mt-4 rounded-lg border border-filet bg-white px-5 py-4">
        <p className={MUTED}>
          <strong className="font-medium text-encre">Modifiable dans le code seulement.</strong> Ces réglages vivent
          dans <code className="rounded bg-fond px-1.5 py-0.5 text-[12px] text-encre">src/config.ts</code> et{' '}
          <code className="rounded bg-fond px-1.5 py-0.5 text-[12px] text-encre">src/data/cartConfig.ts</code>. Les
          rendre modifiables ici supposerait un service qui les conserve — sans lui, un formulaire d’enregistrement
          serait un bouton qui ne sauve rien.
        </p>
      </div>
    </>
  )
}
