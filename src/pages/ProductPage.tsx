import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  Check,
  ChevronRight,
  Heart,
  Link2,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Truck,
} from 'lucide-react'
import {
  CATEGORIES,
  getCatalogProducts,
  getDefaultShadeProduct,
  getProduct,
  getShadeProducts,
} from '../data/products'
import type { Product } from '../data/products'
import { SHOP, formatPrice } from '../config'
import { useCart } from '../context/CartContext'
import ProductGallery from '../components/ProductGallery'
import ProductCard from '../components/ProductCard'
import Accordion from '../components/Accordion'
import ProductStory from '../components/ProductStory'
import ProductReviews from '../components/ProductReviews'
import Seo from '../components/Seo'
import { breadcrumbLd, organizationLd, productLd, shareableUrl, SITE } from '../lib/seo'
import { ROUTES, productPath } from '../routes'
import { pushRecent, readRecents } from '../lib/recentlyViewed'
import { toggleFavorite, useFavorites } from '../lib/favorites'

function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className="flex items-center gap-0.5" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, index) => (
        <Star
          key={index}
          size={size}
          strokeWidth={1.4}
          className={index < Math.round(rating) ? 'fill-[#111113] text-[#111113]' : 'text-[#d9d9de]'}
        />
      ))}
    </span>
  )
}

/** Titre de section, identique d’un bloc à l’autre : le rythme fait la lecture. */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="dancing text-[clamp(22px,2.6vw,30px)] text-[#111113]">{children}</h2>
  )
}

