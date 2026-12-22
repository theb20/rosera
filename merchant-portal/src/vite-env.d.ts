/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL de l'API marchand. */
  readonly VITE_MERCHANT_API_URL?: string
  /** Clé de site Cloudflare Turnstile. Publique : Vite l'inclut dans le bundle. */
  readonly VITE_TURNSTILE_SITE_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
