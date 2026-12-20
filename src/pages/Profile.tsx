import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Check as CheckIcon, ChevronRight, Heart, Package, ShoppingBag, Trash2 } from 'lucide-react'
import Seo from '../components/Seo'
import { catalogVersion, PRODUCTS, subscribeCatalog, type Product } from '../data/products'
import { SHOP, formatPrice } from '../config'
import { useCart } from '../context/CartContext'
import { clearFavorites, removeFavorite, useFavorites } from '../lib/favorites'
import { clearRecents, readRecents } from '../lib/recentlyViewed'
import { useAccount } from '../context/AccountContext'
import { EMPTY_PROFILE, clearProfile, hasAddress, readProfile, writeProfile, type ProfileData } from '../lib/profile'
import DataNotice from '../components/profile/DataNotice'
import DeleteAccount from '../components/profile/DeleteAccount'
import JoinCard from '../components/profile/JoinCard'
import JoinPanel from '../components/profile/JoinPanel'
import LoyaltyPass from '../components/profile/LoyaltyPass'
import { readLoyalty, type LoyaltyState } from '../lib/loyalty'
import { cacheOrders, clearOrders, readOrders, refreshOrder, STATUS_LABEL, type Order } from '../lib/orders'
import { clearCheckout } from '../lib/checkout'
import { formatDeliveryWindow } from '../lib/cartService'
import { ROUTES, productPath, signupPath } from '../routes'
import ProductVisual from '../components/ProductVisual'

/**
 * Espace client.
 *
 * Deux inspirations tenues ensemble : la richesse fonctionnelle d’une grande
 * parfumerie — rubriques porteuses de valeurs, panier, favoris, fidélité — et
 * la retenue d’une maison, qui travaille à l’ivoire et au filet d’un pixel.
 *
 * Règle de rédaction : rien de ce qui s’affiche ne parle de technique. Le
 * client lit des bénéfices, pas des détails de stockage. Les commentaires du
 * code, eux, disent la vérité : faute de comptes clients persistants, l’accès
 * aux commandes reste lié au jeton conservé sur cet appareil.
 *
 * Règle d’affichage : aucune valeur inventée. Pas de compteur de points tant
 * qu’aucun compte n’existe, pas de note ni d’avis tant qu’aucun avis n’est
 * recueilli, pas de visuel de produit tant qu’il n’y a pas de photographie.
 */

const SECTIONS = [
  { id: 'apercu', label: 'Vue d’ensemble', hint: 'Panier, favoris et dernières fiches vues' },
  { id: 'commandes', label: 'Mes commandes', hint: 'État et articles commandés' },
  { id: 'favoris', label: 'Mes favoris', hint: 'Vos produits coup de cœur' },
  { id: 'adresse', label: 'Mes informations', hint: 'Adresse et téléphone de livraison' },
  { id: 'preferences', label: 'Mes préférences', hint: 'Newsletter et notifications' },
] as const

type TabId = (typeof SECTIONS)[number]['id']

const FIELD =
  'h-12 w-full bg-[#f7f5f3] px-4 text-sm text-[#111113] outline-none transition-colors placeholder:text-[#d9d9de] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#6b6b73]'
const LABEL = 'mb-2 block text-[12px] text-[#6b6b73]'
/** Bouton plein, pour l’action principale d’un écran. */
const SOLID =
  'inline-flex items-center justify-center bg-[#111113] px-8 py-4 text-[10px] uppercase tracking-[.2em] text-white transition-colors hover:bg-[#2a2a2e]'
/** Bouton au trait, pour tout le reste. */
const OUTLINE =
  'inline-flex items-center justify-center bg-[#f7f5f3] px-8 py-4 text-[10px] capitalize text-[#111113] transition-colors hover:bg-[#f7f5f3]'

