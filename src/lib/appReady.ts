/**
 * Signal « la boutique est à l’écran ».
 *
 * L’écran de chargement couvre toute la page, mais un `<dialog>` ouvert par
 * `showModal()` vit dans le calque supérieur du navigateur : aucun
 * `z-index` ne passe devant lui. La fenêtre de consentement s’affichait
 * donc par-dessus l’écran de chargement, et la première chose que voyait un
 * visiteur était une question posée sur un site qu’il n’avait pas encore
 * vu. Ce n’est pas un défaut d’empilement, c’est un défaut d’ordre : on ne
 * demande rien à quelqu’un avant de lui avoir montré où il est.
 *
 * D’où ce signal, que l’écran de chargement émet en s’effaçant et que la
 * fenêtre de consentement attend.
 */
const EVENEMENT = 'rosera:pret'

let pret = false

/** Vrai dès que l’écran de chargement a disparu. */
export function isAppReady(): boolean {
  return pret
}

/** Appelé par l’écran de chargement, une seule fois. */
export function markAppReady(): void {
  if (pret) return
  pret = true
  window.dispatchEvent(new Event(EVENEMENT))
}

/**
 * Exécute `fn` quand la boutique est à l’écran — tout de suite si elle
 * l’est déjà. Renvoie de quoi se désabonner.
 */
export function onAppReady(fn: () => void): () => void {
  if (pret) {
    fn()
    return () => {}
  }
  window.addEventListener(EVENEMENT, fn, { once: true })
  return () => window.removeEventListener(EVENEMENT, fn)
}
