import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'

/**
 * Point d’entrée unique de GSAP : les plugins ne sont enregistrés qu’une fois,
 * et tout le site partage les mêmes courbes.
 */
gsap.registerPlugin(ScrollTrigger, SplitText)

/** expo.out : départ franc, arrivée très douce — la signature des maisons de luxe. */
gsap.defaults({ ease: 'expo.out', duration: 1.2 })

/** Sur mobile, la barre d’adresse qui se replie ne doit pas tout recalculer. */
ScrollTrigger.config({ ignoreMobileResize: true })

export { gsap, ScrollTrigger, SplitText }
