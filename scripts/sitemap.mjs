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
import { writeFile, readFile } from 'node:fs/promises'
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
const { PRODUCTS, CATEGORIES } = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
)

const today = new Date().toISOString().slice(0, 10)

/** priority et changefreq sont des indications, pas des ordres : les moteurs en font ce qu’ils veulent. */
const pages = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  { path: '/catalogue', priority: '0.9', changefreq: 'daily' },
  { path: '/collections', priority: '0.8', changefreq: 'monthly' },
  ...CATEGORIES.map((c) => ({
    path: `/catalogue?cat=${c.id}`,
    priority: '0.8',
    changefreq: 'weekly',
  })),
  ...PRODUCTS.map((p) => ({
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

console.log(`sitemap.xml : ${pages.length} URL · ${site}`)
