import { SAMPLES } from '../../data/samples'
import { CART } from '../../data/cartConfig'
import { useCart } from '../../context/CartContext'
import { FOCUS, LABEL, MUTED } from './tokens'

/**
 * Échantillons offerts.
 *
 * Rangée défilante, même vignette que la grille d’articles. L’article choisi
 * se distingue par un filet noir autour de son image — aucune pastille,
 * aucune couleur.
 */
export default function SamplesPicker() {
  const { options, toggleSample } = useCart()
  const chosen = options.samples
  const full = chosen.length >= CART.samplesMax

  return (
    <section aria-labelledby="echantillons">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="echantillons" className={LABEL}>
          Vos {CART.samplesMax} échantillons offerts
        </h2>
        <p className={MUTED} aria-live="polite">
          {chosen.length} / {CART.samplesMax}
        </p>
      </div>

      <ul className="mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-1">
        {SAMPLES.map((sample) => {
          const selected = chosen.includes(sample.id)
          const disabled = full && !selected
          return (
            <li key={sample.id} className="w-[208px] shrink-0 snap-start">
              <button
                type="button"
                onClick={() => toggleSample(sample.id)}
                disabled={disabled}
                aria-pressed={selected}
                className={`block w-full text-left transition-opacity duration-150 ${FOCUS} ${disabled ? 'cursor-not-allowed opacity-30' : 'hover:opacity-70'}`}
              >
                <span
                  aria-hidden="true"
                  className={`block aspect-[2/3] w-full bg-carte-gris ${selected ? 'outline outline-1 -outline-offset-1 outline-black' : ''}`}
                />
                <span className="mt-2 block text-[11px] uppercase leading-[1.4] tracking-grotesk text-black">
                  {sample.name}
                </span>
                <span className="mt-0.5 block text-[11px] text-texte-gris">{sample.brand}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
