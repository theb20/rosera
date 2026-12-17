import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Heart,
  Menu,
  ShoppingBag,
  UserRound,
  X,
} from 'lucide-react'
import { useCart } from '../context/CartContext'
import { useFavorites } from '../lib/favorites'
import { apiRequest } from '../lib/api'
import Logo from './Logo'
import { useAccount } from '../context/AccountContext'
import { ROUTES, signupPath } from '../routes'
import SearchBar from './SearchBar'
import { DEFAULT_HEADER_BANNERS, isHeaderBanner } from '../data/headerBanners'
import { usePublicAdminConfig } from '../lib/publicConfig'

/**
 * Menu principal.
 *
 * Chaque entrée doit mener à un rayon qui contient quelque chose. Deux
 * d’entre elles pointaient vers des catégories inexistantes —
 * `?cat=coffrets` et `?cat=marques` — et ouvraient un catalogue vide sous
 * un titre générique : le lien répondait, mais ne tenait rien.
 */
interface CategoryLink {
  id: string
  label: string
  href: string
}

const DEFAULT_CATEGORIES: CategoryLink[] = [
  // Les coffrets ne sont pas une catégorie mais une étiquette : voir
  // `isGift` dans `data/products`.
  { id: 'cadeaux', label: 'Idées cadeaux', href: `${ROUTES.catalog}?tag=cadeaux` },
  { id: 'collections', label: 'Collections', href: ROUTES.collections },
  { id: 'parfums', label: 'Parfums', href: `${ROUTES.catalog}?cat=parfum` },
  { id: 'corps', label: 'Bain & Corps', href: `${ROUTES.catalog}?cat=corps` },
  { id: 'soin', label: 'Art de vivre', href: `${ROUTES.catalog}?cat=soin` },
  // « La Maison », c’est la maison elle-même, pas un rayon de marques.
  { id: 'maison', label: 'La Maison', href: ROUTES.about },
  { id: 'signature', label: 'Collections signature', href: `${ROUTES.catalog}?tag=promos` },
]

function PromoBar() {
  const [visible, setVisible] = useState(true)
  const { value, error } = usePublicAdminConfig('header-banners', DEFAULT_HEADER_BANNERS)
  const offer = Array.isArray(value) ? value.filter(isHeaderBanner).find((banner) => banner.slot === 'offer' && banner.active) : undefined

  useEffect(() => {
    if (error) console.error('Impossible de charger les bandeaux du site.', error)
  }, [error])

  if (!visible || !offer) return null

  return (
    <div className="relative flex min-h-[66px] items-center bg-white px-8 text-[#55555d] max-md:min-h-[58px] max-md:px-4">
      <p className="flex flex-col gap-1 text-[13px] max-md:text-[11px]">
        <strong className="text-xs text-[#4b4b52] underline underline-offset-4">{offer.title}</strong>
        <span>{offer.text}</span>
      </p>
      <button
        className="absolute right-8 top-1/2 -translate-y-1/2 p-1 text-[#57575d] max-md:right-3"
        type="button"
        aria-label="Fermer l’offre"
        onClick={() => setVisible(false)}
      >
        <X size={16} />
      </button>
    </div>
  )
}

