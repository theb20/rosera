import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { FOCUS } from '../cart/tokens'

/**
 * Champ de formulaire du tunnel.
 *
 * Le message d’erreur est rattaché au champ par `aria-describedby` et annoncé
 * par `role="alert"` : un lecteur d’écran apprend ce qui manque sans que la
 * cliente ait à retrouver le champ à tâtons. Le défaut est dit en clair sous
 * l’intitulé, jamais par la seule couleur du contour.
 */
interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> {
  label: string
  error?: string
  /** Précision sous l’intitulé : à quoi sert le champ, dans quel format. */
  hint?: ReactNode
  /** Le champ occupe les deux colonnes de la grille. */
  wide?: boolean
}

export default function Field({ label, error, hint, wide = false, required, ...input }: FieldProps) {
  const id = useId()
  const hintId = `${id}-aide`
  const errorId = `${id}-erreur`

  return (
    /* flex-col + mt-auto : deux champs voisins dont les aides n’ont pas le
       même nombre de lignes restent alignés par le bas, là où l’œil les lit. */
    <div className={`flex flex-col ${wide ? 'sm:col-span-2' : ''}`}>
      <label htmlFor={id} className="block text-[12px] uppercase tracking-grotesk text-black">
        {label}
        {!required && <span className="ml-2 normal-case tracking-normal text-texte-gris">facultatif</span>}
      </label>
      {hint && (
        <p id={hintId} className="mt-1 text-[12px] leading-snug text-texte-gris">
          {hint}
        </p>
      )}
      <span aria-hidden="true" className="mt-auto" />
      <input
        {...input}
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined}
        className={`mt-2 h-12 w-full shrink-0 rounded-[4px] border bg-white px-4 text-[15px] text-black outline-none placeholder:text-texte-gris ${
          error ? 'border-black' : 'border-[#d6d6d6] focus:border-black'
        } ${FOCUS}`}
      />
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-[13px] leading-snug text-black">
          {error}
        </p>
      )}
    </div>
  )
}
