import {
  BadgePercent,
  Boxes,
  CreditCard,
  FileText,
  Layers,
  LayoutDashboard,
  Tag,
  type LucideIcon,
  MessageSquareQuote,
  Package,
  Settings,
  ShoppingBag,
  Sparkles,
  Truck,
  Users,
  Warehouse,
} from 'lucide-react'

export interface AdminRoute {
  path: string
  label: string
  icon: LucideIcon
  /** Phrase d’aide, reprise en sous-titre de l’écran. */
  hint: string
}

/**
 * Navigation, groupée comme la console Firebase : un bloc de pilotage,
 * puis les rubriques par domaine.
 *
 * L’ordre est celui de la journée d’un gérant, pas l’alphabet : on ouvre
 * sur les commandes du jour, pas sur les réglages.
 */
export const GROUPES: Array<{ titre: string | null; items: AdminRoute[] }> = [
  {
    titre: null,
    items: [{ path: '', label: 'Tableau de bord', icon: LayoutDashboard, hint: 'L’activité de la boutique en un écran.' }],
  },
  {
    titre: 'Vente',
    items: [
      { path: 'commandes', label: 'Commandes', icon: ShoppingBag, hint: 'Toutes les commandes passées, et leur suivi.' },
      { path: 'clients', label: 'Clients', icon: Users, hint: 'Les personnes qui ont commandé ou ouvert un compte.' },
      { path: 'fidelite', label: 'Fidélité', icon: Sparkles, hint: 'Paliers, avantages et points des membres.' },
      { path: 'promotions', label: 'Promotions', icon: BadgePercent, hint: 'Codes de réduction et échantillons offerts.' },
    ],
  },
  {
    titre: 'Catalogue',
    items: [
      { path: 'produits', label: 'Produits', icon: Package, hint: 'Le catalogue servi par la boutique.' },
      { path: 'marques', label: 'Marques', icon: Tag, hint: 'Les maisons représentées, et leur poids au catalogue.' },
      { path: 'categories', label: 'Catégories', icon: Layers, hint: 'Rayons, sous-rayons et types de produits.' },
      { path: 'collections', label: 'Collections', icon: Boxes, hint: 'Les sélections mises en avant sur le site.' },
      { path: 'stock', label: 'Stock', icon: Warehouse, hint: 'Unités disponibles, et ce qui n’est pas renseigné.' },
      { path: 'avis', label: 'Avis', icon: MessageSquareQuote, hint: 'Notes et nombre d’avis, par produit.' },
    ],
  },
  {
    titre: 'Exploitation',
    items: [
      { path: 'livraison', label: 'Livraison', icon: Truck, hint: 'Modes, délais et tarifs par pays.' },
      { path: 'paiements', label: 'Paiements', icon: CreditCard, hint: 'Moyens de paiement proposés à l’encaissement.' },
      { path: 'contenu', label: 'Contenu', icon: FileText, hint: 'Pages éditoriales et liens du site.' },
      { path: 'reglages', label: 'Réglages', icon: Settings, hint: 'Identité, coordonnées, devise, mentions légales.' },
    ],
  },
]

export const ROUTES_ADMIN: AdminRoute[] = GROUPES.flatMap((g) => g.items)

/** Chemin d’une entrée. Le tableau de bord est la racine. */
export const adminPath = (path: string) => (path ? `/${path}` : '/')

/** L’entrée correspondant à un chemin, pour en tirer titre et sous-titre. */
export const routeFor = (pathname: string): AdminRoute | undefined =>
  ROUTES_ADMIN.find((r) => adminPath(r.path) === pathname)
