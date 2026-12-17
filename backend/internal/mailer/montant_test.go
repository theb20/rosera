package mailer

import "testing"

// Le format doit coller à celui de la boutique, séparateur compris: une
// cliente relit dans sa confirmation le total qu'elle a vu à l'encaissement.
func TestMontantMatchesTheShopFormatting(t *testing.T) {
	cas := []struct {
		somme   int64
		devise  string
		attendu string
	}{
		{0, "XOF", "0 FCFA"},
		{999, "XOF", "999 FCFA"},
		{1000, "XOF", "1 000 FCFA"},
		{32000, "XOF", "32 000 FCFA"},
		{185000, "XOF", "185 000 FCFA"},
		{1234567, "XOF", "1 234 567 FCFA"},
		// La devise absente vaut le franc CFA, devise de la boutique.
		{2500, "", "2 500 FCFA"},
		// L'euro se compte en centimes.
		{0, "EUR", "0,00 €"},
		{5, "EUR", "0,05 €"},
		{1250, "EUR", "12,50 €"},
		{123456, "EUR", "1 234,56 €"},
		// Une devise inconnue sort brute plutôt que déguisée en francs.
		{32000, "USD", "32000 USD"},
	}
	for _, c := range cas {
		if obtenu := Montant(c.somme, c.devise); obtenu != c.attendu {
			t.Errorf("Montant(%d, %q) = %q, attendu %q", c.somme, c.devise, obtenu, c.attendu)
		}
	}
}

// Aucune espace fine insécable ne doit sortir: trop de polices de messagerie
// n'en ont pas le glyphe, et « 32 000 » s'y affiche alors « 32000 ».
func TestMontantNeverUsesTheNarrowSpace(t *testing.T) {
	for _, somme := range []int64{1000, 100000, 1000000} {
		for _, devise := range []string{"XOF", "EUR"} {
			if rendu := Montant(somme, devise); containsRune(rendu, ' ') {
				t.Errorf("Montant(%d, %q) = %q contient une espace fine", somme, devise, rendu)
			}
		}
	}
}

func containsRune(s string, r rune) bool {
	for _, c := range s {
		if c == r {
			return true
		}
	}
	return false
}