function Rail({ title, products }: { title: string; products: Product[] }) {
  if (products.length === 0) return null
  return (
    <section className="mx-auto  px-6 py-7 max-md:px-4">
      <SectionTitle>{title}</SectionTitle>
      <div className="mt-8 grid grid-cols-2 gap-5 lg:grid-cols-4">
        {products.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </section>
  )
}

function shadeName(product: Product): string {
  if (product.shadeLabel?.trim()) return product.shadeLabel
  const namedShade = product.name.match(/(?:^|\s)teinte\s+(.+)$/i)
  return namedShade?.[1] ?? product.name
}

export default function ProductPage() {
  const { id = '' } = useParams()
  const routeProduct = getProduct(id)
  const shadeGroupId = routeProduct?.parentProductId || routeProduct?.id
  const shadeProducts = routeProduct ? getShadeProducts(routeProduct) : []
  const [selectedShadeId, setSelectedShadeId] = useState(
    routeProduct?.parentProductId
      ? routeProduct.id
      : routeProduct
        ? getDefaultShadeProduct(routeProduct).id
        : '',
  )
  const product =
    shadeProducts.find((shadeProduct) => shadeProduct.id === selectedShadeId) ?? routeProduct
  const [selectedVariantId, setSelectedVariantId] = useState(product?.variants?.[0]?.id ?? '')
  const { add, subtotal } = useCart()

  const [shade, setShade] = useState<string | undefined>(product?.shades?.[0])
  const [qty, setQty] = useState(1)
  const [added, setAdded] = useState(false)
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState(false)
  const [ctaHidden, setCtaHidden] = useState(false)
  const [recents, setRecents] = useState<string[]>([])
  const favorites = useFavorites()
  const favorite = product ? favorites.includes(product.id) : false
  const ctaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!routeProduct) return
    const initialShade = routeProduct.parentProductId
      ? routeProduct.id
      : getDefaultShadeProduct(routeProduct).id
    setSelectedShadeId(initialShade ?? '')
  }, [routeProduct?.id])

  // La barre d’achat mobile n’apparaît qu’une fois le vrai bouton dépassé :
  // sinon elle doublerait une action déjà visible à l’écran.
  useEffect(() => {
    // Un IntersectionObserver ne prévient qu’au franchissement d’un seuil : un
    // saut d’ancre (#avis) passe du dessus au dessous sans jamais croiser la
    // zone visible, et la barre resterait cachée. La position lue à chaque
    // défilement, elle, est toujours juste.
    let ticking = false
    const measure = () => {
      ticking = false
      const node = ctaRef.current
      if (!node) return
      setCtaHidden(node.getBoundingClientRect().bottom < 0)
    }
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [product?.id])

  // L’historique est lu AVANT d’y inscrire la fiche en cours : sinon elle
  // s’afficherait dans sa propre liste de produits déjà vus.
  useEffect(() => {
    if (!product) return
    const groupId = shadeGroupId ?? product.id
    setRecents(readRecents().filter((other) => other !== groupId))
    pushRecent(groupId)
    setShade(product.shades?.[0])
    setSelectedVariantId(product.variants?.[0]?.id ?? '')
    setQty(1)
    setAdded(false)
    setCopied(false)
  }, [product, shadeGroupId])

  const recentProducts = useMemo(
    () =>
      recents
        .map((recentId) => getCatalogProducts().find((item) => item.id === recentId))
        .filter((item): item is Product => Boolean(item))
        .slice(0, 4),
    [recents],
  )

  if (!product) {
    return (
      <div className="py-32 text-center">
        {/* Un produit absent ne doit pas être indexé : la page existe
            techniquement, mais elle n’a aucun contenu à proposer. */}
        <Seo
          title="Produit introuvable"
          description="Ce produit n’existe plus ou son adresse a changé."
          path={productPath(id)}
          noindex
        />
        <p className="font-display text-3xl">Produit introuvable</p>
        <Link to={ROUTES.catalog} className="mt-4 inline-block underline">
          Retour au catalogue
        </Link>
      </div>
    )
  }

  const groupProductId = shadeGroupId ?? product.id
  const path = productPath(groupProductId)
  const groupProductIds = new Set([groupProductId, ...shadeProducts.map((shadeProduct) => shadeProduct.id)])
  const category = CATEGORIES.find((item) => item.id === product.category)
  const categoryLabel = category?.label ?? product.category
  const subcategoryLabel =
    category?.subcategories.find((sub) => sub.id === product.subcategory)?.label ??
    product.subcategory
  const selectedVariant =
    product.variants?.find((variant) => variant.id === selectedVariantId) ?? product.variants?.[0]
  const prixActuel = selectedVariant?.price ?? product.price
  const prixBarreActuel = selectedVariant ? selectedVariant.oldPrice : product.oldPrice
  const contenanceActuelle = selectedVariant?.label ?? product.volume
  const typeLabel =
    category?.subcategories
      .flatMap((sub) => sub.types)
      .find((type) => type.id === product.type)?.label ?? product.type

  const similar = getCatalogProducts().filter(
    (other) => other.category === product.category && !groupProductIds.has(other.id),
  ).slice(0, 4)
  const sameBrand = getCatalogProducts().filter(
    (other) => other.brand === product.brand && !groupProductIds.has(other.id),
  ).slice(0, 4)

  // Complément : les mieux notés de deux AUTRES catégories, une chacune. Au
  // prix le plus bas on obtenait un bonnet de nuit à côté d’un fond de teint ;
  // en limitant à une catégorie par ligne, le trio se tient.
  const bundle = [...getCatalogProducts()]
    .filter((other) => other.category !== product.category && !groupProductIds.has(other.id))
    .sort((a, b) => b.rating - a.rating)
    .reduce<Product[]>((picked, candidate) => {
      if (picked.length === 2) return picked
      if (picked.some((item) => item.category === candidate.category)) return picked
      return [...picked, candidate]
    }, [])
  const bundleTotal = [product, ...bundle.map(getDefaultShadeProduct)]
    .reduce((sum, item) => sum + (item.id === product.id ? prixActuel : item.price), 0)

  const discount = prixBarreActuel
    ? Math.round(((prixBarreActuel - prixActuel) / prixBarreActuel) * 100)
    : 0
  const missingForFreeShipping = Math.max(0, SHOP.freeShippingFrom - subtotal - prixActuel)
  const shippingProgress = Math.min(
    100,
    Math.round(((subtotal + prixActuel) / SHOP.freeShippingFrom) * 100),
  )

  const addToCart = () => {
    // `add` incrémente d’une unité : on l’appelle autant de fois que demandé.
    add(product.id, shade, { qty, variantId: selectedVariant?.id })
    setAdded(true)
    window.setTimeout(() => setAdded(false), 2000)
  }

  const addBundle = () => {
    add(product.id, shade, { variantId: selectedVariant?.id })
    bundle.forEach((item) => {
      const selectedProduct = getDefaultShadeProduct(item)
      add(selectedProduct.id, selectedProduct.shades?.[0])
    })
    setAdded(true)
    window.setTimeout(() => setAdded(false), 2000)
  }

  const share = async () => {
    const url = shareableUrl(path)
    const text = `${product.name} — ${product.brand}`
    // `navigator.share` ouvre le partage natif du téléphone ; sur ordinateur
    // il n’existe presque jamais, d’où la copie du lien en repli.
    if (navigator.share) {
      try {
        await navigator.share({ title: text, text, url })
        return
      } catch {
        /* partage annulé par la visiteuse : rien à signaler */
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setNotice('Copie impossible : votre navigateur la refuse.')
    }
  }

  /** Questions fréquentes : uniquement des faits tirés des réglages boutique. */
  const faq = [
    {
      q: 'Quels sont les délais de livraison ?',
      a: 'Votre commande est expédiée sous 24 à 72 h. La livraison est offerte dès ' +
        `${formatPrice(SHOP.freeShippingFrom)} d’achat.`,
    },
    {
      q: 'Puis-je retourner ce produit ?',
      a: 'Oui, sous 30 jours après réception, à condition que le produit n’ait pas été ouvert.',
    },
    {
      q: 'Quels moyens de paiement acceptez-vous ?',
      a: 'Orange Money, Wave, MTN Mobile Money et les cartes bancaires.',
    },
  ]

  return (
    <div className="bg-white">
      <Seo
        title={product.seoTitle?.trim() || `${product.name} — ${product.brand}`}
        /* La description du produit sert de résumé, coupée à 160 caractères :
           au-delà, les moteurs tronquent eux-mêmes, souvent en plein mot. */
        description={
          product.seoDescription?.trim() ||
          (product.description.length > 160
            ? `${product.description.slice(0, 157).trimEnd()}…`
            : product.description)
        }
        path={path}
        image={product.images?.[0] ?? SITE.defaultImage}
        type="product"
        jsonLd={[
          /* L'identite de la maison est redeclaree ici, et non seulement sur
             l'accueil : `productLd` fait pointer `seller` vers le noeud
             `#organisation`, et une reference `@id` ne se resout que dans la
             page ou elle se trouve. Sans ce bloc, l'offre n'avait pas de
             vendeur — une fiche produit entiere jugee incomplete. */
          organizationLd(),
          productLd({ ...product, price: prixActuel }, path, product.images?.[0] ?? '/imgs/hero/noel-trio-oud.jpg'),
          breadcrumbLd([
            ['Accueil', ROUTES.home],
            [categoryLabel, `${ROUTES.catalog}?cat=${product.category}`],
            [product.name, path],
          ]),
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: faq.map((entry) => ({
              '@type': 'Question',
              name: entry.q,
              acceptedAnswer: { '@type': 'Answer', text: entry.a },
            })),
          },
        ]}
      />

      <div className="mx-auto max-w-screen">
        {/* Fil d’Ariane : il situe la fiche dans le catalogue et donne un
            chemin de retour qui n’est pas le bouton « précédent ». */}
        <nav aria-label="Fil d’Ariane" className="py-5 px-2 lg:px-9 text-[11px] text-[#6b6b73]">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li>
              <Link to={ROUTES.home} className="hover:text-[#111113]">
                Accueil
              </Link>
            </li>
            <ChevronRight aria-hidden="true" size={12} />
            <li>
              <Link to={`${ROUTES.catalog}?cat=${product.category}`} className="hover:text-[#111113]">
                {categoryLabel}
              </Link>
            </li>
            <ChevronRight aria-hidden="true" size={12} />
            <li className="text-[#2a2a2e]" aria-current="page">
              {product.name}
            </li>
          </ol>
        </nav>

        <div className="grid grid-cols-1 gap-14 pb-14 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,.95fr)] lg:gap-20">
          {/* La galerie reste à l’écran pendant la lecture de la colonne de
              droite, plus longue : on garde le produit sous les yeux. */}
          {/*
            `min-w-0` : sans lui, cet enfant de grille garde la largeur
            naturelle de son contenu — la bande de vignettes — et pousse la
            page de 66 px à 390 px de large, malgré son `overflow-x-auto`.
            Une case de grille ne rétrécit pas sous son contenu tant qu’on ne
            le lui dit pas.
          */}
          <div className="min-w-0 lg:sticky lg:top-[calc(var(--header-h,0px)+1.5rem)] lg:self-start">
            <ProductGallery key={product.id} product={product} />
          </div>

          <div className="max-w-[700px] px-3 lg:pe-6">
            <p className="text-[29px] zeyada capitalize text-[#6b6b73]">{product.brand}</p>
            <h1 className="mt-3 text-[clamp(28px,3.4vw,40px)] leading-[1.15] text-[#111113]">
              {product.name}
            </h1>
            {contenanceActuelle && <p className="mt-2 text-sm text-[#6b6b73]">{contenanceActuelle}</p>}

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <a href="#avis" className="inline-flex items-center gap-2 text-xs text-[#2a2a2e]">
                <Stars rating={product.rating} />
                <span>
                  {product.rating.toFixed(1)} · {product.reviews} avis
                </span>
              </a>
              <button
                type="button"
                onClick={share}
                className="inline-flex items-center gap-1.5 text-xs text-[#6b6b73] transition-colors hover:text-[#111113]"
              >
                {copied ? <Check size={13} /> : <Link2 size={13} />}
                {copied ? 'Lien copié' : 'Partager'}
              </button>
            </div>

            <div className="mt-6 flex items-baseline gap-3">
              <span className={`text-[26px] ${prixBarreActuel ? 'text-rose-fonce' : 'text-[#111113]'}`}>
                {formatPrice(prixActuel)}
              </span>
              {prixBarreActuel && (
                <>
                  <span className="text-sm text-[#6b6b73] line-through">
                    {formatPrice(prixBarreActuel)}
                  </span>
                  <span className="bg-rose-poudre px-2 py-0.5 text-[11px] text-rose-fonce">
                    -{discount} %
                  </span>
                </>
              )}
            </div>

            {product.variants && product.variants.length > 1 && (
              <fieldset className="mt-6">
                <legend className="text-[11px] uppercase tracking-[.14em] text-[#111113]">
                  Contenance
                  {selectedVariant && (
                    <span className="ml-1 normal-case tracking-normal text-[#6b6b73]">
                      {selectedVariant.label}
                    </span>
                  )}
                </legend>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {product.variants.map((variant) => {
                    const selected = variant.id === selectedVariant?.id
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => setSelectedVariantId(variant.id)}
                        aria-pressed={selected}
                        className={`flex min-h-16 flex-col justify-center border px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-[#111113] bg-[#f7f5f3]'
                            : 'border-[#d9d9de] hover:border-[#111113]'
                        }`}
                      >
                        <span className="text-sm text-[#111113]">{variant.label}</span>
                        <span className="mt-1 text-xs tabular-nums text-[#2a2a2e]">
                          {formatPrice(variant.price)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            )}

            <p className="mt-6 text-[15px] leading-relaxed text-[#2a2a2e]">{product.description}</p>

            {product.highlights && product.highlights.length > 0 && (
              <ul className="mt-6 flex flex-wrap gap-2">
                {product.highlights.map((highlight) => (
                  <li
                    key={highlight}
                    className="border border-[#f5f5f6] px-3 py-1.5 text-[11px] uppercase tracking-[.1em] text-[#2a2a2e]"
                  >
                    {highlight}
                  </li>
                ))}
              </ul>
            )}

            {shadeProducts.length > 0 ? (
              <fieldset className="mt-9">
                <legend className="text-[11px] uppercase tracking-[.14em] text-[#111113]">
                  Teinte{' '}
                  <span className="ml-1 normal-case tracking-normal text-[#6b6b73]">
                    {shadeName(product)}
                  </span>
                </legend>
                <div className="mt-4 flex flex-wrap gap-3">
                  {shadeProducts.map((shadeProduct) => {
                    const label = shadeName(shadeProduct)
                    return (
                      <button
                        key={shadeProduct.id}
                        type="button"
                        onClick={() => setSelectedShadeId(shadeProduct.id)}
                        title={`${label} — ${shadeProduct.name}`}
                        aria-label={`${label} — ${shadeProduct.name}`}
                        aria-pressed={shadeProduct.id === product.id}
                        className={`${
                          shadeProduct.shadeColor
                            ? 'h-9 w-9 rounded-full'
                            : 'min-h-9 rounded-full border border-black/10 bg-white px-3 text-xs text-[#2a2a2e]'
                        } ring-offset-2 transition-shadow ${
                          shadeProduct.id === product.id ? 'ring-2 ring-[#111113]' : 'ring-1 ring-black/10'
                        }`}
                        style={shadeProduct.shadeColor ? { background: shadeProduct.shadeColor } : undefined}
                      >
                        {!shadeProduct.shadeColor && label}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            ) : product.shades && product.shades.length > 0 ? (
              <fieldset className="mt-9">
                <legend className="text-[11px] uppercase tracking-[.14em] text-[#111113]">
                  Teinte{' '}
                  <span className="ml-1 normal-case tracking-normal text-[#6b6b73]">
                    {product.shades.indexOf(shade ?? '') + 1} sur {product.shades.length}
                  </span>
                </legend>
                <div className="mt-4 flex flex-wrap gap-3">
                  {product.shades.map((value, position) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setShade(value)}
                      aria-label={`Teinte ${position + 1}`}
                      aria-pressed={shade === value}
                      className={`h-9 w-9 rounded-full ring-offset-2 transition-shadow ${
                        shade === value ? 'ring-2 ring-[#111113]' : 'ring-1 ring-black/10'
                      }`}
                      style={{ background: value }}
                    />
                  ))}
                </div>
              </fieldset>
            ) : null}

            <div ref={ctaRef} className="mt-9 flex gap-3">
              {/* Quantité au clavier aussi : les flèches ne sont qu’un raccourci. */}
              <div className="flex h-12 items-center border border-[#d9d9de]">
                <button
                  type="button"
                  onClick={() => setQty((value) => Math.max(1, value - 1))}
                  disabled={qty <= 1}
                  aria-label="Retirer une unité"
                  className="grid h-full w-10 place-items-center text-[#2a2a2e] disabled:opacity-30"
                >
                  <Minus size={14} />
                </button>
                <span className="w-8 text-center text-sm tabular-nums" aria-live="polite">
                  {qty}
                </span>
                <button
                  type="button"
                  onClick={() => setQty((value) => Math.min(10, value + 1))}
                  disabled={qty >= 10}
                  aria-label="Ajouter une unité"
                  className="grid h-full w-10 place-items-center text-[#2a2a2e] disabled:opacity-30"
                >
                  <Plus size={14} />
                </button>
              </div>

              <button
                type="button"
                onClick={addToCart}
                className="h-12 flex-1 bg-[#111113] px-6 text-[12px] uppercase tracking-[.14em] text-white transition-colors hover:bg-[#2a2a2e]"
              >
                {added ? 'Ajouté au panier ✓' : 'Ajouter au panier'}
              </button>

              {/* Favori : gardé dans le navigateur, et retrouvé dans l’espace compte. */}
              <button
                type="button"
                onClick={() => {
                  const added = toggleFavorite(product.id)
                  setNotice(added ? 'Ajouté à vos favoris, sur cet appareil.' : 'Retiré de vos favoris.')
                }}
                aria-pressed={favorite}
                aria-label={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                className={`grid h-12 w-12 shrink-0 place-items-center border transition-colors ${
                  favorite
                    ? 'border-[#111113] text-[#111113]'
                    : 'border-[#d9d9de] text-[#2a2a2e] hover:border-[#111113] hover:text-[#111113]'
                }`}
              >
                <Heart size={17} strokeWidth={1.5} fill={favorite ? 'currentColor' : 'none'} />
              </button>
            </div>

            {added && (
              <p className="mt-3 text-xs text-[#2a2a2e]" role="status">
                <Link to={ROUTES.cart} className="underline underline-offset-4">
                  Voir mon panier
                </Link>
              </p>
            )}
            {notice && (
              <p className="mt-3 text-xs text-[#c8456a]" role="status">
                {notice}
              </p>
            )}

            {/* Barre de livraison offerte : le panier en cours est compté avec
                ce produit, sinon le message annoncerait un seuil déjà franchi. */}
            <div className="mt-7  p-4">
              <p className="text-xs text-[#2a2a2e]">
                {missingForFreeShipping > 0 ? (
                  <>
                    Plus que{' '}
                    <strong className="font-medium text-[#111113]">
                      {formatPrice(missingForFreeShipping)}
                    </strong>{' '}
                    pour la livraison offerte.
                  </>
                ) : (
                  <>Livraison offerte sur cette commande.</>
                )}
              </p>
              <div
                // `w-full`, pas `w-100` : cette dernière vaut 25 rem (400 px),
                // une largeur fixe qui débordait de la colonne sur mobile.
                className="mt-2.5 h-1 w-full"
                role="progressbar"
                aria-valuenow={shippingProgress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progression vers la livraison offerte"
              >
                <div
                  className="h-full bg-[#111113] transition-[width] duration-500"
                  style={{ width: `${shippingProgress}%` }}
                />
              </div>
            </div>

            <ul className="mt-7 space-y-3 text-[13px] text-[#2a2a2e]">
              <li className="flex items-center gap-3">
                <Truck aria-hidden="true" size={16} strokeWidth={1.4} />
                Livraison en 24 - 72 h
              </li>
              <li className="flex items-center gap-3">
                <RefreshCw aria-hidden="true" size={16} strokeWidth={1.4} />
                Retours sous 30 jours
              </li>
              <li className="flex items-center gap-3">
                <ShieldCheck aria-hidden="true" size={16} strokeWidth={1.4} />
                Paiement sécurisé - Mobile money, Wave ou carte bancaire
              </li>
            </ul>

            <div className="mt-10">
              <Accordion title="Conseils d’utilisation" defaultOpen>
                {/* Renseigne `usage` dans products.ts : rien n’est inventé ici. */}
                <p>{product.usage ?? 'Mode d’emploi à venir pour ce produit.'}</p>
              </Accordion>
              <Accordion title="Composition" defaultOpen>
                <p>{product.ingredients ?? 'Liste INCI complète à venir pour ce produit.'}</p>
              </Accordion>
              <Accordion title="Détails du produit" defaultOpen>
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                  <dt className="text-[#6b6b73]">Référence</dt>
                  <dd>{product.id}</dd>
                  <dt className="text-[#6b6b73]">Marque</dt>
                  <dd>{product.brand}</dd>
                  <dt className="text-[#6b6b73]">Catégorie</dt>
                  <dd>{categoryLabel}</dd>
                  <dt className="text-[#6b6b73]">Rayon</dt>
                  <dd>{subcategoryLabel}</dd>
                  <dt className="text-[#6b6b73]">Type</dt>
                  <dd>{typeLabel}</dd>
                  {contenanceActuelle && (
                    <>
                      <dt className="text-[#6b6b73]">Contenance</dt>
                      <dd>{contenanceActuelle}</dd>
                    </>
                  )}
                  {product.shades && (
                    <>
                      <dt className="text-[#6b6b73]">Teintes</dt>
                      <dd>{product.shades.length} disponibles</dd>
                    </>
                  )}
                </dl>
              </Accordion>
              <Accordion title="Livraison et retours" defaultOpen>
                <p>
                  Expédition en 24 à 72 h depuis notre entrepôt. Livraison offerte dès{' '}
                  {formatPrice(SHOP.freeShippingFrom)} d’achat. Retour accepté sous 30 jours, produit
                  non ouvert.
                </p>
              </Accordion>
            </div>
          </div>
        </div>
      </div>

      {/* ── Récit illustré ── */}
      {product.story && product.story.length > 0 && <ProductStory blocks={product.story} />}

      {/* ── Le lot ── */}
      {bundle.length === 2 && (
        <section className=" py-14">
          <div className="mx-auto max-w-[1280px] px-6 max-md:px-4">
            <SectionTitle>Complétez votre rituel</SectionTitle>
            <div className="mt-8 flex flex-wrap items-center gap-6">
              {[product, ...bundle].map((item, position) => (
                <div key={item.id} className="flex items-center gap-6">
                  {position > 0 && (
                    <Plus aria-hidden="true" size={18} className="text-[#d9d9de]" />
                  )}
                  <Link to={productPath(item.id)} className="group w-[150px]">
                    <div className="aspect-[4/5] overflow-hidden bg-[#f7f5f3]">
                      {item.images?.[0] ? (
                        <img
                          src={item.images[0]}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="grid h-full place-items-center text-[10px] uppercase tracking-[.14em] text-[#d9d9de]">
                          {item.brand}
                        </span>
                      )}
                    </div>
                    <p className="mt-3 line-clamp-2 text-xs text-[#2a2a2e] group-hover:underline">
                      {item.name}
                    </p>
                    <p className="mt-1 text-xs text-[#6b6b73]">
                      {formatPrice(item.id === product.id ? prixActuel : item.price)}
                    </p>
                  </Link>
                </div>
              ))}

              <div className="ml-auto max-md:ml-0 max-md:w-full">
                <p className="text-xs text-[#6b6b73]">Les trois ensemble</p>
                <p className="mt-1 text-[22px] text-[#111113]">{formatPrice(bundleTotal)}</p>
                <button
                  type="button"
                  onClick={addBundle}
                  className="mt-3 h-12 w-full border border-[#111113] text-[11px] px-7 text-start uppercase tracking-[.14em] text-[#111113] transition-colors hover:bg-[#111113] hover:text-white"
                >
                  Ajouter les trois
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <ProductReviews product={product} />

      {/* ── Questions fréquentes ── */}
      <section className="mx-auto max-w-[1280px] px-6 py-14 max-md:px-4">
        <SectionTitle>Questions fréquentes</SectionTitle>
        <div className="mt-6 max-w-[760px]">
          {faq.map((entry) => (
            <Accordion key={entry.q} title={entry.q}>
              <p>{entry.a}</p>
            </Accordion>
          ))}
        </div>
      </section>

      <Rail title={`Du même créateur — ${product.brand}`} products={sameBrand} />
      <Rail title="Vous aimerez aussi" products={similar} />
      <Rail title="Vus récemment" products={recentProducts} />

      {/* Barre d’achat mobile, une fois le bouton principal dépassé. */}
      <div
        className={`fixed inset-x-0 bottom-0 z-50 flex items-center gap-3 border-t border-[#f5f5f6] bg-white/95 px-4 py-3 backdrop-blur transition-transform duration-300 lg:hidden ${
          ctaHidden ? 'translate-y-0' : 'translate-y-full'
        }`}
        /* Hors écran, la barre ne doit être ni cliquable ni lue à voix haute. */
        aria-hidden={!ctaHidden}
        inert={!ctaHidden}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] text-[#6b6b73]">{product.name}</p>
          <p className="text-sm text-[#111113]">{formatPrice(prixActuel)}</p>
        </div>
        <button
          type="button"
          onClick={addToCart}
          className="h-11 shrink-0 bg-[#111113] px-6 text-[11px] uppercase tracking-[.14em] text-white"
        >
          {added ? 'Ajouté ✓' : 'Ajouter'}
        </button>
      </div>
    </div>
  )
}
