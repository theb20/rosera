package mailer

import (
	"strconv"
	"strings"
)

// Mise en forme des montants dans les e-mails.
//
// Elle reproduit à la lettre celle de la boutique et du back-office
// (`formatPrice`, admin/src/domain/config.ts) : une cliente qui lit
// « 32 000 FCFA » à l'encaissement doit relire exactement cela dans sa
// confirmation. Un écart de séparateur suffit à faire douter d'un total.
//
// Les montants sont rangés dans l'unité de facturation : le franc CFA n'a
// pas de décimale, l'euro se compte en centimes. D'où la division par cent
// pour le seul euro.

// espaceInsecable sépare les milliers.
//
// L'espace fine insécable (U+202F) que produit Intl manque à trop de polices
// de messagerie : « 32 000 » s'y affiche « 32000 ». L'espace insécable
// ordinaire est rendue partout et ne se coupe pas en fin de ligne.
const espaceInsecable = " "

// Montant met en forme une somme dans la devise donnée.
//
// Une devise inconnue n'est pas une raison d'inventer un format : le montant
// brut sort tel quel, suivi du code. Mieux vaut « 32000 USD » qu'un nombre
// présenté comme des francs.
func Montant(somme int64, devise string) string {
	switch strings.ToUpper(strings.TrimSpace(devise)) {
	case "XOF", "":
		return milliers(somme) + espaceInsecable + "FCFA"
	case "EUR":
		entiers, centimes := somme/100, somme%100
		if centimes < 0 {
			centimes = -centimes
		}
		return milliers(entiers) + "," + pad2(centimes) + espaceInsecable + "€"
	default:
		return strconv.FormatInt(somme, 10) + espaceInsecable + strings.ToUpper(devise)
	}
}

// milliers groupe les chiffres par trois, en partant de la droite.
func milliers(valeur int64) string {
	signe := ""
	if valeur < 0 {
		signe = "-"
		valeur = -valeur
	}
	chiffres := strconv.FormatInt(valeur, 10)
	var sortie strings.Builder
	for i, c := range chiffres {
		// Une séparation tous les trois chiffres, jamais avant le premier :
		// « 000 » ne doit pas devenir « 000 » précédé d'une espace.
		if i > 0 && (len(chiffres)-i)%3 == 0 {
			sortie.WriteString(espaceInsecable)
		}
		sortie.WriteRune(c)
	}
	return signe + sortie.String()
}

func pad2(valeur int64) string {
	if valeur < 10 {
		return "0" + strconv.FormatInt(valeur, 10)
	}
	return strconv.FormatInt(valeur, 10)
}
