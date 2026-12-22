import {
  BadgePercent,
  Banknote,
  BarChart3,
  Bell,
  Boxes,
  Calculator,
  Building2,
  CreditCard,
  FileBarChart,
  FileText,
  Headphones,
  Megaphone,
  Mail,
  Layers,
  LayoutDashboard,
  Paintbrush,
  Plug,
  RotateCcw,
  Scale,
  ScrollText,
  Search,
  ShieldUser,
  ShoppingCart,
  Tag,
  type LucideIcon,
  MessageSquareQuote,
  MessageSquareText,
  Package,
  Settings,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  Users,
  Wallet,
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
    titre: 'Vue d’ensemble',
    items: [
      { path: '', label: 'Tableau de bord', icon: LayoutDashboard, hint: 'L’activité de la boutique en un écran.' },
      {
        path: 'statistiques',
        label: 'Statistiques',
        icon: BarChart3,
        hint: 'Chiffre d’affaires, marge estimée, ventes et conversion.',
      },
    ],
  },
  {
    titre: 'Ventes & clients',
    items: [
      { path: 'commandes', label: 'Commandes', icon: ShoppingBag, hint: 'Toutes les commandes passées, et leur suivi.' },
      { path: 'clients', label: 'Clients', icon: Users, hint: 'Les personnes qui ont commandé ou ouvert un compte.' },
      { path: 'service-client', label: 'Service client', icon: Headphones, hint: 'Messages, réclamations, tickets et échanges.' },
      { path: 'retours', label: 'Retours & remboursements', icon: RotateCcw, hint: 'Demandes de retour, litiges et remboursements.' },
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
      { path: 'portefeuille', label: 'Portefeuille', icon: Wallet, hint: 'Parité EUR/XOF fixe, frais d’approche, marges et valeur du stock.' },
      { path: 'avis', label: 'Avis', icon: MessageSquareQuote, hint: 'Notes et nombre d’avis, par produit.' },
    ],
  },
  {
    titre: 'Marketing & fidélité',
    items: [
      { path: 'fidelite', label: 'Fidélité', icon: Sparkles, hint: 'Paliers, avantages et points des membres.' },
      { path: 'promotions', label: 'Promotions', icon: BadgePercent, hint: 'Codes de réduction et échantillons offerts.' },
      { path: 'marketing', label: 'Marketing', icon: Megaphone, hint: 'Campagnes, newsletter et relance des paniers.' },
      { path: 'emails', label: 'Gestion des e-mails', icon: Mail, hint: 'Inventaire des modèles transactionnels et export Excel.' },
    ],
  },
  {
    titre: 'Opérations',
    items: [
      { path: 'fournisseurs', label: 'Fournisseurs', icon: Building2, hint: 'Fournisseurs, commandes, réceptions et coûts.' },
      { path: 'livraison', label: 'Livraison', icon: Truck, hint: 'Modes, délais et tarifs par pays.' },
      { path: 'paiements', label: 'Paiements', icon: CreditCard, hint: 'Moyens de paiement proposés à l’encaissement.' },
      {
        path: 'paiements-en-ligne',
        label: 'Paiement en ligne',
        icon: Banknote,
        hint: 'Tentatives GeniusPay, rappels reçus et vérification des encaissements.',
      },
      { path: 'paniers-abandonnes', label: 'Paniers abandonnés', icon: ShoppingCart, hint: 'Suivi et récupération des paniers.' },
      { path: 'notifications', label: 'Notifications', icon: Bell, hint: 'Notifications internes du back-office.' },
      { path: 'sms', label: 'SMS', icon: MessageSquareText, hint: 'Messages envoyés, état de la passerelle et envoi manuel.' },
      { path: 'comptabilite', label: 'Comptabilité', icon: Calculator, hint: 'Dépenses enregistrées et références de facture.' },
      { path: 'registre-financier', label: 'Registre financier', icon: Scale, hint: 'Toutes les entrées et sorties, avec leur état.' },
    ],
  },
  {
    titre: 'Contenu & analyse',
    items: [
      { path: 'contenu', label: 'Contenu', icon: FileText, hint: 'Pages éditoriales et liens du site.' },
      { path: 'seo', label: 'SEO', icon: Search, hint: 'Métadonnées, référencement et URLs.' },
      { path: 'personnalisation', label: 'Personnalisation', icon: Paintbrush, hint: 'Bannières, accueil et menus.' },
      { path: 'rapports', label: 'Rapports', icon: FileBarChart, hint: 'Exports CSV des données réelles.' },
    ],
  },
  {
    titre: 'Administration',
    items: [
      { path: 'integrations', label: 'Intégrations', icon: Plug, hint: 'API et services externes.' },
      { path: 'reglages', label: 'Réglages', icon: Settings, hint: 'Identité, coordonnées, devise, mentions légales.' },
      { path: 'utilisateurs', label: 'Utilisateurs & rôles', icon: ShieldUser, hint: 'Comptes du back-office, rôles et accès.' },
      { path: 'marchands', label: 'Marchands', icon: Store, hint: 'Comptes, révisions et publications du portail marchand.' },
      { path: 'journal', label: 'Journal d’activité', icon: ScrollText, hint: 'Traçabilité des actions administratives.' },
    ],
  },
]

export const ROUTES_ADMIN: AdminRoute[] = GROUPES.flatMap((g) => g.items)

/** Chemin d’une entrée. Le tableau de bord est la racine. */
export const adminPath = (path: string) => (path ? `/${path}` : '/')

/** L’entrée correspondant à un chemin, pour en tirer titre et sous-titre. */
export const routeFor = (pathname: string): AdminRoute | undefined =>
  ROUTES_ADMIN
    .filter((route) => {
      const path = adminPath(route.path)
      return pathname === path || (path !== '/' && pathname.startsWith(`${path}/`))
    })
    .sort((left, right) => adminPath(right.path).length - adminPath(left.path).length)[0]
