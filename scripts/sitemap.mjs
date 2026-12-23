/**
 * Écrit `dist/sitemap.xml` après le build, et le HTML servi aux moteurs avant
 * que React ne prenne la main.
 *
 * Ce second point est l'essentiel. La boutique est une application d'une seule
 * page : le fichier livré est le même pour `/aide` et pour `/produit/oud-satin`,
 * et les balises de `Seo` n'y apparaissent qu'une fois le JavaScript exécuté.
 * Googlebot sait attendre ; les robots des réseaux sociaux, de Bing et des
 * assistants, non — ils lisent le HTML reçu et s'arrêtent là. Sans pré-rendu,
 * chaque adresse partagée sort sous le titre de l'accueil.
 *
 * On écrit donc un `index.html` par adresse connue, avec ses propres balises :
 * `dist/aide/index.html`, `dist/produit/<id>/index.html`. L'application, elle,
 * ne change pas — elle reprend la main au chargement et affiche la même page.
 *
 * Les titres et résumés viennent de `src/data/staticPages.ts`, les données
 * structurées de `src/lib/seo.ts` : les mêmes que ceux des composants React,
 * jamais recopiés ici. Une liste tenue à la main se périme au premier produit
 * ajouté, et un plan périmé envoie les moteurs sur des pages mortes.
 *
 * L'URL vient de VITE_SITE_URL, la même variable que le reste du référencement.
 */
import { build } from 'esbuild'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { loadEnv } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = loadEnv('production', root, 'VITE_')
const site = (process.env.VITE_SITE_URL ?? env.VITE_SITE_URL ?? 'https://rosera-by-skignas.web.app').replace(/\/+$/, '')

/**
 * Charge un module TypeScript de `src/` dans ce script.
 *
 * `import.meta.env` n'existe pas hors de Vite : l'URL du site y est injectée à
 * la compilation, sans quoi `src/lib/seo.ts` retomberait sur son domaine par
 * défaut et écrirait des liens canoniques vers un autre site que celui qu'on
 * est en train de publier.
 */
async function loadModule(entry) {
  const bundle = await build({
    entryPoints: [resolve(root, entry)],
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'neutral',
    define: { 'import.meta.env': JSON.stringify({ VITE_SITE_URL: site }) },
  })
  const code = bundle.outputFiles[0].text
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
}

const { LEGACY_DEMO_PRODUCTS, CATEGORIES } = await loadModule('src/data/products.ts')
const { STATIC_PAGE_LIST } = await loadModule('src/data/staticPages.ts')
const { productLd, breadcrumbLd, organizationLd, websiteLd, itemListLd } = await loadModule('src/lib/seo.ts')
const { productPath, ROUTES } = await loadModule('src/routes.ts')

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

/** priority et changefreq sont des indications, pas des ordres : les moteurs en font ce qu'ils veulent. */
const pages = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  ...STATIC_PAGE_LIST.map(({ path, priority, changefreq }) => ({ path, priority, changefreq })),
  ...CATEGORIES.map((c) => ({
    path: `/?cat=${c.id}`,
    priority: '0.8',
    changefreq: 'weekly',
  })),
  ...products.map((p) => ({
    path: productPath(p.id),
    priority: '0.7',
    changefreq: 'weekly',
    /* Les visuels de la fiche, declares au plan de site. Une boutique de
       beaute se trouve autant par l'image que par le texte, et un moteur
       n'explore pas de lui-meme des `src` poses par du JavaScript : sans ces
       lignes, le catalogue entier est absent de la recherche par images.
       Cinq au plus par fiche, pour que le fichier reste lisible. */
    images: (p.images ?? []).slice(0, 5),
    title: p.name,
  })),
]

