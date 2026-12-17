import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { allows } from '../lib/consent'
import { sendEvent } from '../lib/firebaseAnalytics'

/**
 * Compte les pages vues.
 *
 * Sans cela, la mesure d'audience ne démarrait qu'au premier événement de
 * panier : une visiteuse qui parcourt la boutique sans rien ajouter n'était
 * jamais comptée, alors que la bannière promet « le compte des pages vues ».
 *
 * Dans une application à page unique, le SDK n'envoie `page_view` qu'au tout
 * premier chargement : la navigation suivante ne recharge rien. Chaque
 * changement de route est donc signalé ici.
 *
 * Le consentement est revérifié à chaque envoi — `sendEvent` le refait aussi,
 * mais le contrôle ici évite jusqu'au chargement du SDK.
 */
export default function PageViewTracker() {
  const { pathname, search } = useLocation()

  useEffect(() => {
    if (!allows('audience')) return
    void sendEvent('page_view', {
      page_path: pathname,
      page_location: window.location.href,
      page_title: document.title,
      // La chaîne de recherche peut porter un terme saisi par la visiteuse :
      // elle n'est pas transmise, seul l'indicateur de sa présence l'est.
      has_query: search !== '',
    }).catch(() => {
      /* la mesure est accessoire : son échec reste silencieux */
    })
  }, [pathname, search])

  return null
}
