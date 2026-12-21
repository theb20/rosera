
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { splashHtml } from './src/data/splashMarkup.ts'
import { visualizer } from 'rollup-plugin-visualizer'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * Pose l’écran de chargement dans `index.html`, juste avant `#root`.
 *
 * Il est écrit là plutôt que dans le composant React pour s’afficher dès
 * l’arrivée du HTML, avec son CSS critique inline, sans attendre le paquet
 * JavaScript. Les tracés viennent de `src/data/splashMarkup.ts`, les mêmes
 * que ceux du composant : un seul endroit à corriger si le logo change.
 */
function splash(allowLocalDisable: boolean) {
  return {
    name: 'rosera-splash',
    transformIndexHtml: {
      order: 'pre' as const,
      handler: (html: string) =>
        html.replace('<div id="root"></div>', `${splashHtml(allowLocalDisable)}<div id="root"></div>`),
    },
  }
}

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
    splash(command === 'serve'),
    ...(process.env.ANALYZE_BUNDLE === 'true'
      ? [visualizer({
          filename: process.env.BUNDLE_REPORT ?? './bundle-stats.json',
          template: 'raw-data',
          gzipSize: true,
          brotliSize: true,
          open: false,
        })]
      : []),
  ],

  // Alias de chemins
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

  // Serveur de développement
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    open: false,
    cors: true,
    proxy: {
      '/v1': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },

    // Accès réseau local
    hmr: true,

    // Surveillance des fichiers
    watch: {
      ignored: ['**/node_modules/**', '**/dist/**'],
    },
  },

  // Prévisualisation de production
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    open: false,
  },

  // Compilation
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    minify: 'esbuild',
    emptyOutDir: true,
  },

  // Optimisation
  optimizeDeps: {
    include: ['react', 'react-dom'],
  },

  clearScreen: false,
}))