// & < > doivent être échappés : un plan de site est du XML, pas du texte.
const escape = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Une adresse d'image absolue : le plan de site n'accepte rien de relatif. */
const imageUrl = (value) => (/^https?:\/\//.test(value) ? value : site + (value.startsWith('/') ? value : `/${value}`))

const imageTags = (page) =>
  (page.images ?? [])
    .map(
      (image) => `
    <image:image>
      <image:loc>${escape(imageUrl(image))}</image:loc>
      <image:title>${escape(page.title ?? '')}</image:title>
    </image:image>`,
    )
    .join('')

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${pages
  .map(
    (page) => `  <url>
    <loc>${escape(site + page.path)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>${imageTags(page)}
  </url>`,
  )
  .join('\n')}
</urlset>
`

await writeFile(resolve(root, 'dist/sitemap.xml'), xml, 'utf8')

const indexPath = resolve(root, 'dist/index.html')
const index = await readFile(indexPath, 'utf8')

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

/** Un bloc JSON-LD, inerte dans le HTML : `</script>` dans une valeur fermerait la balise. */
const jsonLdTag = (data) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`

/**
 * Les balises de référencement d'une page, dans l'ordre où `Seo` les pose.
 *
 * Le rendu React les réécrira à l'identique au chargement : c'est voulu. Ce qui
 * compte est qu'un robot qui n'exécute rien trouve déjà les bonnes.
 */
function headTags({ title, description, path, image, type = 'website', jsonLd = [] }) {
  const url = site + path
  const cover = /^https?:\/\//.test(image) ? image : site + image
  const imageType = cover.endsWith('.png') ? 'image/png' : cover.endsWith('.webp') ? 'image/webp' : 'image/jpeg'

  return `
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${escapeHtml(url)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <meta property="og:type" content="${type}" />
    <meta property="og:site_name" content="ROSERA" />
    <meta property="og:locale" content="fr_FR" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(url)}" />
    <meta property="og:image" content="${escapeHtml(cover)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(cover)}" />
    <meta property="og:image:type" content="${imageType}" />
    <meta property="og:image:alt" content="${escapeHtml(title)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(cover)}" />
    <meta name="twitter:image:alt" content="${escapeHtml(title)}" />
    <title>${escapeHtml(title)}</title>
${jsonLd.map((data) => `    ${jsonLdTag(data)}`).join('\n')}`
}

/** Le HTML du build, débarrassé de ses balises de repli, prêt à recevoir les siennes. */
const baseIndex = index
  .replace(/<title\b[^>]*\bdata-seo-fallback\b[^>]*>[\s\S]*?<\/title>\s*/gi, '')
  .replace(/<[^>]+\bdata-seo-fallback\b[^>]*>\s*/g, '')
  .replace(/https:\/\/rosera\.ci/g, site)

/** Écrit `dist/<chemin>/index.html`. L'accueil garde sa place à la racine. */
async function writePage(path, tags) {
  const html = baseIndex.replace('</head>', `${tags}\n  </head>`)
  if (path === '/') {
    await writeFile(indexPath, html, 'utf8')
    return
  }
  const directory = resolve(root, 'dist', path.replace(/^\/+/, ''))
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'index.html'), html, 'utf8')
}

// L'accueil : identité de la maison et recherche interne, déclarées une fois
// pour tout le site. C'est la page que les moteurs retiennent comme sa racine.
await writePage(
  '/',
  headTags({
    title: 'ROSERA — maquillage, soins et parfums',
    description: 'Maquillage, soins et parfums sélectionnés pour sublimer toutes les femmes.',
    path: '/',
    image: '/imgs/og-image.jpg',
    jsonLd: [organizationLd(), websiteLd()],
  }),
)

for (const page of STATIC_PAGE_LIST) {
  const jsonLd = [organizationLd(), breadcrumbLd([['Accueil', ROUTES.home], [page.title, page.path]])]

  // La page des collections est une vitrine : on dit lesquelles, et où elles
  // mènent. Sans cette liste, c'est une page de liens parmi d'autres.
  if (page.path === ROUTES.collections) {
    jsonLd.push(
      itemListLd(
        CATEGORIES.map((c) => ({ name: c.label, path: `${ROUTES.catalog}?cat=${c.id}` })),
        { name: page.title, path: page.path },
      ),
    )
  }

  await writePage(
    page.path,
    headTags({
      title: `${page.title} | ROSERA`,
      description: page.description,
      path: page.path,
      image: '/imgs/og-image.jpg',
      jsonLd,
    }),
  )
}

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

  const path = productPath(product.id)
  const title = `${product.seoTitle?.trim() || `${product.name} — ${product.brand}`} | ROSERA`
  const description =
    product.seoDescription?.trim() ||
    (product.description?.length > 160
      ? `${product.description.slice(0, 157).trimEnd()}…`
      : product.description || `${product.name} disponible sur ROSERA.`)
  const rawImage = product.images?.[0] || '/imgs/og-image.jpg'
  const socialImagePath = await prepareSocialImage(product, rawImage)
  const category = CATEGORIES.find((item) => item.id === product.category)

  await writePage(
    path,
    headTags({
      title,
      description,
      path,
      image: socialImagePath,
      type: 'product',
      /* Les mêmes fonctions que la fiche React : prix, disponibilité, politique
         de retour et note comprises. Le bloc écrit ici à la main n'avait ni
         prix ni note — c'est-à-dire pas de quoi obtenir un résultat enrichi. */
      jsonLd: [
        /* Voir ProductPage.tsx : `seller` pointe vers `#organisation`, et une
           reference `@id` ne vaut que dans la page qui porte le noeud. */
        organizationLd(),
        productLd(product, path, rawImage),
        breadcrumbLd([
          ['Accueil', ROUTES.home],
          [category?.label ?? product.category, `${ROUTES.catalog}?cat=${product.category}`],
          [product.name, path],
        ]),
      ],
    }),
  )
  generatedProducts++
}

// Les rayons : un `index.html` par catégorie est impossible — leur adresse est
// une requête (`/?cat=parfum`), que l'hébergement statique ne distingue pas de
// `/`. Ils restent dans le plan de site, et c'est `Seo` qui les habille une
// fois React chargé.

console.log(
  `sitemap.xml : ${pages.length} URL · ${STATIC_PAGE_LIST.length} pages fixes · ${generatedProducts} fiches produit · ${site}`,
)
