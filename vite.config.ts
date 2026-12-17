
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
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
})
