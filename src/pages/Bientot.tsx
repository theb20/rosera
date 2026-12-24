import { useEffect } from 'react'
import { SHOP } from '../config'
import { markAppReady } from '../lib/appReady'
import { SPLASH_ID } from '../lib/splashKeys'

/**
 * Page d’attente, affichée seule quand la boutique n’est pas encore
 * ouverte au public.
 *
 * Même habillage que les pages d’erreur : une maison fermée doit rester
 * reconnaissable. Rien d’autre n’est monté — ni en-tête, ni catalogue, ni
 * tunnel de commande — quelle que soit l’adresse demandée.
 *
 * Deux lectures de configuration partent tout de même, depuis le
 * fournisseur de panier monté au-dessus d’`App` dans `main.tsx`. Elles ne
 * montrent rien et ne coûtent rien ; les supprimer demanderait de
 * déplacer la porte, et la porte est très bien où elle est.
 *
 * Elle retire elle-même l’écran de chargement : celui-ci est écrit dans le
 * HTML et c’est `SplashScreen` qui l’efface d’ordinaire. Comme il n’est pas
 * monté ici, le logo tournerait sans fin par-dessus cette page.
 */
export default function Bientot() {
  useEffect(() => {
    document.getElementById(SPLASH_ID)?.remove()
    markAppReady()
  }, [])

  return (
    <div className="relative isolate grid min-h-screen place-items-center overflow-hidden bg-[#66002c] px-6 py-10 text-center">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/imgs/flyers/card9.png')" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            'radial-gradient(62% 58% at 50% 50%, rgba(0,0,0,.72), rgba(0,0,0,.45) 72%), rgba(0,0,0,.28)',
        }}
      />

      <main className="max-w-[520px]">
        <p className="text-[clamp(34px,7vw,54px)] font-semibold uppercase leading-none tracking-[.18em] text-white">
          rosera
          <span className="mt-1.5 block text-[11px] font-medium tracking-[.42em] text-white/75">beauty</span>
        </p>

        <h1 className="mt-10 text-[clamp(26px,5vw,38px)] font-semibold tracking-[-0.015em] text-white">
          Bientôt
        </h1>
        <p className="mx-auto mt-4 max-w-[440px] text-[15px] leading-relaxed text-white/90">
          {SHOP.name} ouvre ses portes très prochainement. Maquillage, soins et parfums choisis un à un :
          nous préparons la boutique pour qu’elle soit à la hauteur du premier regard.
        </p>

        <p className="mt-10 text-[12px] uppercase tracking-[.2em] text-white/70">{SHOP.slogan}</p>
      </main>
    </div>
  )
}