function CategoryNav({ open, onNavigate, items }: { open: boolean; onNavigate: () => void; items: CategoryLink[] }) {
  return (
    <nav
      className={`${open ? 'flex' : 'hidden'} absolute left-0 top-full z-20 w-full bg-white px-4 shadow-lg md:static md:flex md:w-auto md:flex-1 md:bg-transparent md:px-0 md:shadow-none`}
      aria-label="Menu principal"
    >
      <div className="flex w-full flex-col md:contents">
      <ul className="flex w-full flex-col gap-0 text-[11px] uppercase tracking-[.1em] text-[#55555d] md:flex-row md:items-center md:justify-start md:gap-[clamp(14px,2.2vw,42px)]">
        {items.map(({ id, label, href }) => (
          <li className="shrink-0" key={id}>
            <Link
              className="flex h-11 items-center whitespace-nowrap border-b border-[#ecebed] md:border-0"
              to={href}
              onClick={onNavigate}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
      <AccountLinksMobile onNavigate={onNavigate} />
      </div>
    </nav>
  )
}

/**
 * Accès au compte dans le menu mobile.
 *
 * `AccountMenu` est en `hidden md:block` : il s’ouvre au survol, geste qui
 * n’existe pas au doigt. Sur téléphone, l’en-tête ne menait donc ni à
 * l’espace compte, ni à la connexion, ni au suivi de commande — seul le
 * cœur des favoris y conduisait, par un détour. Ces liens reprennent les
 * mêmes destinations, à la fin du panneau de catégories.
 */
function AccountLinksMobile({ onNavigate }: { onNavigate: () => void }) {
  const { etat } = useAccount()
  // Proposer « Mon espace » à qui n'est pas connectée mène à un mur: le garde
  // la renvoie aussitôt vers la connexion. Autant l'y conduire directement.
  const links: [label: string, to: string][] =
    etat === 'connectee'
      ? [
          ['Mon espace', ROUTES.account],
          ['Suivre une commande', ROUTES.trackOrder],
        ]
      : [
          ['Connexion', ROUTES.login],
          ['Créez votre compte', signupPath],
          ['Suivre une commande', ROUTES.trackOrder],
        ]

  return (
    <ul className="flex w-full flex-col bg-[#faf9f7] text-[11px] uppercase tracking-[.1em] text-[#55555d] md:hidden">
      {links.map(([label, to]) => (
        <li key={to}>
          <Link className="flex h-11 items-center" to={to} onClick={onNavigate}>
            {label}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * Panneau compte, ouvert au survol du pictogramme.
 *
 * Tout passe par `group-hover` et `group-focus-within` : aucun état React,
 * donc rien à refermer à la main ni à synchroniser. `focus-within` est ce qui
 * rend le panneau atteignable au clavier — le lien déclencheur est lui-même
 * dans le groupe, le tabulation l’ouvre avant d’y entrer.
 */
/** Cœur de l’en-tête : mène aux favoris de l’espace compte, avec leur nombre. */
function FavoritesLink() {
  const favorites = useFavorites()
  return (
    <Link
      to={`${ROUTES.account}?onglet=favoris`}
      className="relative shrink-0 text-[#4c4c54]"
      aria-label={`Favoris, ${favorites.length} article${favorites.length === 1 ? '' : 's'}`}
    >
      <Heart size={21} strokeWidth={1.5} />
      {favorites.length > 0 && (
        <span className="absolute -right-2 -top-2 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#a68d68] px-1 text-[10px] text-white">
          {favorites.length}
        </span>
      )}
    </Link>
  )
}

function AccountMenu() {
  const { account, etat, signout } = useAccount()
  const connectee = etat === 'connectee'
  return (
    <div className="group relative hidden shrink-0 md:block">
      <Link
        to={connectee ? ROUTES.account : ROUTES.login}
        className="relative grid h-8 place-items-center text-[#4c4c54]"
        aria-label={connectee ? 'Mon compte' : 'Se connecter'}
      >
        <UserRound size={21} strokeWidth={1.5} />
        {/* Trait sous le pictogramme : relie visuellement la flèche au bouton. */}
        <span className="absolute -bottom-1 left-0 right-0 h-px scale-x-0 bg-[#a68d68] transition-transform duration-200 group-hover:scale-x-100 group-focus-within:scale-x-100" />
      </Link>

      {/* pt-4 plutôt qu’une marge : la zone de survol touche le pictogramme,
          sinon le panneau se refermerait en traversant l’espace vide. */}
      <div className="invisible absolute -right-15 top-full z-50 w-[420px] pt-4 opacity-0 transition-[opacity,visibility] duration-200 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
        <div className="relative border border-[#e6e5e3] bg-white px-10 py-9 shadow-[0_18px_40px_rgba(0,0,0,.08)]">
          {/* Flèche : un carré pivoté dont le bord bas est masqué par le panneau. */}
          <span className="absolute -top-[7px] right-16 h-3 w-3 rotate-45 border-l border-t border-[#e6e5e3] bg-white" />

          <p className="zeyada text-center text-[42px] leading-[1.1] text-[#3f3f45]">
            {connectee && account?.firstName ? `Bonjour ${account.firstName}` : 'Les Amis de la Rosera'}
          </p>
          <p className="mt-3 text-center text-sm leading-relaxed text-[#6a6b72]">
            {connectee
              ? 'Retrouvez vos commandes, vos favoris et vos informations.'
              : 'Découvrez les privilèges exclusifs et les avantages réservés à nos membres'}
          </p>

          {connectee ? (
            <>
              <Link
                to={ROUTES.account}
                className="mt-7 block bg-[#55555c] py-4 text-center text-xs uppercase tracking-[.12em] text-white transition-colors hover:bg-[#3c3c44]"
              >
                Mon espace
              </Link>
              <Link
                to={ROUTES.trackOrder}
                className="mx-auto mt-6 block w-fit text-xs text-[#9a9aa2] transition-colors hover:text-[#55565d]"
              >
                Suivre une commande
              </Link>
              <button
                type="button"
                onClick={() => void signout()}
                className="mx-auto mt-3 block w-fit border-b border-[#c9c8c6] pb-0.5 text-xs text-[#9a9aa2] transition-colors hover:border-[#55565d] hover:text-[#55565d]"
              >
                Se déconnecter
              </button>
            </>
          ) : (
            <>
              <Link
                to={ROUTES.login}
                className="mt-7 block bg-[#55555c] py-4 text-center text-xs uppercase tracking-[.12em] text-white transition-colors hover:bg-[#3c3c44]"
              >
                Connexion
              </Link>
              <Link
                to={signupPath}
                className="mt-3 block border border-[#d9d8d6] py-4 text-center text-xs uppercase tracking-[.12em] text-[#4c4c54] transition-colors hover:border-[#55555c]"
              >
                Créez votre compte
              </Link>
              <Link
                to={ROUTES.trackOrder}
                className="mx-auto mt-6 block w-fit text-xs text-[#9a9aa2] transition-colors hover:text-[#55565d]"
              >
                Suivre une commande
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Header() {
  const { count } = useCart()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [navigation, setNavigation] = useState(DEFAULT_CATEGORIES)
  /**
   * L’accueil garde son en-tête en permanence.
   *
   * Partout ailleurs il s’escamote vers le bas pour rendre de la hauteur à
   * la lecture — 163 px repris sur une fiche produit ou une page d’aide,
   * c’est beaucoup. L’accueil ne se lit pas, il se parcourt : on y saute
   * d’un rayon à l’autre, et la navigation doit rester sous la main sans
   * avoir à remonter d’un geste pour la rappeler.
   */
  const colleToujours = pathname === ROUTES.home
  const headerRef = useRef<HTMLElement>(null)
  // L’en-tête s’efface quand on descend, revient dès qu’on remonte.
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    let active = true
    apiRequest<{ items?: CategoryLink[] }>('/v1/catalog/home-navigation')
      .then(({ items }) => {
        if (active && Array.isArray(items) && items.length > 0) setNavigation(items)
      })
      .catch((error: unknown) => {
        console.error('Impossible de charger le menu de la boutique.', error)
      })
    return () => { active = false }
  }, [])

  /**
   * Publie la hauteur réelle de l’en-tête dans `--header-h`.
   *
   * Un en-tête collant recouvre le haut de la page : tout ce qui se cale
   * dessous (galerie produit, ancres) a besoin de cette hauteur. L’écrire en
   * dur serait faux dès que la barre promo est fermée ou que l’écran change
   * de taille — d’où la mesure, tenue à jour par ResizeObserver.
   */
  useEffect(() => {
    const node = headerRef.current
    if (!node) return
    const publish = () =>
      document.documentElement.style.setProperty('--header-h', `${node.offsetHeight}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /**
   * Masquage au défilement.
   *
   * Il ne disparaît qu’après 120 px : plus tôt, un simple à-coup en haut de
   * page le ferait clignoter. Jamais quand le menu mobile est ouvert —
   * l’escamoter emporterait le menu avec lui — ni sur l’accueil.
   *
   * Dans ces deux cas on n’installe pas l’écouteur du tout : un écouteur
   * qui tourne à chaque pixel pour ne jamais rien changer est du travail
   * payé par la batterie du visiteur.
   */
  useEffect(() => {
    if (open || colleToujours) {
      setHidden(false)
      return
    }
    let dernier = window.scrollY
    let ticking = false

    const mesure = () => {
      ticking = false
      const y = window.scrollY
      const delta = y - dernier
      // Seuil de 6 px : en deçà, c’est du bruit (trackpad, rebond iOS).
      if (Math.abs(delta) < 6) return
      setHidden(delta > 0 && y > 120)
      dernier = y
    }

    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(mesure)
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [open, colleToujours])

  return (
    <header
      ref={headerRef}
      className={`sticky top-0 z-40 border-b border-[#ecebed] bg-white text-[#414147] transition-transform duration-300 ${
        hidden ? '-translate-y-full' : 'translate-y-0'
      }`}
    >
      <div className="relative">
        <div className="relative mx-auto flex h-24 max-w-[1600px] items-center gap-10 px-8 max-lg:gap-5 max-md:h-[72px] max-md:gap-3 max-md:px-4">
          <button
            className="grid shrink-0 place-items-center md:hidden"
            onClick={() => setOpen(!open)}
            aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'}
            aria-expanded={open}
            type="button"
          >
            {open ? <X size={23} /> : <Menu size={23} />}
          </button>
          <Logo size={52} priority className="max-md:[--logo-size:42px]" />
          <CategoryNav open={open} onNavigate={() => setOpen(false)} items={navigation} />
          <div className="flex shrink-0 items-center gap-[19px] max-md:ml-auto max-md:gap-3">
            {/* `?country=ci` n’était lu par personne : le lien rouvrait le
                catalogue entier. Il mène à la seule page qui dit vraiment où
                la maison livre et dans quelle monnaie elle encaisse. */}
            <Link
              to={`${ROUTES.help}#livraison`}
              className="whitespace-nowrap text-xs max-lg:hidden"
              aria-label="Pays et devise : Côte d’Ivoire, franc CFA"
            >
              🇨🇮 / FCFA
            </Link>
            <SearchBar />
            <FavoritesLink />
            <AccountMenu />
            <Link to={ROUTES.cart} className="relative hidden shrink-0 text-[#4c4c54] md:block" aria-label={`Panier, ${count} article${count === 1 ? '' : 's'}`}>
              <ShoppingBag size={18} strokeWidth={1.5} />
              {count > 0 && <span className="absolute -right-2 -top-2 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#a68d68] px-1 text-[10px] text-white">{count}</span>}
            </Link>
          </div>
          <Link to={ROUTES.cart} className="relative grid shrink-0 place-items-center text-[#4c4c54] md:hidden" aria-label={`Panier, ${count} article${count === 1 ? '' : 's'}`}>
            <ShoppingBag size={22} strokeWidth={1.6} />
            {count > 0 && <span className="absolute -right-2 -top-2 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#a68d68] px-1 text-[10px] text-white">{count}</span>}
          </Link>
        </div>
      </div>
      {pathname !== ROUTES.account && <PromoBar />}
    </header>
  )
}
