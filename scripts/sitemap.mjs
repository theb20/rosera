/**
 * Écrit `dist/sitemap.xml` après le build, et y remet l’URL du site dans
 * `dist/robots.txt`.
 *
 * Le plan de site est produit depuis `src/data/products.ts`, jamais tenu à la
 * main : une liste recopiée se périme au premier produit ajouté, et un plan
 * périmé envoie les moteurs sur des pages mortes.
 *
 * L’URL vient de VITE_SITE_URL, la même variable que le reste du référencement.
 */
import { build } from 'esbuild'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { loadEnv } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = loadEnv('production', root, 'VITE_')
const site = (process.env.VITE_SITE_URL ?? env.VITE_SITE_URL ?? 'https://rosera-by-skignas.web.app').replace(/\/+$/, '')

// Les données sont en TypeScript : on les compile en mémoire pour les lire.
const bundle = await build({
  entryPoints: [resolve(root, 'src/data/products.ts')],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'neutral',
})
const code = bundle.outputFiles[0].text
const { LEGACY_DEMO_PRODUCTS, CATEGORIES } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
)

const apiUrl = (process.env.VITE_API_URL ?? env.VITE_API_URL ?? 'https://renewed-imagination-production.up.railway.app').replace(/\/+$/, '')
let products = []
try {
  const response = await fetch(`${apiUrl}/v1/catalog/products`)
  if (!response.ok) throw new Error(`API catalogue: HTTP ${response.status}`)
  const body = await response.json()
  if (!Array.isArray(body.items)) throw new Error('Réponse catalogue invalide')
  products = body.items
} catch (error) {
  console.warn(`Catalogue API indisponible pendant le build, données locales utilisées: ${error.message}`)
  products = LEGACY_DEMO_PRODUCTS
}

const today = new Date().toISOString().slice(0, 10)

/** priority et changefreq sont des indications, pas des ordres : les moteurs en font ce qu’ils veulent. */
const pages = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  { path: '/contact', priority: '0.5', changefreq: 'monthly' },
  { path: '/collections', priority: '0.8', changefreq: 'monthly' },
  ...CATEGORIES.map((c) => ({
    path: `/?cat=${c.id}`,
    priority: '0.8',
    changefreq: 'weekly',
  })),
  ...products.map((p) => ({
    path: `/produit/${encodeURIComponent(p.id)}`,
    priority: '0.7',
    changefreq: 'weekly',
  })),
]

// & < > doivent être échappés : un plan de site est du XML, pas du texte.
const escape = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(
    (page) => `  <url>
    <loc>${escape(site + page.path)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
  </url>`,
  )
  .join('\n')}
</urlset>
`

await writeFile(resolve(root, 'dist/sitemap.xml'), xml, 'utf8')

const indexPath = resolve(root, 'dist/index.html')
const index = await readFile(indexPath, 'utf8')
await writeFile(indexPath, index.replace(/https:\/\/rosera\.ci/g, site), 'utf8')

const robotsPath = resolve(root, 'dist/robots.txt')
const robots = await readFile(robotsPath, 'utf8')
await writeFile(robotsPath, robots.replace(/https:\/\/rosera\.ci/g, site), 'utf8')

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const safeProductId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '-')

async function prepareSocialImage(product, rawImage) {
  const fallback = '/imgs/og-image.jpg'
  const version = today.replace(/-/g, '')
  const outputDir = resolve(root, 'dist', 'og')

  try {
    await mkdir(outputDir, { recursive: true })
    let bytes
    let contentType = ''

    if (/^https?:\/\//.test(rawImage)) {
      const response = await fetch(rawImage, { signal: AbortSignal.timeout(12_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      contentType = response.headers.get('content-type') || ''
      bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length > 10 * 1024 * 1024) throw new Error('image trop volumineuse')
    } else {
      bytes = await readFile(resolve(root, 'dist', rawImage.replace(/^\/+/, '')))
      contentType = rawImage.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
    }

    if (bytes.length < 100) throw new Error('image vide')
    const ext =
      contentType.includes('png') || (bytes[0] === 0x89 && bytes[1] === 0x50)
        ? 'png'
        : contentType.includes('webp') || (bytes[8] === 0x57 && bytes[9] === 0x45)
          ? 'webp'
          : 'jpg'
    await writeFile(resolve(outputDir, `${safeProductId(product.id)}.${ext}`), bytes)
    return `/og/${encodeURIComponent(safeProductId(product.id))}.${ext}?v=${version}`
  } catch (error) {
    console.warn(`Aperçu local indisponible pour ${product.id}: ${error.message}`)
    return fallback
  }
}

let generatedProducts = 0
for (const product of products) {
  if (!product?.id) continue

  const path = `/produit/${encodeURIComponent(product.id)}`
  const url = site + path
  const title = `${product.seoTitle?.trim() || `${product.name} — ${product.brand}`} | ROSERA`
  const description =
    product.seoDescription?.trim() ||
    (product.description?.length > 160
      ? `${product.description.slice(0, 157).trimEnd()}…`
      : product.description || `${product.name} disponible sur ROSERA.`)
  const rawImage = product.images?.[0] || '/imgs/og-image.jpg'
  const socialImagePath = await prepareSocialImage(product, rawImage)
  const image = socialImagePath.startsWith('http')
    ? socialImagePath
    : site + socialImagePath
  const imageType =
    socialImagePath.endsWith('.png') ? 'image/png'
      : socialImagePath.endsWith('.webp') ? 'image/webp'
        : 'image/jpeg'
  const productLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    sku: product.id,
    image: [image],
    brand: { '@type': 'Brand', name: product.brand },
    category: product.category,
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'XOF',
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
    },
  }

  const metadata = `
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${escapeHtml(url)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <meta property="og:type" content="product" />
    <meta property="og:site_name" content="ROSERA" />
    <meta property="og:locale" content="fr_FR" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(url)}" />
    <meta property="og:image" content="${escapeHtml(image)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(image)}" />
    <meta property="og:image:type" content="${imageType}" />
    <meta property="og:image:alt" content="${escapeHtml(title)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(image)}" />
    <meta name="twitter:image:alt" content="${escapeHtml(title)}" />
    <title>${escapeHtml(title)}</title>
    <script type="application/ld+json">${JSON.stringify(productLd).replace(/</g, '\\u003c')}</script>`

  const baseIndex = index.replace(/<[^>]+\bdata-seo-fallback\b[^>]*>\s*/g, '')
  const productIndex = baseIndex
    .replace(/https:\/\/rosera\.ci/g, site)
    .replace('</head>', `${metadata}\n  </head>`)

  const directory = resolve(root, 'dist', 'produit', product.id)
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'index.html'), productIndex, 'utf8')
  generatedProducts++
}

console.log(`sitemap.xml : ${pages.length} URL · ${generatedProducts} aperçus produit · ${site}`)
