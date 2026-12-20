import { useEffect } from 'react'
import { SHOP } from '../config'
import { SITE, absoluteUrl } from '../lib/seo'

export interface SeoProps {
  /** Titre de la page, sans le nom de la boutique : il est ajouté ici. */
  title: string
  /** Résumé affiché par les moteurs. Vise 120 à 160 caractères. */
  description: string
  /**
   * Chemin canonique de la page, paramètres compris s’ils changent le contenu
   * (`/?cat=parfum`). Il dit aux moteurs quelle adresse fait foi quand
   * plusieurs mènent au même contenu, et évite d’être jugé sur du dupliqué.
   */
  path: string
  /** Visuel des aperçus de partage. Chemin local ou URL complète. */
  image?: string
  type?: 'website' | 'article' | 'product'
  /** À mettre sur les pages sans intérêt pour la recherche : panier, compte, résultats de recherche. */
  noindex?: boolean
  /** Données structurées (schema.org) : fiche produit, fil d’Ariane, organisation… */
  jsonLd?: object | object[]
}

/**
 * Balises de référencement d’une page.
 *
 * React 19 remonte lui-même `<title>`, `<meta>` et `<link>` dans le `<head>`,
 * d’où qu’ils soient rendus : aucune bibliothèque tierce n’est nécessaire, et
 * la balise disparaît avec la page qui l’a posée.
 */
export default function Seo({
  title,
  description,
  path,
  image = SITE.defaultImage,
  type = 'website',
  noindex = false,
  jsonLd,
}: SeoProps) {
  /*
   * On ne répète pas le nom de la boutique quand le titre le porte déjà
   * (« ROSERA — … »). Le tester vaut mieux que tester l’adresse : depuis que
   * le catalogue est l’accueil, `/` reçoit un titre de rayon qui, lui, a
   * besoin de la marque pour être reconnaissable dans les résultats.
   */
  const fullTitle = title.includes(SHOP.name) ? title : `${title} | ${SHOP.name}`
  const canonical = absoluteUrl(path)
  const cover = absoluteUrl(image)
  const blocks = jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : []

  useEffect(() => {
    document.querySelectorAll('[data-seo-fallback]').forEach((element) => element.remove())
  }, [])

  return (
    <>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonical} />
      {noindex ? (
        <meta name="robots" content="noindex, follow" />
      ) : (
        <meta name="robots" content="index, follow, max-image-preview:large" />
      )}

      {/* Open Graph : aperçus sur Facebook, WhatsApp, LinkedIn, Slack… */}
      <meta property="og:type" content={type} />
      <meta property="og:site_name" content={SHOP.name} />
      <meta property="og:locale" content={SITE.locale} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={canonical} />
      <meta property="og:image" content={cover} />
      <meta property="og:image:secure_url" content={cover} />
      <meta property="og:image:type" content={image.toLowerCase().endsWith('.png') ? 'image/png' : image.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'} />
      {/* Les dimensions ne sont déclarées que pour l'image par défaut, la seule
          dont on les connaisse. Annoncées à tort sur une photo produit, elles
          feraient recadrer l'aperçu par les réseaux. */}
      {image === SITE.defaultImage && (
        <>
          <meta property="og:image:width" content={String(SITE.imageWidth)} />
          <meta property="og:image:height" content={String(SITE.imageHeight)} />
        </>
      )}
      <meta property="og:image:alt" content={fullTitle} />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={cover} />
      <meta name="twitter:image:alt" content={fullTitle} />

      {blocks.map((block, position) => (
        <script
          key={position}
          type="application/ld+json"
          // Le JSON est construit par nous, jamais saisi par un visiteur.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(block) }}
        />
      ))}
    </>
  )
}
