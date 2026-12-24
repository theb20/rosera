package mailer

import "strings"

// Données des e-mails de commande.
//
// Tout y est déjà mis en forme : montants formatés, adresse découpée en
// lignes, étapes résolues. Un gabarit ne doit ni calculer ni formater —
// la même somme rendue par deux gabarits divergerait au premier écart, et
// une arithmétique dans un `{{ }}` ne se teste pas.

// LigneCommande est un article du récapitulatif.
type LigneCommande struct {
	Nom          string
	Variante     string
	Quantite     int
	PrixUnitaire string
	Total        string
}

// TotalCommande est une ligne du pied du récapitulatif.
//
// Les lignes nulles ne sont pas construites plutôt que rendues à zéro : une
// « Remise : 0 FCFA » attire l'œil sur ce que la cliente n'a pas eu.
type TotalCommande struct {
	Libelle string
	Valeur  string
	// Mise en avant : le total à payer, et lui seul.
	Fort bool
}

// DonneesCommande alimente tous les gabarits qui parlent d'une commande.
//
// Un seul type pour les cinq étapes, parce que le récapitulatif, l'adresse
// et le pied sont les mêmes partout : ce qui change est le propos, porté
// par Titre, SousTitre et Message.
type DonneesCommande struct {
	Numero string
	Prenom string

	Titre     string
	SousTitre string
	Preheader string
	// Paragraphe d'ouverture, propre à l'étape. Il porte ce que la cliente
	// doit comprendre ou faire; le reste du message est identique partout.
	Message string

	Lignes []LigneCommande
	Totaux []TotalCommande

	// Adresse de livraison, déjà découpée : le gabarit ne décide pas où
	// couper une adresse.
	Adresse       []string
	ModeLivraison string
	ModePaiement  string

	// Suivi du colis. Vide tant qu'il n'y a rien à suivre — aucun lien
	// n'est inventé vers un transporteur qui n'a pas été saisi.
	Transporteur string
	NumeroSuivi  string
	SuiviURL     string

	// Motif, pour les étapes qui en demandent un : annulation, refus.
	Motif string

	ActionURL   string
	ActionLabel string

	// Lien unique de l'invitation a donner son avis sur l'achat. Vide, le
	// gabarit saute le bloc : il n'existe qu'a la livraison, et seulement
	// si un jeton a pu etre pose sur la commande.
	AvisURL string
	Image   string
}

// adresseEnLignes découpe une adresse postale en lignes non vides.
//
// Les champs absents sont omis, jamais remplacés : une adresse d'e-mail
// comporte déjà assez de « — » sans en ajouter.
func adresseEnLignes(parties ...string) []string {
	lignes := make([]string, 0, len(parties))
	for _, partie := range parties {
		if propre := strings.TrimSpace(partie); propre != "" {
			lignes = append(lignes, propre)
		}
	}
	return lignes
}

// AdresseEnLignes est la version publique, pour les services qui bâtissent
// les données du message.
func AdresseEnLignes(parties ...string) []string { return adresseEnLignes(parties...) }

// TotauxCommande bâtit le pied du récapitulatif, en omettant les lignes
// nulles.
//
// La livraison fait exception : « Livraison : offerte » est une information,
// alors qu'une remise de zéro n'en est pas une.
func TotauxCommande(sousTotal, remise, livraison, frais, total int64, devise string) []TotalCommande {
	lignes := []TotalCommande{{Libelle: "Sous-total", Valeur: Montant(sousTotal, devise)}}
	if remise > 0 {
		lignes = append(lignes, TotalCommande{Libelle: "Remise", Valeur: "-" + Montant(remise, devise)})
	}
	if livraison > 0 {
		lignes = append(lignes, TotalCommande{Libelle: "Livraison", Valeur: Montant(livraison, devise)})
	} else {
		lignes = append(lignes, TotalCommande{Libelle: "Livraison", Valeur: "Offerte"})
	}
	if frais > 0 {
		lignes = append(lignes, TotalCommande{Libelle: "Frais", Valeur: Montant(frais, devise)})
	}
	return append(lignes, TotalCommande{Libelle: "Total", Valeur: Montant(total, devise), Fort: true})
}
