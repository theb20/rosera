import { useEffect, useRef, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../config'
import type { BackgroundMedia } from '../data/home'
import { CATEGORIES, getDefaultShadeProduct, getShadeProducts, type Product } from '../data/products'
import { useCart } from '../context/CartContext'
import ProductVisual from './ProductVisual'
import ResponsiveImage from './ResponsiveImage'

/**
 * La page d’accueil sur téléphone.
 *
 * Elle ne reprend pas la composition du bureau rétrécie. C’était l’état
 * précédent, et il se voyait : un hero de 440 px de haut avant le moindre
 * produit, des rails à faire défiler horizontalement sans savoir qu’ils
 * défilent, et 40 px de marge de chaque côté — sur un écran de 360 px, il
 * restait 280 px pour la boutique.
 *
 * Le parti pris ici est celui d’une application de vente : voir des produits
 * tout de suite, et pouvoir en ajouter un sans quitter l’accueil.
 *
 *   — le hero tient en un demi-écran, assez pour l’image, pas assez pour
 *     repousser le catalogue sous la ligne de flottaison ;
 *   — les catégories sont des puces, immédiatement sous le hero : c’est le
 *     geste le plus fréquent, il n’a pas à se chercher ;
 *   — les produits vont en grille de deux, et non en rail. Un rail cache ce
 *     qu’il contient : on ne fait défiler que ce qu’on devine ;
 *   — chaque carte porte un bouton d’ajout. Deux gestes de l’accueil au
 *     panier, contre quatre en passant par la fiche.
 *
 * Les images sont bord à bord, sans marge latérale : sur un petit écran, un
 * encadrement coûte plus de place qu’il n’apporte de tenue.
 *
 * Le bureau n’est pas touché : `Home` affiche cette composition sous `md` et
 * l’ancienne au-dessus.
 */

/** Temps d’affichage d’une bannière avant de passer à la suivante. */
const DEFILE_MS = 5000

/** Confirmation visuelle après un ajout, avant de revenir au « + ». */
const CONFIRME_MS = 1600

/** Distance minimale, en px, pour qu’un geste compte comme un balayage. */
const SEUIL_BALAYAGE = 40

/**
 * Bannière d’accueil, en un demi-écran.
 *
 * Le fondu enchaîné plutôt que le glissement : sur un bloc court, un
 * glissement latéral se lit mal, et la page qui se tourne du bureau demande
 * une perspective que cette hauteur ne donne pas.
 */
function HeroCompact({ media }: { media: BackgroundMedia[] }) {
  const [actif, setActif] = useState(0)
  const departX = useRef<number | null>(null)
  const nombre = media.length

  useEffect(() => {
    if (nombre < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const minuteur = window.setInterval(() => setActif((i) => (i + 1) % nombre), DEFILE_MS)
    return () => window.clearInterval(minuteur)
  }, [nombre])

  // Une bannière retirée côté administration ne doit pas laisser l’écran vide.
  useEffect(() => {
    if (actif >= nombre) setActif(0)
  }, [actif, nombre])

  if (nombre === 0) return null
  const courant = media[Math.min(actif, nombre - 1)]

  const finBalayage = (x: number) => {
    const depart = departX.current
    departX.current = null
    if (depart === null || nombre < 2) return
    const ecart = x - depart
    if (Math.abs(ecart) < SEUIL_BALAYAGE) return
    setActif((i) => (i + (ecart < 0 ? 1 : -1) + nombre) % nombre)
  }

  return (
    <section className="relative h-[52svh] min-h-[300px] w-full overflow-hidden bg-[#111113]" aria-label="Campagnes à la une">
      <div
        className="absolute inset-0"
        style={{ touchAction: 'pan-y' }}
        onPointerDown={(e) => { departX.current = e.clientX }}
        onPointerUp={(e) => finBalayage(e.clientX)}
        onPointerCancel={() => { departX.current = null }}
      >
        {media.map((item, index) => (
          <div
            key={item.id}
            className="absolute inset-0 transition-opacity duration-700"
            style={{ opacity: index === Math.min(actif, nombre - 1) ? 1 : 0 }}
            aria-hidden={index !== Math.min(actif, nombre - 1)}
            inert={index !== Math.min(actif, nombre - 1)}
          >
            {item.type === 'video' ? (
              <video
                className="h-full w-full object-cover"
                src={item.src}
                autoPlay={index === Math.min(actif, nombre - 1)}
                muted
                loop
                playsInline
                preload={index === Math.min(actif, nombre - 1) ? 'auto' : 'none'}
                aria-label={item.alt}
              />
            ) : (
              <ResponsiveImage
                className="h-full w-full object-cover"
                src={item.src}
                alt={item.alt ?? ''}
                loading={index === 0 ? 'eager' : 'lazy'}
                fetchPriority={index === 0 ? 'high' : 'auto'}
                sizes="100vw"
              />
            )}
          </div>
        ))}
        {/* Voile du bas seulement : le texte s’y pose, le haut de l’image reste net. */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-5 pb-6">
        <h1 className="pointer-events-auto font-display text-[30px] font-normal leading-[1.08] text-white [text-shadow:0_1px_14px_rgba(0,0,0,.5)]">
          {courant.title}
        </h1>
        <Link
          to="/"
          className="pointer-events-auto mt-4 inline-flex h-11 items-center justify-center bg-white px-7 text-[11px] uppercase tracking-[0.14em] text-[#111113]"
        >
          Découvrir
        </Link>
      </div>

      {nombre > 1 && (
        <div className="absolute bottom-[6px] left-0 right-0 z-10 flex justify-center gap-1.5" aria-hidden="true">
          {media.map((item, index) => (
            <span
              key={item.id}
              className={`h-[3px] rounded-full transition-all duration-300 ${
                index === Math.min(actif, nombre - 1) ? 'w-5 bg-white' : 'w-2 bg-white/45'
              }`}
            />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * Les grandes catégories, en puces défilantes.
 *
 * Elles mènent au catalogue déjà filtré (`?cat=…`), pas à une ancre dans la
 * page : depuis l’accueil, ce que cherche la visiteuse est presque toujours
 * un rayon, pas une section éditoriale.
 */
function BarreCategories() {
  return (
    <nav
      className="flex gap-2 overflow-x-auto px-4 py-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      aria-label="Rayons"
    >
      <Link
        to="/"
        className="shrink-0 whitespace-nowrap bg-[#111113] px-4 py-2.5 text-[11px] uppercase tracking-[0.12em] text-white"
      >
        Tout
      </Link>
      {CATEGORIES.map((categorie) => (
        <Link
          key={categorie.id}
          to={`/?cat=${categorie.id}`}
          className="shrink-0 whitespace-nowrap bg-[#f5f5f6] px-4 py-2.5 text-[11px] uppercase tracking-[0.12em] text-[#2a2a2e]"
        >
          {categorie.label}
        </Link>
      ))}
    </nav>
  )
}

/**
 * Carte produit compacte : visuel carré, deux lignes de texte, un bouton.
 *
 * `ProductCard` n’a pas été réutilisée : elle est taillée pour un rail
 * (`basis-[68%]`, `min-w-[205px]`), porte un survol qui n’existe pas au
 * doigt, et son bouton d’ajout pleine largeur tient mal à deux par ligne.
 */
function CarteCompacte({ product }: { product: Product }) {
  const { add } = useCart()
  const [ajoute, setAjoute] = useState(false)
  const minuteur = useRef<number | null>(null)
  const href = `/produit/${product.id}`

  const teintes = getShadeProducts(product)
  const defaut = getDefaultShadeProduct(product)
  const prix = teintes.length ? Math.min(...teintes.map((t) => t.price)) : product.price

  useEffect(() => () => { if (minuteur.current) window.clearTimeout(minuteur.current) }, [])

  const ajouter = () => {
    add(defaut.id, defaut.shades?.[0])
    setAjoute(true)
    if (minuteur.current) window.clearTimeout(minuteur.current)
    minuteur.current = window.setTimeout(() => setAjoute(false), CONFIRME_MS)
  }

  return (
    <article>
      <div className="relative">
        <Link to={href} className="block bg-[#f5f5f6]" aria-label={`Voir ${product.name}`}>
          <ProductVisual product={product} className="aspect-square" />
        </Link>

        {/*
          Le bouton chevauche le bas du visuel, à cheval sur sa bordure : il
          reste à portée du pouce sans voler une ligne au texte. 40 px de
          côté, le minimum tenable pour une cible tactile.
        */}
        <button
          type="button"
          onClick={ajouter}
          aria-label={ajoute ? `${product.name} ajouté au panier` : `Ajouter ${product.name} au panier`}
          className={`absolute -bottom-5 right-1.5 grid h-10 w-10 place-items-center rounded-full border transition-colors ${
            ajoute ? 'border-[#111113] bg-[#111113] text-white' : 'border-[#f5f5f6] bg-white text-[#111113]'
          }`}
        >
          {ajoute ? <Check size={17} strokeWidth={2} /> : <Plus size={18} strokeWidth={1.8} />}
        </button>
      </div>

      <div className="px-0.5 pt-7">
        <p className="truncate text-[10px] uppercase tracking-[0.1em] text-[#6b6b73]">{product.brand}</p>
        {/* Deux lignes réservées : sans cela, un nom court et un nom long
            placent leurs prix à deux hauteurs différentes sur la même rangée. */}
        <Link to={href} className="mt-1 line-clamp-2 block min-h-[34px] text-[13px] leading-snug text-[#2a2a2e]">
          {product.name}
        </Link>
        <p className="mt-1.5 text-[13px] font-medium text-[#111113]">
          {teintes.length > 0 && <span className="mr-1 text-[11px] font-normal text-[#6b6b73]">dès</span>}
          <span className={!teintes.length && product.oldPrice ? 'text-rose-fonce' : ''}>{formatPrice(prix)}</span>
          {!teintes.length && product.oldPrice && (
            <span className="ml-1.5 text-[11px] font-normal text-[#6b6b73] line-through">
              {formatPrice(product.oldPrice)}
            </span>
          )}
        </p>
      </div>
    </article>
  )
}

/** Une grille de deux produits par ligne, précédée de son titre. */
function Grille({
  title,
  products,
  link = '/',
  linkLabel = 'Tout voir',
}: {
  title: string
  products: Product[]
  link?: string
  linkLabel?: string
}) {
  if (products.length === 0) return null

  return (
    <section className="mt-9">
      <div className="mb-4 flex items-baseline justify-between px-4">
        <h2 className="font-display text-[19px] font-normal text-[#111113]">{title}</h2>
        <Link to={link} className="shrink-0 border-b border-[#d9d9de] pb-0.5 text-[11px] text-[#6b6b73]">
          {linkLabel}
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-x-2.5 gap-y-8 px-4">
        {products.map((product) => <CarteCompacte key={product.id} product={product} />)}
      </div>
    </section>
  )
}

/**
 * Une respiration entre deux grilles : image bord à bord et une promesse.
 *
 * Elle remplace les quatre cartes de `HolidayEdit`, qui tombaient à deux
 * colonnes de 140 px — trop étroites pour leur texte.
 */
function Bandeau({ image, surtitre, titre, lien }: { image: string; surtitre: string; titre: string; lien: string }) {
  return (
    <section className="mt-10">
      <Link to={lien} className="relative block h-[260px] overflow-hidden bg-[#f7f5f3]">
        <img src={image} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-5 text-white">
          <p className="text-[10px] uppercase tracking-[0.18em] text-white/80">{surtitre}</p>
          <p className="mt-1.5 font-display text-[22px] leading-tight">{titre}</p>
          <span className="mt-3 inline-block border-b border-white pb-0.5 text-[11px] uppercase tracking-[0.12em]">
            Voir la sélection
          </span>
        </div>
      </Link>
    </section>
  )
}

export default function HomeMobile({
  media,
  catalogue,
  nouveautes,
  editions,
}: {
  media: BackgroundMedia[]
  catalogue: Product[]
  nouveautes: Product[]
  editions: Product[]
}) {
  /*
   * Trois grilles, trois sélections distinctes.
   *
   * Tirées indépendamment, elles se recouvraient : le même flacon ouvrait
   * les nouveautés, revenait en édition limitée et refermait la sélection.
   * Une page d’accueil qui se répète donne une boutique plus pauvre qu’elle
   * n’est. Chaque grille écarte donc ce que les précédentes ont déjà montré,
   * et se complète au catalogue si elle n’a pas de quoi se remplir.
   */
  const deja = new Set<string>()
  const prendre = (source: Product[], combien: number): Product[] => {
    const choisis: Product[] = []
    for (const liste of [source, catalogue]) {
      for (const produit of liste) {
        if (choisis.length === combien) break
        if (deja.has(produit.id)) continue
        deja.add(produit.id)
        choisis.push(produit)
      }
    }
    return choisis
  }

  const grilleNouveautes = prendre(nouveautes, 6)
  const grilleEditions = prendre(editions, 6)
  const grilleSelection = prendre(catalogue, 8)

  return (
    <div className="pb-14">
      <HeroCompact media={media} />
      <BarreCategories />

      <Grille title="Nouveautés" products={grilleNouveautes} />

      <Bandeau
        image="/imgs/flyers/card2.png"
        surtitre="Prêt à offrir"
        titre="Coffrets et parfums signature"
        lien="/?cat=parfum"
      />

      <Grille title="Édition limitée" products={grilleEditions} linkLabel="Explorer" />

      <Bandeau
        image="/imgs/flyers/card1.png"
        surtitre="Petits prix"
        titre="Moins de 10 000 FCFA"
        lien="/"
      />

      <Grille title="La sélection ROSERA" products={grilleSelection} linkLabel="Tout le catalogue" />
    </div>
  )
}
