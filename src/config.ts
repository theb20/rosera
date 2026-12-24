// Réglages de la boutique : change la devise ici (XOF = FCFA, EUR = euro)
export const SHOP = {
  name: 'ROSERA',
  slogan: 'La beauté, selon vous.',
  currency: 'XOF' as Currency,
  freeShippingFrom: 25000,
  /** Jours pour changer d’avis après réception. */
  returnDays: 30,
  /**
   * Conditions de retour, déclarées aux moteurs et écrites dans la page
   * d’aide depuis la même source.
   *
   * Ce sont des engagements publics : Google les affiche dans le résultat
   * enrichi, et une cliente peut s’en prévaloir. Les écrire ici une seule
   * fois évite qu’une promesse faite au moteur contredise la page d’aide.
   */
  returns: {
    /** Renvoi par coursier ou par la poste, à une adresse communiquée. */
    method: 'mail' as 'mail' | 'store' | 'both',
    /**
     * Qui paie le renvoi. La cliente qui change d’avis l’assume ; un
     * article défectueux ou une erreur de la maison est repris sans frais.
     */
    remorseAtCustomerExpense: true,
    defectIsFree: true,
  },
  /**
   * Délai de préparation avant remise au livreur, en jours ouvrés.
   *
   * S’ajoute au temps de transport du mode de livraison choisi. C’est une
   * valeur par défaut : une commande peut être préparée plus vite, mais on
   * n’annonce pas au moteur ce qu’on ne tient pas à chaque fois.
   */
  handlingDays: [1, 2] as [number, number],
  /**
   * Taxe sur la valeur ajoutée.
   *
   * Les prix du catalogue sont annoncés toutes taxes comprises : c’est ce
   * qu’exige la vente aux particuliers, et c’est ce que la cliente paie.
   * La part de taxe est donc extraite du total, jamais ajoutée par-dessus —
   * un montant qui augmente à la dernière étape est la première cause
   * d’abandon de panier.
   *
   * 18 % est le taux normal en Côte d’Ivoire. ⚠️ À CONFIRMER avec le
   * comptable de la maison, et à décliner par pays le jour où la boutique
   * expédie ailleurs.
   */
  vat: {
    rate: 18,
    /** Prix du catalogue déjà taxés. */
    included: true,
    label: 'TVA 18 %',
  },
  /**
   * Coordonnées de la maison.
   *
   * ⚠️ À RENSEIGNER avant la mise en ligne. Tant qu’une valeur vaut `null`,
   * elle n’est affichée nulle part : les pages d’aide et les mentions
   * légales s’adaptent. Inventer un numéro de téléphone ou un numéro RCCM
   * serait plus grave qu’une case vide — c’est une information sur laquelle
   * un client s’appuie, et un registre public la dément.
   */
  contact: {
    email: null as string | null,
    phone: null as string | null,
    whatsapp: null as string | null,
    address: null as string | null,
    hours: null as string | null,
  },
  /** Identité légale, pour les mentions obligatoires. ⚠️ À RENSEIGNER. */
  legal: {
    companyName: null as string | null,
    form: null as string | null,
    registration: null as string | null,
    taxId: null as string | null,
    capital: null as string | null,
    publisher: null as string | null,
    host: null as string | null,
  },
}

export type Currency = 'XOF' | 'EUR'

/**
 * Mise en forme d’un montant, pour toute l’application.
 *
 * Un seul point de passage : une ligne de panier, un récapitulatif et une
 * fiche produit qui formatent chacun de leur côté finissent toujours par
 * diverger — « 32000 FCFA » ici, « 32 000 FCFA » là.
 *
 * Les montants sont stockés dans l’unité de facturation : le franc CFA n’a
 * pas de décimale, l’euro est compté en centimes. D’où la division par cent
 * pour l’euro seulement.
 */
export function formatPrice(amount: number, currency: Currency = SHOP.currency): string {
  if (currency === 'XOF') {
    // Intl sépare les milliers par une espace fine insécable (U+202F), dont
    // le graisse d’Helvetica Neue n’a pas le glyphe : « 32 000 » s’affiche
    // alors « 32000 » dès qu’un prix est en gras. L’espace insécable
    // ordinaire est rendue partout, et ne se coupe pas davantage en fin de
    // ligne.
    const montant = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
      .format(Math.round(amount))
      .replace(/\u202f/g, '\u00a0')
    return `${montant}\u00a0FCFA`
  }
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(amount / 100)
}
