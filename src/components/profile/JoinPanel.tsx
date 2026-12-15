import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { TIERS } from '../../data/loyalty'
import type { ProfileData } from '../../lib/profile'

/**
 * Adhésion au programme, en panneau latéral.
 *
 * Il s’ouvre par `<dialog>.showModal()` plutôt que par un `div` positionné :
 * le navigateur fournit alors le piège à focus, la fermeture par Échap, la
 * mise à l’écart du reste de la page pour les technologies d’assistance et
 * le fond inerte — quatre comportements qu’une réimplémentation manquerait
 * un par un.
 *
 * Le formulaire ne demande que ce qui sert : l’accord sur les conditions,
 * puis, facultative, la date de naissance, uniquement parce qu’un cadeau
 * d’anniversaire n’a pas de sens sans elle. Chaque champ de plus est une
 * raison de plus de refermer le panneau.
 *
 * ⚠️ L’adhésion est gardée dans la fiche locale : aucun service de programme
 * n’est branché, et rien n’est envoyé. La formulation reste celle d’un
 * programme ordinaire, parce qu’une page de compte n’a pas à exposer l’état
 * d’avancement du développement à ses clientes.
 */
export default function JoinPanel({
  open,
  profile,
  onClose,
  onJoin,
}: {
  open: boolean
  profile: ProfileData
  onClose: () => void
  onJoin: (changes: Partial<ProfileData>) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [terms, setTerms] = useState(false)
  const [birthday, setBirthday] = useState(profile.birthday)
  const [newsletter, setNewsletter] = useState(true)
  const [sms, setSms] = useState(profile.sms)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    const node = dialog.current
    if (!node) return
    // L’entrée comme la sortie sont décrites en CSS (`.panneau-lateral`) :
    // ici on ne fait qu’ouvrir et fermer, le navigateur anime le reste.
    if (open && !node.open) node.showModal()
    if (!open && node.open) node.close()
  }, [open])

  // Échap et le clic sur le fond ferment la balise elle-même : il faut en
  // prévenir le parent, sinon son état resterait « ouvert ».
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    const close = () => onClose()
    node.addEventListener('close', close)
    return () => node.removeEventListener('close', close)
  }, [onClose])

  function submit(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)
    if (!terms) return
    onJoin({
      member: true,
      memberSince: new Date().toISOString(),
      birthday: birthday.trim(),
      newsletter,
      sms,
    })
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="adhesion-titre"
      // Le dialogue natif est centré par défaut : on le replace à droite, sur
      // toute la hauteur, et le fond s’assombrit par `::backdrop`.
      className="panneau-lateral ml-auto mr-0 h-full max-h-none w-full max-w-[520px] bg-white p-0 text-[#2e2e33] open:flex open:flex-col"
      onClick={(event) => {
        // Clic hors du contenu : le dialogue occupe tout l’écran, c’est donc
        // la cible elle-même qui dit qu’on a cliqué à côté.
        if (event.target === dialog.current) dialog.current?.close()
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-6 px-7 pb-6 pt-8 md:px-9">
          <h2 id="adhesion-titre" className="text-[26px] font-medium leading-[1.2] md:text-[30px]">
            Rejoindre Les Amis de la Rosera
          </h2>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Fermer"
            className="-mr-2 -mt-1 grid h-11 w-11 shrink-0 place-items-center text-[#6f6a62] transition-colors hover:text-[#2e2e33] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#2e2e33]"
          >
            <X size={20} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-7 pb-10 md:px-9">
          <div>
            <p className="text-[15px] leading-[1.7] text-[#6f6a62]">
              L’adhésion est gratuite. Chaque commande compte des points, et chaque palier ouvre de nouveaux
              avantages.
            </p>
            <ul className="mt-5 flex flex-col gap-2.5">
              {TIERS.map((tier) => (
                <li key={tier.id} className="flex items-baseline justify-between gap-5">
                  <span className="text-[14px] text-[#2e2e33]">{tier.name}</span>
                  <span className="text-right text-[13px] text-[#8f8a80]">
                    {tier.from === 0
                      ? 'Dès l’adhésion'
                      : `Dès ${new Intl.NumberFormat('fr-FR').format(tier.from).replace(/\u202f/g, '\u00a0')} points`}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={terms}
                onChange={(e) => setTerms(e.target.checked)}
                aria-invalid={submitted && !terms ? true : undefined}
                className="mt-1 h-[16px] w-[16px] shrink-0 appearance-none rounded-[2px] bg-[#e4ded3] checked:bg-[#2e2e33]"
              />
              <span className="text-[14px] leading-relaxed">
                J’accepte les conditions du programme de fidélité.
              </span>
            </label>
            {submitted && !terms && (
              <p role="alert" className="mt-2 text-[13px] text-[#2e2e33]">
                Acceptez les conditions pour rejoindre le programme.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="adhesion-naissance" className="block text-[12px] text-[#8f8a80]">
              Date de naissance
              <span className="ml-2">facultatif</span>
            </label>
            <p className="mt-1 text-[13px] leading-snug text-[#8f8a80]">
              Elle ne sert qu’à vous gâter le jour venu.
            </p>
            <input
              id="adhesion-naissance"
              type="date"
              value={birthday}
              onChange={(e) => setBirthday(e.target.value)}
              className="mt-3 h-12 w-full bg-[#f5f2ec] px-4 text-sm text-[#2e2e33] outline-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[#a68d68]"
            />
          </div>

          <fieldset>
            <legend className="text-[12px] uppercase tracking-[.18em] text-[#2e2e33]">
              Comment vous prévenir
            </legend>
            <p className="mt-3 text-[13px] leading-relaxed text-[#8f8a80]">
              Ventes privées, nouveautés et avantages de votre palier. Vous pouvez vous désinscrire à tout moment
              depuis vos préférences.
            </p>
            <div className="mt-4 flex flex-col gap-1">
              <Toggle label="Par e-mail" checked={newsletter} onChange={setNewsletter} />
              <Toggle label="Par SMS" checked={sms} onChange={setSms} />
            </div>
          </fieldset>

          <button
            type="submit"
            className="mt-auto flex min-h-[52px] w-full items-center justify-center bg-[#1b1b1f] px-8 text-[12px] uppercase tracking-[.2em] text-white transition-colors hover:bg-[#3c3c44] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#2e2e33]"
          >
            Rejoindre le programme
          </button>
        </form>
      </div>
    </dialog>
  )
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-[16px] w-[16px] shrink-0 appearance-none rounded-[2px] bg-[#e4ded3] checked:bg-[#2e2e33]"
      />
      <span className="text-[14px] text-[#2e2e33]">{label}</span>
    </label>
  )
}
