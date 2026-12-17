import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Projet séparé de la boutique.
 *
 * Deux applications, deux `node_modules`, deux constructions : le
 * back-office ne doit rien peser dans le paquet que télécharge une
 * cliente, et une dépendance ajoutée ici — une grille de données, un
 * éditeur — ne doit pas pouvoir alourdir la vitrine par inadvertance.
 *
 * Le port 5174 laisse le 5173 à la boutique : les deux tournent ensemble.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    proxy: {
      '/v1': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
})