export default function Profile() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('onglet')
  const tab: TabId = SECTIONS.some((s) => s.id === asked) ? (asked as TabId) : 'apercu'

  const { account, signout } = useAccount()
  const { lines, count, subtotal } = useCart()
  const favorites = useFavorites()
  const [recents, setRecents] = useState<string[]>(readRecents)
  const [profile, setProfile] = useState<ProfileData>(readProfile)
  /** Panneau d’adhésion au programme. */
  const [joining, setJoining] = useState(false)
  const catalogRevision = useSyncExternalStore(subscribeCatalog, catalogVersion, catalogVersion)

  const join = (changes: Partial<ProfileData>) => {
    const next = { ...profile, ...changes }
    writeProfile(next)
    setProfile(next)
    setJoining(false)
  }

  // Table de correspondance construite une fois : chercher dans PRODUCTS à
  // chaque identifiant de favori referait le parcours du catalogue entier.
  const byId = useMemo(() => new Map(PRODUCTS.map((p) => [p.id, p])), [catalogRevision])
  const favoriteProducts = favorites.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p))
  const recentProducts = recents.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p))

  // Le prénom vient du compte, pas du pense-bête local: c'est la seule source
  // que la cliente a prouvée en se connectant.
  const name = (account?.firstName || profile.firstName).trim()
  const goTo = (id: TabId) => setParams(id === 'apercu' ? {} : { onglet: id }, { replace: true })

  return (
    <div className="bg-white">
      {/* Page de compte : utile au client, sans intérêt pour les moteurs. */}
      <Seo
        title="Mon compte"
        description="Suivez vos commandes, retrouvez vos favoris et gérez vos informations Rosera."
        path={ROUTES.account}
        noindex
      />

      {/* ------------------------------------------------- en-tête ivoire */}
      <header className="">
        <div className="mx-auto w-full max-w-[1580px] px-5 pt-16 md:px-8  md:pt-20">
          <div className="flex flex-wrap items-end justify-between gap-10">
            <div className="min-w-0">
              <h1 className="zeyada text-[56px] leading-[.95] text-[#111113] md:text-[64px]">
                {name ? `Bonjour ${name},` : 'Mon compte'}
              </h1>
              <p className="mt-5 max-w-[520px] text-sm leading-[1.8] text-[#2a2a2e]">
                Suivez vos commandes, retrouvez vos favoris et profitez des avantages du programme
                Les Amis de la Rosera.
              </p>
              {account && (
                <p className="mt-3 text-[13px] text-[#6b6b73]">
                  Connectée avec {account.email}.{' '}
                  <button
                    type="button"
                    onClick={() => void signout()}
                    className="border-b border-[#d9d9de] pb-0.5 transition-colors hover:border-[#2a2a2e] hover:text-[#2a2a2e]"
                  >
                    Se déconnecter
                  </button>
                </p>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* --------------------------------------------- navigation + contenu */}
      <div className="mx-auto w-full max-w-[1580px] gap-16 px-5 py-14 md:px-8 md:py-20 lg:grid lg:grid-cols-[416px_1fr]">
        {/* Colonne de gauche sur grand écran seulement : sur mobile, c’est la
            liste des rubriques, au centre, qui sert de navigation. */}
        <aside className="hidden lg:sticky lg:top-[calc(var(--header-h,0px)+2rem)] lg:block lg:self-start">
          <JoinCard profile={profile} onJoin={() => setJoining(true)} className="mb-9" />

          <nav aria-label="Sections du compte" className="flex flex-col">
            {SECTIONS.map(({ id, label }) => {
              const active = id === tab
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => goTo(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`py-4 text-left text-[14px] transition-colors ${
                    active ? 'text-black' : 'text-[#2a2a2e] hover:text-black'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </nav>

          <Link
            to="/suivre-une-commande"
            className="mt-8 block text-[13px] text-[#6b6b73] transition-colors hover:text-[#111113]"
          >
            Suivre une commande
          </Link>
        </aside>

        <main className="min-w-0">
          {/* En mobile, la colonne de gauche n’existe pas : l’invitation
              s’affiche alors en tête du contenu. */}
          <JoinCard profile={profile} onJoin={() => setJoining(true)} className="mb-12 lg:hidden" />

          {/* `key` sur la rubrique : changer d’onglet remonte un nouvel
              élément, ce qui relance l’animation d’entrée. Sans elle, React
              réutiliserait le nœud et rien ne se jouerait. */}
          <div key={tab} className="rubrique-entre">
          {tab === 'apercu' && (
            <Overview
              count={count}
              subtotal={subtotal}
              lines={lines}
              favorites={favoriteProducts}
              recents={recentProducts}
              profile={profile}
              onGo={goTo}
            />
          )}
          {tab === 'commandes' && <Orders />}
          {tab === 'favoris' && <Favorites products={favoriteProducts} />}
          {tab === 'adresse' && <Delivery profile={profile} onSave={setProfile} />}
          {tab === 'preferences' && (
            <Preferences
              profile={profile}
              onSave={setProfile}
              onWipe={() => {
                // Ce que la page annonce supprimer, et rien de moins :
                // favoris, fiches vues, coordonnées, commandes, et la
                // commande en cours de saisie.
                clearFavorites()
                clearRecents()
                clearProfile()
                clearOrders()
                clearCheckout()
                setRecents([])
                setProfile(EMPTY_PROFILE)
              }}
            />
          )}
          </div>
        </main>
      </div>

      <JoinPanel open={joining} profile={profile} onClose={() => setJoining(false)} onJoin={join} />
    </div>
  )
}

/* --------------------------------------------------------- carte fidélité */

/**
 * Carte de fidélité et avantages du palier atteint.
 *
 * L’état est lu au montage : le cumul se déduit des commandes, et une
 * commande passée dans un autre onglet doit se retrouver ici.
 */
function LoyaltyCardSection({ profile }: { profile: ProfileData }) {
  const [state, setState] = useState<LoyaltyState | null>(null)
  useEffect(() => setState(readLoyalty()), [])

  // Rien tant que l’état n’est pas lu : une carte qui s’afficherait d’abord
  // à zéro avant de se corriger ferait douter de son compteur.
  if (!state) return null

  const name = [profile.firstName, profile.lastName].map((v) => v.trim()).filter(Boolean).join(' ')

  return (
    <section aria-labelledby="fidelite-titre">
      <SectionTitle id="fidelite-titre" title="Votre carte" />
      <div className="mt-8 flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-14">
        <LoyaltyPass state={state} name={name} email={profile.email} />

        <div className="min-w-0 flex-1">
          <p className="text-[12px] uppercase tracking-[.18em] text-[#111113]">
            Palier {state.tier.name}
          </p>
          <ul className="mt-5 flex flex-col gap-3">
            {state.tier.perks.map((perk) => (
              <li key={perk} className="text-sm leading-relaxed text-[#2a2a2e]">
                {perk}
              </li>
            ))}
          </ul>

          {state.next && (
            <p className="mt-5 max-w-[420px] text-sm leading-relaxed text-[#6b6b73]">
              {state.pristine
                ? `Le palier ${state.next.name} s’ouvre à ${state.next.from} points, soit un point par tranche de 100 FCFA.`
                : `Encore ${state.remaining} point${state.remaining > 1 ? 's' : ''} et le palier ${state.next.name} vous ouvre : ${state.next.perks[0].toLowerCase()}.`}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------ vue d’ensemble */

function Overview({
  count,
  subtotal,
  lines,
  favorites,
  recents,
  profile,
  onGo,
}: {
  count: number
  subtotal: number
  lines: ReturnType<typeof useCart>['lines']
  favorites: Product[]
  recents: Product[]
  profile: ProfileData
  onGo: (id: TabId) => void
}) {
  const missing = SHOP.freeShippingFrom - subtotal
  // Une valeur n’apparaît que si elle apprend quelque chose. « Aucune » ou
  // « Par défaut » remplissent la colonne sans rien dire.
  const value = (id: TabId): string => {
    if (id === 'favoris') return favorites.length > 0 ? `${favorites.length} produit${favorites.length > 1 ? 's' : ''}` : ''
    if (id === 'adresse') return hasAddress(profile) ? profile.city : 'À compléter'
    return ''
  }

  return (
    <div className="flex flex-col gap-16">
      {/* Rubriques : seule navigation sur mobile, d’où leur disparition au-delà
          de lg, où la colonne de gauche fait déjà ce travail. */}
      <section aria-labelledby="rubriques" className="lg:hidden">
        <h2 id="rubriques" className="sr-only">
          Rubriques du compte
        </h2>
        <ul className="flex flex-col gap-1">
          {SECTIONS.filter((s) => s.id !== 'apercu').map(({ id, label, hint }) => (
            <li key={id}>
              <button type="button" onClick={() => onGo(id)} className="group flex w-full items-baseline gap-5 py-5 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] text-[#111113]">{label}</span>
                  <span className="mt-1 block truncate text-[13px] text-[#6b6b73]">{hint}</span>
                </span>
                {value(id) && <span className="shrink-0 text-[13px] text-[#2a2a2e]">{value(id)}</span>}
                <ChevronRight
                  size={15}
                  strokeWidth={1.6}
                  aria-hidden="true"
                  className="shrink-0 self-center text-[#ebebee] opacity-0 transition-opacity group-hover:opacity-100"
                />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* ----------------------------------- carte de fidélité des membres */}
      {profile.member && <LoyaltyCardSection profile={profile} />}

      {/* ------------------------------------------------------- panier */}
      <section aria-labelledby="panier-en-cours">
        <SectionTitle
          id="panier-en-cours"
          title="Votre panier"
          link={count > 0 ? { to: ROUTES.cart, label: 'Voir le panier' } : undefined}
        />
        {count === 0 ? (
          <Empty
            icon={ShoppingBag}
            title="Votre panier est vide"
            text="Découvrez nos nouveautés et nos best-sellers."
            action={{ to: `${ROUTES.catalog}?tag=nouveautes`, label: 'Voir les nouveautés' }}
          />
        ) : (
          <div>
            <ul className="flex flex-col gap-2">
              {lines.map((line) => (
                <li key={`${line.productId}-${line.shade ?? ''}`} className="flex items-center gap-5 py-4">
                  <Link to={productPath(line.product.id)} className="shrink-0">
                    <Thumb product={line.product} className="h-[72px] w-[72px]" />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] text-[#6b6b73]">{line.product.brand}</p>
                    <Link to={productPath(line.product.id)} className="mt-1 block truncate text-sm text-[#111113] hover:text-[#6b6b73]">
                      {line.product.name}
                    </Link>
                    <p className="mt-1 text-[12px] text-[#6b6b73]">
                      {line.shade ? `${line.shade} · ` : ''}
                      Quantité {line.qty}
                    </p>
                  </div>
                  <p className="shrink-0 text-sm text-[#111113]">{formatPrice(line.qty * line.product.price)}</p>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 py-5 text-sm">
              <span className="text-[#6b6b73]">
                {missing > 0 ? `Encore ${formatPrice(missing)} pour la livraison offerte` : 'Livraison offerte'}
              </span>
              <span className="text-[#111113]">Sous-total {formatPrice(subtotal)}</span>
            </div>
          </div>
        )}
      </section>

      {/* ------------------------------------------------------ favoris */}
      {favorites.length > 0 && (
        <section aria-labelledby="favoris-apercu">
          <SectionTitle
            id="favoris-apercu"
            title="Vos favoris"
            onLink={{ label: 'Tout voir', onClick: () => onGo('favoris') }}
          />
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3">
            {favorites.slice(0, 3).map((product) => (
              <Tile key={product.id} product={product} />
            ))}
          </div>
        </section>
      )}

      {/* --------------------------------------------------- vus récemment */}
      {recents.length > 0 && (
        <section aria-labelledby="vus-recemment">
          <SectionTitle id="vus-recemment" title="Vus récemment" />
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3">
            {recents.slice(0, 3).map((product) => (
              <Tile key={product.id} product={product} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- commandes */

function Orders() {
  const [orders, setOrders] = useState<Order[]>([])
  const [refreshFailures, setRefreshFailures] = useState(0)
  useEffect(() => {
    let active = true
    const cached = readOrders()
    setOrders(cached)
    Promise.all(cached.map((order) => refreshOrder(order.number).catch(() => null))).then((updated) => {
      if (!active) return
      const failures = updated.filter((order) => order === null).length
      const next = updated.map((order, index) => order ?? cached[index])
      setOrders(next)
      setRefreshFailures(failures)
      cacheOrders(next)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex flex-col gap-8">
      <SectionTitle id="commandes-titre" title="Vos commandes" />

      {refreshFailures > 0 && (
        <p role="status" className="text-sm leading-relaxed text-[#2a2a2e]">
          Certaines commandes n’ont pas pu être actualisées. Les informations enregistrées sur cet appareil restent
          affichées; réessayez plus tard.
        </p>
      )}

      {orders.length === 0 ? (
        <Empty
          icon={Package}
          title="Aucune commande"
          text="Vos commandes apparaîtront ici dès votre premier achat."
          action={{ to: ROUTES.catalog, label: 'Voir le catalogue' }}
        />
      ) : (
        <ul className="flex flex-col">
          {orders.map((order) => (
            <li key={order.number} className="py-7 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2">
                <div>
                  <p className="text-[12px] uppercase tracking-[.18em] text-[#111113]">{order.number}</p>
                  <p className="mt-2 text-sm text-[#6b6b73]">
                    {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(new Date(order.placedAt))} ·{' '}
                    {STATUS_LABEL[order.status]}
                  </p>
                </div>
                <p className="text-[15px] text-[#111113]">
                  {formatPrice(order.totals.total)}
                  {order.pricingStatus === 'awaiting_confirmation' && (
                    <span className="mt-1 block text-[12px] text-[#6b6b73]">Sous-total provisoire</span>
                  )}
                </p>
              </div>

              <ul className="mt-4 flex flex-col gap-1.5">
                {order.items.map((item, index) => (
                  <li key={`${item.productId}-${index}`} className="text-sm text-[#6b6b73]">
                    {item.brand} — {item.name}
                    {item.variantLabel ? ` · ${item.variantLabel}` : ''} · ×{item.qty}
                  </li>
                ))}
              </ul>

              {order.shippingMethod && (
                <p className="mt-4 text-sm text-[#6b6b73]">
                  {order.shippingMethod.label}
                  {order.deliveryWindow
                    ? ` · estimée ${formatDeliveryWindow([
                        new Date(order.deliveryWindow[0]),
                        new Date(order.deliveryWindow[1]),
                      ])}`
                    : ''}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="pt-7">
        <p className="text-[12px] uppercase tracking-[.18em] text-[#111113]">Une question sur une commande ?</p>
        <p className="mt-2 max-w-[520px] text-sm leading-relaxed text-[#6b6b73]">
          Communiquez-nous son numéro : il figure ci-dessus et dans l’e-mail de confirmation.
        </p>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- favoris */

function Favorites({ products }: { products: Product[] }) {
  return (
    <div className="flex flex-col gap-8">
      <SectionTitle
        id="favoris-titre"
        title="Vos favoris"
      />
      {products.length === 0 ? (
        <Empty
          icon={Heart}
          title="Aucun favori"
          text="Touchez le cœur sur une fiche produit pour la retrouver ici."
          action={{ to: ROUTES.catalog, label: 'Voir le catalogue' }}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {products.map((product) => (
              <Tile
                key={product.id}
                product={product}
                action={
                  <button
                    type="button"
                    onClick={() => removeFavorite(product.id)}
                    className="absolute right-3 top-3 grid h-8 w-8 place-items-center bg-white/95 text-[#2a2a2e] transition-colors hover:text-[#b11c47]"
                    aria-label={`Retirer ${product.name} des favoris`}
                  >
                    <Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />
                  </button>
                }
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => clearFavorites()}
            className="self-start text-[13px] text-[#6b6b73] underline-offset-4 transition-colors hover:text-[#111113] hover:underline"
          >
            Vider la liste
          </button>
        </>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- livraison */

function Delivery({ profile, onSave }: { profile: ProfileData; onSave: (data: ProfileData) => void }) {
  const [draft, setDraft] = useState(profile)
  const [saved, setSaved] = useState(false)

  const field = (key: keyof ProfileData, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }))
    setSaved(false)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    writeProfile(draft)
    onSave(draft)
    setSaved(true)
  }

  return (
    <div className="flex flex-col gap-8">
      <SectionTitle id="adresse-titre" title="Adresse de livraison" />
      <form onSubmit={submit}>
        <p className="mb-7 text-sm leading-[1.8] text-[#2a2a2e]">
          Renseignez votre adresse une fois : elle remplira vos prochaines commandes.
        </p>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="adr-prenom">Prénom</label>
            <input id="adr-prenom" placeholder="Prénom" className={FIELD} autoComplete="given-name" value={draft.firstName} onChange={(e) => field('firstName', e.target.value)} />
          </div>
          <div>
            <label className={LABEL} htmlFor="adr-nom">Nom</label>
            <input id="adr-nom" placeholder="Nom" className={FIELD} autoComplete="family-name" value={draft.lastName} onChange={(e) => field('lastName', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL} htmlFor="adr-rue">Adresse</label>
            <input id="adr-rue" className={FIELD} autoComplete="street-address" placeholder="Rue, immeuble, appartement" value={draft.address} onChange={(e) => field('address', e.target.value)} />
          </div>
          <div>
            <label className={LABEL} htmlFor="adr-ville">Ville</label>
            <input id="adr-ville" placeholder="Ville" className={FIELD} autoComplete="address-level2" value={draft.city} onChange={(e) => field('city', e.target.value)} />
          </div>
          <div>
            <label className={LABEL} htmlFor="adr-repere">Repère</label>
            <input id="adr-repere" className={FIELD} placeholder="En face de la pharmacie…" value={draft.landmark} onChange={(e) => field('landmark', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL} htmlFor="adr-tel">Téléphone</label>
            <input id="adr-tel" type="tel" className={FIELD} autoComplete="tel" placeholder="+225 00 00 00 00" value={draft.phone} onChange={(e) => field('phone', e.target.value)} />
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-4">
          <button type="submit" className={SOLID}>
            Enregistrer
          </button>
          {saved && (
            <p role="status" className="text-[13px] text-[#2a2a2e]">
              Vos informations sont enregistrées.
            </p>
          )}
        </div>
      </form>
    </div>
  )
}

/* ------------------------------------------------------------ préférences */

function Preferences({
  profile,
  onSave,
  onWipe,
}: {
  profile: ProfileData
  onSave: (data: ProfileData) => void
  onWipe: () => void
}) {
  const [draft, setDraft] = useState(profile)
  const [saved, setSaved] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    writeProfile(draft)
    onSave(draft)
    setSaved(true)
  }

  return (
    <div className="flex flex-col gap-8">
      <SectionTitle id="pref-titre" title="Préférences" />

      <form onSubmit={submit}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="pref-prenom">Prénom affiché</label>
            <input
              id="pref-prenom"
              className={FIELD}
              autoComplete="given-name"
              value={draft.firstName}
              onChange={(e) => { setDraft({ ...draft, firstName: e.target.value }); setSaved(false) }}
            />
          </div>
          <div>
            <label className={LABEL} htmlFor="pref-email">Adresse e-mail</label>
            <input
              id="pref-email"
              type="email"
              className={FIELD}
              autoComplete="email"
              placeholder="vous@exemple.com"
              value={draft.email}
              onChange={(e) => { setDraft({ ...draft, email: e.target.value }); setSaved(false) }}
            />
          </div>
        </div>

        <fieldset className="mt-7">
          <legend className="mb-1 block text-[12px] text-[#6b6b73]">Rester informée</legend>
          <Check
            checked={draft.newsletter}
            onChange={(v) => { setDraft({ ...draft, newsletter: v }); setSaved(false) }}
            label="Recevoir nos nouveautés et nos offres par e-mail"
          />
          <Check
            checked={draft.sms}
            onChange={(v) => { setDraft({ ...draft, sms: v }); setSaved(false) }}
            label="Être prévenu par SMS du départ de ma commande"
          />
          <p className="mt-4 text-[13px] leading-[1.7] text-[#6b6b73]">
            Vous pouvez modifier ces choix à tout moment.
          </p>
        </fieldset>

        <div className="mt-7 flex flex-wrap items-center gap-4">
          <button type="submit" className={SOLID}>
            Enregistrer
          </button>
          {saved && (
            <p role="status" className="text-[13px] text-[#2a2a2e]">
              Vos informations sont enregistrées.
            </p>
          )}
        </div>
      </form>

      <DeleteAccount
        profile={profile}
        onDelete={() => {
          onWipe()
          // Le formulaire au-dessus garde sa propre copie : sans ce retour à
          // vide, il afficherait encore les anciennes coordonnées, et un
          // « Enregistrer » les réécrirait aussitôt.
          setDraft(EMPTY_PROFILE)
          setSaved(false)
        }}
      />

      <DataNotice />
    </div>
  )
}

/* ------------------------------------------------------------- briques UI */

function SectionTitle({
  id,
  title,
  link,
  onLink,
}: {
  id: string
  title: string
  /** Renvoi vers une autre page. */
  link?: { to: string; label: string }
  /** Renvoi vers une rubrique du compte, qui ne change que la requête. */
  onLink?: { label: string; onClick: () => void }
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4 pb-3">
      <h2 id={id} className="text-[23px] kaushan text-[#111113]">
        {title}
      </h2>
      {link && (
        <Link to={link.to} className="shrink-0 text-xs text-[#6b6b73] underline-offset-4 hover:underline">
          {link.label}
        </Link>
      )}
      {onLink && (
        <button
          type="button"
          onClick={onLink.onClick}
          className="shrink-0 text-xs text-[#6b6b73] underline-offset-4 hover:underline"
        >
          {onLink.label}
        </button>
      )}
    </div>
  )
}

function Empty({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: typeof Heart
  title: string
  text: string
  action?: { to: string; label: string }
}) {
  return (
    <div className="flex flex-col items-center bg-gray-100 px-6 py-16 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-white text-">
        <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <p className="mt-6 text-[15px] text-[#111113]">{title}</p>
      <p className="mt-3 max-w-[460px] text-sm leading-[1.8] text-[#6b6b73]">{text}</p>
      {action && (
        <Link
          to={action.to}
          className={`${OUTLINE} mt-7 capitalize`}
        >
          {action.label}
        </Link>
      )}
    </div>
  )
}

/** Case à cocher dessinée : la case native ignore `accent-color` sur Safari. */
function Check({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm text-[#111113]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center bg-[#f7f5f3] text-white transition-colors peer-checked:bg-[#111113] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#6b6b73]"
      >
        <CheckIcon size={12} strokeWidth={2.4} className={checked ? 'opacity-100' : 'opacity-0'} />
      </span>
      {label}
    </label>
  )
}

/**
 * Surface d’image.
 *
 * Aucune photographie de la boutique n’est encore disponible : les visuels du
 * catalogue sont des emprunts à d’autres marques, et un faux flacon dessiné
 * n’est pas plus honnête. On montre donc une surface ivoire, et rien d’autre,
 * jusqu’à ce que de vraies images existent.
 */
function Thumb({ product, className = '' }: { product: Product; className?: string }) {
  return <ProductVisual product={product} className={`bg-[#f7f5f3] ${className}`} />
}

function Tile({ product, action }: { product: Product; action?: ReactNode }) {
  return (
    <article className="group relative">
      <Link to={productPath(product.id)} className="block overflow-hidden" aria-label={`Voir ${product.name}`}>
        <ProductVisual product={product} className="aspect-[1.16/1] bg-[#f7f5f3]" />
      </Link>
      {action}
      <div className="pt-4">
        <p className="text-[12px] text-[#6b6b73]">{product.brand}</p>
        <Link to={productPath(product.id)} className="mt-1.5 line-clamp-2 block text-sm leading-snug text-[#111113] hover:text-[#6b6b73]">
          {product.name}
        </Link>
        <p className="mt-2 text-sm text-[#2a2a2e]">{formatPrice(product.price)}</p>
      </div>
    </article>
  )
}
