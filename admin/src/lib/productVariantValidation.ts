export interface ProductVariantDraft {
  id: string
  label: string
  price: string
  oldPrice: string
  stock: string
}

export function normaliserNombreEntier(value: string): string {
  return value.replace(/\s/g, '')
}

export function erreursVariantes(variantes: readonly ProductVariantDraft[]): string[] {
  const erreurs: string[] = []
  const ids = new Set<string>()

  variantes.forEach((variante, index) => {
    const numero = index + 1
    const id = variante.id.trim()
    if (!id) erreurs.push(`Contenance ${numero} : identifiant obligatoire.`)
    else if (ids.has(id)) erreurs.push(`Contenance ${numero} : identifiant déjà utilisé.`)
    else ids.add(id)

    if (!variante.label.trim()) erreurs.push(`Contenance ${numero} : nom visible obligatoire.`)

    const prix = normaliserNombreEntier(variante.price)
    if (!/^\d+$/.test(prix) || !Number.isSafeInteger(Number(prix))) {
      erreurs.push(`Contenance ${numero} : prix invalide, saisissez un montant entier en FCFA.`)
    }

    const ancienPrix = normaliserNombreEntier(variante.oldPrice)
    if (ancienPrix && (!/^\d+$/.test(ancienPrix) || !Number.isSafeInteger(Number(ancienPrix)))) {
      erreurs.push(`Contenance ${numero} : prix barré invalide, saisissez un montant entier en FCFA.`)
    }

    const stock = normaliserNombreEntier(variante.stock)
    if (stock && (!/^\d+$/.test(stock) || !Number.isSafeInteger(Number(stock)))) {
      erreurs.push(`Contenance ${numero} : stock invalide, saisissez un entier positif ou nul.`)
    }
  })

  return erreurs
}
