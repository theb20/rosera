import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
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
import { queryKeys } from '../lib/queryKeys'
import Logo from './Logo'
import { useAccount } from '../context/AccountContext'
import { ROUTES, signupPath } from '../routes'
import SearchBar from './SearchBar'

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
  { id: 'maquillage', label: 'Maquillage', href: `${ROUTES.catalog}?cat=maquillage` },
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

/** Pictogramme d’en-tête : même gabarit pour tous, cible tactile de 44 px. */
const ICONE = 'relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#66002C] transition-colors hover:bg-[#66002C]/5'

/** Pastille de comptage, commune au panier et aux favoris. */
function Pastille({ n }: { n: number }) {
  if (n <= 0) return null
  return (
    <span className="absolute right-1 top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#66002C] px-1 text-[10px] font-semibold leading-none text-white">
      {n}
    </span>
  )
}

/** Navigation centrale sur une ligne, masquée aux formats qui utilisent le tiroir. */
function CategoryNav({ items, actif, compact }: { items: CategoryLink[]; actif: (href: string) => boolean; compact: boolean }) {
  return (
    <nav
      className={`hidden min-w-0 flex-1 transition-[max-width,opacity] duration-300 xl:block ${
        compact
          ? 'max-w-0 overflow-hidden opacity-0'
          : 'max-w-[1200px] overflow-x-auto opacity-100 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
      }`}
      aria-label="Menu principal"
      aria-hidden={compact}
    >
      <ul className="mx-auto flex w-max min-w-full items-center justify-center gap-[clamp(10px,1vw,18px)] px-3">
        {items.map(({ id, label, href }) => {
          const ici = actif(href)
          return (
            <li className="shrink-0" key={id}>
              <Link
                className={`flex h-11 items-center whitespace-nowrap text-[12px] font-medium uppercase tracking-[.08em] transition-colors ${
                  ici ? 'text-[#66002C]' : 'text-[#66002C]/90 hover:text-[#111113]'
                }`}
                to={href}
                aria-current={ici ? 'page' : undefined}
                tabIndex={compact ? -1 : undefined}
              >
                {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * Menu mobile : panneau plein écran révélé en cascade.
 *
 * Il est posé par `createPortal` sur `document.body` : l’en-tête porte une
 * `transform` pour s’escamoter, et un élément `fixed` à l’intérieur d’un
 * ancêtre transformé se positionne par rapport à cet ancêtre, pas par
 * rapport à l’écran — le tiroir serait décalé, ou coupé.
 */
function DrawerMobile({
  open,
  onClose,
  items,
  actif,
}: {
  open: boolean
  onClose: () => void
  items: CategoryLink[]
  actif: (href: string) => boolean
}) {
  const { etat } = useAccount()
  const location = useLocation()
  const returnTo = location.pathname + location.search
  const rootRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(open)

  useLayoutEffect(() => {
    if (!open) return
    let active = true
    void import('../motion/gsap')
      .then(() => {
        if (active) setVisible(true)
      })
      .catch((error: unknown) => {
        console.error('Impossible de charger l’animation du menu.', error)
        if (active) setVisible(true)
      })
    return () => { active = false }
  }, [open])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || (!open && !visible) || (open && !visible)) return
    let active = true
    let revert = () => {}
    void animateDrawer(root, open, visible, () => setVisible(false))
      .then((cleanup) => {
        if (active) revert = cleanup
        else cleanup()
      })
      .catch((error: unknown) => {
        console.error('Impossible de jouer l’animation du menu.', error)
      })
    return () => {
      active = false
      revert()
    }
  }, [open, visible])

  // Garder le défilement bloqué jusqu'à la fin de la fermeture animée.
  useEffect(() => {
    if (!visible) return
    const avant = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const auClavier = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', auClavier)
    return () => {
      document.body.style.overflow = avant
      window.removeEventListener('keydown', auClavier)
    }
  }, [visible, onClose])

  // Proposer « Mon espace » à qui n'est pas connectée mène à un mur: le garde
  // la renvoie aussitôt vers la connexion. Autant l'y conduire directement.
  const compte: [label: string, to: string][] =
    etat === 'connectee'
      ? [
          ['Mon espace', ROUTES.account],
          ['Mes favoris', `${ROUTES.account}?onglet=favoris`],
          ['Suivre une commande', ROUTES.trackOrder],
        ]
      : [
          ['Connexion', ROUTES.login],
          ['Créez votre compte', signupPath],
          ['Suivre une commande', ROUTES.trackOrder],
        ]

  return createPortal(
    <div
      ref={rootRef}
      className={`fixed inset-0 z-[60] xl:hidden ${visible ? '' : 'invisible pointer-events-none'}`}
      aria-hidden={!open}
    >
      <div
        className="absolute inset-0 bg-[#111113]/45"
        onClick={onClose}
      />
      <div data-sm-prelayer className="absolute inset-0 z-[1] bg-[#F4C6D0]" />
      <div data-sm-prelayer className="absolute inset-0 z-[2] bg-[#66002C]" />
      <div
        data-sm-panel
        id="rosera-mobile-navigation"
        className="absolute inset-0 z-[3] flex flex-col overflow-y-auto overscroll-contain bg-white px-6 pb-6 pt-[max(20px,env(safe-area-inset-top))] sm:px-10"
        role="dialog"
        aria-label="Navigation principale"
        aria-modal={open}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="flex min-h-12 shrink-0 items-center justify-between pb-4">
          <Logo variant="wordmark" tone="rose" size={34} />
          <button
            type="button"
            className={ICONE}
            aria-label="Fermer le menu"
            onClick={onClose}
            tabIndex={open ? undefined : -1}
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 ">
          <p className="pb-3 text-[11px] font-medium uppercase tracking-[.18em] text-[#66002C]">Rayons</p>
          <ul className="sm:grid sm:grid-cols-2 sm:gap-x-8">
            {items.map(({ id, label, href }, index) => {
              const ici = actif(href)
              return (
                <li className="relative " key={id}>
                  <Link
                    className={`relative flex min-h-10 items-center pr-10 text-[clamp(1.65rem,7.5vw,2.45rem)] font-semibold  leading-[1.05] tracking-[-.07em] ${
                      ici ? 'text-[#b11c47]' : 'text-[#111113]'
                    }`}
                    to={href}
                    onClick={onClose}
                    aria-current={ici ? 'page' : undefined}
                    tabIndex={open ? undefined : -1}
                  >
                    <span className="overflow-hidden leading-[1.1]">
                      <span className="inline-block" data-sm-label>{label}</span>
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>

          <p className="pb-3 pt-7 text-[11px] font-medium uppercase tracking-[.18em] text-[#66002C]">Mon compte</p>
          <ul className="sm:grid sm:grid-cols-2 sm:gap-x-8">
            {compte.map(([label, to], index) => (
              <li className="relative " key={to}>
                <Link
                  className="relative flex min-h-10 items-center pr-10 text-[17px] font-medium text-[#111113]"
                  to={to}
                  state={
                    etat === 'deconnectee' && (to === ROUTES.login || to === signupPath)
                      ? { from: returnTo }
                      : undefined
                  }
                  onClick={onClose}
                  tabIndex={open ? undefined : -1}
                >
                  <span className="overflow-hidden leading-tight">
                    <span className="inline-block" data-sm-label>{label}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <Link
          data-sm-footer
          to={`${ROUTES.help}#livraison`}
          onClick={onClose}
          className="mt-6 shrink-0 text-[13px] text-[#6b6b73]"
          tabIndex={open ? undefined : -1}
        >
          Côte d’Ivoire · FCFA
        </Link>
      </div>
    </div>,
    document.body,
  )
}

async function animateDrawer(
  root: HTMLDivElement,
  open: boolean,
  visible: boolean,
  onCloseComplete: () => void,
): Promise<() => void> {
  const { gsap } = await import('../motion/gsap')
  const panel = root.querySelector<HTMLElement>('[data-sm-panel]')
  if (!panel) return () => {}
  const layers = gsap.utils.toArray<HTMLElement>('[data-sm-prelayer]', root)
  const labels = gsap.utils.toArray<HTMLElement>('[data-sm-label]', root)
  const numbers = gsap.utils.toArray<HTMLElement>('[data-sm-number]', root)
  const footer = root.querySelector<HTMLElement>('[data-sm-footer]')
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const poser = (cibles: HTMLElement[] | HTMLElement | null, vars: gsap.TweenVars) => {
    if (!cibles || (Array.isArray(cibles) && cibles.length === 0)) return
    gsap.set(cibles, vars)
  }
  const context = gsap.context(() => {
    if (open) {
      if (reducedMotion) {
        poser([...layers, panel], { xPercent: 0, autoAlpha: 1 })
        poser(labels, { yPercent: 0, rotate: 0 })
        poser(numbers, { opacity: 1 })
        poser(footer, { y: 0, opacity: 1 })
        return
      }

      poser([...layers, panel], { xPercent: 100, autoAlpha: 0 })
      poser(labels, { yPercent: 140, rotate: 10 })
      poser(numbers, { opacity: 0 })
      poser(footer, { y: 25, opacity: 0 })

      const timeline = gsap.timeline()
      layers.forEach((layer, index) => {
        timeline.to(layer, {
          xPercent: 0,
          autoAlpha: 1,
          duration: 0.5,
          ease: 'power4.out',
        }, index * 0.07)
      })

      const panelStart = (layers.length - 1) * 0.07 + 0.08
      timeline.to(panel, {
        xPercent: 0,
        autoAlpha: 1,
        duration: 0.65,
        ease: 'power4.out',
      }, panelStart)

      const itemsStart = panelStart + 0.65 * 0.15
      timeline.to(labels, {
        yPercent: 0,
        rotate: 0,
        duration: 0.8,
        ease: 'power4.out',
        stagger: 0.07,
      }, itemsStart)
      if (numbers.length > 0) {
        timeline.to(numbers, {
          opacity: 1,
          duration: 0.4,
          ease: 'power2.out',
          stagger: 0.05,
        }, itemsStart + 0.1)
      }
      if (footer) {
        timeline.to(footer, {
          y: 0,
          opacity: 1,
          duration: 0.5,
          ease: 'power3.out',
        }, itemsStart + 0.35)
      }
      return
    }

    if (visible && !reducedMotion) {
      gsap.to([...layers, panel], {
        xPercent: 100,
        duration: 0.32,
        ease: 'power3.in',
        overwrite: 'auto',
        onComplete: onCloseComplete,
      })
    } else if (visible) {
      onCloseComplete()
    } else {
      poser([...layers, panel], { xPercent: 100, autoAlpha: 0 })
      poser(labels, { yPercent: 140, rotate: 10 })
      poser(numbers, { opacity: 0 })
      poser(footer, { y: 25, opacity: 0 })
    }
  }, root)
  return () => context.revert()
}

/** Cœur de l’en-tête : mène aux favoris de l’espace compte, avec leur nombre. */
function FavoritesLink() {
  const favorites = useFavorites()
  return (
    <Link
      to={`${ROUTES.account}?onglet=favoris`}
      className={`${ICONE} max-md:hidden`}
      aria-label={`Favoris, ${favorites.length} article${favorites.length === 1 ? '' : 's'}`}
    >
      <Heart size={20} strokeWidth={1.6} />
      <Pastille n={favorites.length} />
    </Link>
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
function AccountMenu() {
  const { account, etat, signout } = useAccount()
  const location = useLocation()
  const returnTo = location.pathname + location.search
  const connectee = etat === 'connectee'
  const principal = 'mt-6 block rounded-full bg-[#111113] py-3.5 text-center text-xs font-semibold uppercase tracking-[.12em] text-white transition-colors hover:bg-[#2a2a2e]'
  const secondaire = 'mt-2.5 block rounded-full border border-[#d9d9de] py-3.5 text-center text-xs font-semibold uppercase tracking-[.12em] text-[#111113] transition-colors hover:border-[#111113]'

  return (
    <div className="group relative hidden shrink-0 md:block">
      <Link
        to={connectee ? ROUTES.account : ROUTES.login}
        state={connectee ? undefined : { from: returnTo }}
        className={ICONE}
        aria-label={connectee ? 'Mon compte' : 'Se connecter'}
      >
        <UserRound size={20} strokeWidth={1.6} />
      </Link>

      {/* pt-3 plutôt qu’une marge : la zone de survol touche le pictogramme,
          sinon le panneau se refermerait en traversant l’espace vide. */}
      <div className="invisible absolute -right-2 top-full z-50 w-[340px] pt-3 opacity-0 transition-[opacity,visibility] duration-200 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
        <div className="relative rounded-2xl border border-[#ebebee] bg-white p-7 shadow-[0_18px_44px_rgba(17,17,19,.10)]">
          {/* Flèche : un carré pivoté dont le bord bas est masqué par le panneau. */}
          <span className="absolute -top-[6px] right-6 h-3 w-3 rotate-45 rounded-tl-[3px] border-l border-t border-[#ebebee] bg-white" />

          <p className="text-[19px] font-semibold leading-tight tracking-[-.01em] text-[#111113]">
            {connectee && account?.firstName ? `Bonjour ${account.firstName}` : 'Les Amis de la Rosera'}
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-[#6b6b73]">
            {connectee
              ? 'Retrouvez vos commandes, vos favoris et vos informations.'
              : 'Découvrez les privilèges exclusifs et les avantages réservés à nos membres.'}
          </p>

          {connectee ? (
            <>
              <Link to={ROUTES.account} className={principal}>Mon espace</Link>
              <Link to={ROUTES.trackOrder} className={secondaire}>Suivre une commande</Link>
              <button
                type="button"
                onClick={() => void signout()}
                className="mx-auto mt-4 block w-fit text-xs text-[#6b6b73] underline underline-offset-4 transition-colors hover:text-[#111113]"
              >
                Se déconnecter
              </button>
            </>
          ) : (
            <>
              <Link to={ROUTES.login} state={{ from: returnTo }} className={principal}>Connexion</Link>
              <Link to={signupPath} state={{ from: returnTo }} className={secondaire}>Créez votre compte</Link>
              <Link
                to={ROUTES.trackOrder}
                className="mx-auto mt-4 block w-fit text-xs text-[#6b6b73] underline underline-offset-4 transition-colors hover:text-[#111113]"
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
  const { pathname, search } = useLocation()
  const [open, setOpen] = useState(false)
  const navigationQuery = useQuery({
    queryKey: queryKeys.homeNavigation,
    queryFn: () => apiRequest<{ items?: CategoryLink[] }>('/v1/catalog/home-navigation'),
    staleTime: 5 * 60_000,
  })
  const navigation = useMemo(() => {
    const items = navigationQuery.data?.items
    if (!Array.isArray(items) || items.length === 0) return DEFAULT_CATEGORIES
    const hasMaquillage = items.some((item) =>
      item.id === 'maquillage' || item.label.trim().toLowerCase() === 'maquillage',
    )
    return hasMaquillage ? items : [DEFAULT_CATEGORIES[0], ...items]
  }, [navigationQuery.data?.items])
  /** L’en-tête reste visible sur l’accueil; ailleurs, il se replie en lecture. */
  const colleToujours = pathname === ROUTES.catalog
  const pageAccueil = colleToujours && search === ''
  const headerRef = useRef<HTMLElement>(null)
  // L’en-tête s’efface quand on descend, revient dès qu’on remonte.
  const [hidden, setHidden] = useState(false)
  // Sur l’accueil, les liens centraux se replient au défilement.
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    setOpen(false)
  }, [pathname, search])

  /** Le lien mène-t-il là où l’on est déjà ? Comparaison adresse + requête. */
  const actif = (href: string) => {
    const [chemin, requete = ''] = href.split('?')
    if (chemin !== pathname) return false
    // `/` ne vaut comme rayon courant que si la requête correspond : sans
    // cela, chaque entrée du catalogue s’allumerait sur l’accueil nu.
    return requete ? search === `?${requete}` : search === ''
  }

  useEffect(() => {
    if (navigationQuery.error) {
      console.error('Impossible de charger le menu de la boutique.', navigationQuery.error)
    }
  }, [navigationQuery.error])

  /**
   * Publie la hauteur réelle de l’en-tête dans `--header-h`.
   *
   * Les contenus sous l’en-tête collant ont besoin de sa hauteur réelle.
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
   * Rien ne bouge avant 120 px : plus tôt, un simple à-coup en haut de page
   * ferait clignoter la barre. Jamais non plus quand le tiroir est ouvert.
   *
   * Sur l’accueil on replie le menu central ; ailleurs on escamote tout.
   */
  useEffect(() => {
    if (open) {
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
      const descend = delta > 0 && y > 120
      if (colleToujours) setCompact(descend)
      else setHidden(descend)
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
      className={`sticky top-0 z-40 ${pageAccueil ? 'border-b-0' : 'border-b border-[#f1e7eb]'} bg-white text-[#66002C] transition-transform duration-300 ${
        hidden ? '-translate-y-full' : 'translate-y-0'
      }`}
    >
      <div className="relative mx-auto flex h-[76px] max-w-[1800px] items-center gap-6 px-10 max-xl:gap-4 max-xl:px-6 max-md:h-[62px] max-md:px-3">
        <button
          className={`${ICONE} xl:hidden`}
          onClick={() => setOpen(true)}
          aria-label="Ouvrir le menu"
          aria-expanded={open}
          aria-controls="rosera-mobile-navigation"
          type="button"
        >
          <Menu size={22} />
        </button>

        <Link
          to={ROUTES.catalog}
          aria-label="ROSERA, accueil"
          className="shrink-0 max-xl:absolute max-xl:left-1/2 max-xl:-translate-x-1/2"
        >
          <Logo asLink={false} variant="wordmark" tone="rose" size={48} mobileSize={32} priority />
        </Link>

        <CategoryNav items={navigation} actif={actif} compact={compact} />

        <div className="ml-auto flex shrink-0 items-center gap-1 max-md:gap-0">
          <SearchBar />
          <FavoritesLink />
          <AccountMenu />
          <Link
            to={ROUTES.cart}
            className={ICONE}
            aria-label={`Panier, ${count} article${count === 1 ? '' : 's'}`}
          >
            <ShoppingBag size={20} strokeWidth={1.6} />
            <Pastille n={count} />
          </Link>
        </div>
      </div>

      <DrawerMobile open={open} onClose={() => setOpen(false)} items={navigation} actif={actif} />
    </header>
  )
}
