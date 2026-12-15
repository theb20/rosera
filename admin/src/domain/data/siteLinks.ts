import { ROUTES } from '../routes'

/**
 * Destination de chaque lien éditorial du site.
 *
 * Avant cette table, le pied de page fabriquait ses adresses en passant son
 * libellé à `slugify()` : « Guide des tailles » donnait `/guide-des-tailles`,
 * sans que rien ne vérifie qu’une page existe au bout. Les quarante-huit
 * liens menaient à la page introuvable.
 *
 * Désormais un lien ne peut plus exister sans destination : le libellé est
 * une clé de cet objet, et TypeScript refuse celui qui n’y figure pas.
 *
 * Trois formes de destination :
 *   — une page du site, éventuellement avec une ancre vers sa section ;
 *   — une adresse extérieure, pour les réseaux et les boutiques
 *     d’applications ;
 *   — `null`, quand la maison n’a pas encore de compte ou de page : le lien
 *     n’est alors pas affiché du tout. Un lien absent vaut mieux qu’un lien
 *     qui ment.
 */
export type LinkTarget = string | null

/**
 * Comptes et applications.
 *
 * ⚠️ À RENSEIGNER. Tant qu’une valeur vaut `null`, son icône ne s’affiche
 * pas : on ne promet pas un compte Instagram qui n’existe pas, et on ne
 * propose pas le téléchargement d’une application qui n’a jamais été
 * publiée. Remplacez par l’adresse complète (https://…) et l’icône revient.
 */
export const SOCIAL_LINKS: Record<string, LinkTarget> = {
  Facebook: null,
  Instagram: null,
  X: null,
  YouTube: null,
  Pinterest: null,
  Snapchat: null,
  TikTok: null,
  LinkedIn: null,
}

export const APP_LINKS: Record<string, LinkTarget> = {
  'App Store': null,
  'Google Play': null,
}

/**
 * Liens éditoriaux, par libellé.
 *
 * Plusieurs libellés mènent à la même page, sur des ancres différentes :
 * c’est voulu. Une boutique de cette taille n’a pas trente pages à tenir à
 * jour, et une information dispersée sur trente pages est une information
 * qui se contredit. Une page d’aide bien découpée répond mieux qu’un
 * catalogue de pages d’une ligne.
 */
export const EDITORIAL_LINKS = {
  /* ── Infos ─────────────────────────────────────────────────────── */
  'Mentions légales': ROUTES.legal,
  'À propos de nous': ROUTES.about,
  'Responsabilité sociale': `${ROUTES.about}#engagements`,
  Carrières: `${ROUTES.about}#recrutement`,
  'Salle de rédaction': `${ROUTES.about}#presse`,
  'Fiche produit — environnement': `${ROUTES.help}#composition`,
  'Règlement sur les services numériques': `${ROUTES.legal}#services-numeriques`,
  'Déposer une plainte': `${ROUTES.help}#reclamation`,

  /* ── Aide ──────────────────────────────────────────────────────── */
  Livraison: `${ROUTES.help}#livraison`,
  'Rétractation / Retours': `${ROUTES.help}#retours`,
  Remboursement: `${ROUTES.help}#remboursement`,
  Commande: `${ROUTES.help}#commande`,
  'Statut de commande': ROUTES.trackOrder,
  // Une parfumerie n’a pas de tailles : la question posée derrière ce
  // libellé est celle des contenances de flacon.
  'Guide des tailles': `${ROUTES.help}#contenances`,
  'Guide de commentaire': `${ROUTES.help}#avis`,
  // Le programme porte un nom : « ROSERA VIP » ne désignait rien.
  'Les Amis de la Rosera': `${ROUTES.help}#fidelite`,
  'Partenariats et affiliation': `${ROUTES.help}#partenariats`,
  'Comment signaler un contenu illégal': `${ROUTES.help}#signalement`,
  'Politique de classement': `${ROUTES.help}#classement`,
  'Informations sur le produit': `${ROUTES.help}#composition`,
  Accessibilité: ROUTES.accessibility,

  /* ── Contact et paiement ───────────────────────────────────────── */
  'Nous contacter': `${ROUTES.help}#contact`,
  'Paiement et taxes': `${ROUTES.help}#paiement`,
  // Les points se lisent sur la carte de fidélité, dans l’espace compte.
  'Mes points': ROUTES.account,
  'Foire aux questions': ROUTES.help,

  /* ── Bas de page ───────────────────────────────────────────────── */
  'Politique de confidentialité & cookies': ROUTES.privacy,
  'Centre de confidentialité': `${ROUTES.account}?onglet=preferences`,
  'Gérer les cookies': `${ROUTES.privacy}#cookies`,
  'Conditions générales': ROUTES.terms,
  'Politique relative à l’IA': `${ROUTES.legal}#ia`,
  'Propriété intellectuelle': `${ROUTES.legal}#propriete`,
  'Choix d’annonce': `${ROUTES.privacy}#publicite`,
  'Système de recommandation et paramètres personnalisés': `${ROUTES.privacy}#recommandations`,
  'Côte d’Ivoire': `${ROUTES.help}#livraison`,
} as const

export type EditorialLabel = keyof typeof EDITORIAL_LINKS

/** La destination d’un libellé. TypeScript interdit déjà l’inconnu. */
export function linkTo(label: EditorialLabel): string {
  return EDITORIAL_LINKS[label]
}
