package jasmin

import (
	"fmt"
	"strings"
	"unicode/utf8"
)

/*
 * Le numéro, avant tout le reste.
 *
 * Un SMS part vers un numéro, pas vers une adresse : il n'y a pas de rebond
 * qui revienne dire « ce destinataire n'existe pas ». Un numéro mal formé est
 * facturé comme les autres et disparaît sans trace. C'est pourquoi la
 * validation est ici, avant la file et avant le client HTTP, et qu'elle
 * refuse plutôt que de deviner.
 *
 * Jasmin, lui, accepte ce qu'on lui donne et laisse le fournisseur SMPP
 * trancher. S'en remettre à lui reviendrait à payer pour apprendre qu'un
 * numéro était faux.
 */

// Numero est un numéro accepté, au format international E.164.
//
// Le type existe pour que la signature d'une fonction dise si elle reçoit un
// numéro vérifié ou une saisie brute. Une chaîne ne le dit pas, et c'est
// ainsi qu'une saisie non normalisée finit par atteindre le fournisseur.
type Numero struct {
	// E164 porte la forme canonique, indicatif compris, avec son « + ».
	E164 string
	// Masque est la forme affichable et journalisable : les derniers
	// chiffres seulement. Voir Masquer.
	Masque string
}

/*
 * Normaliser met une saisie au format E.164.
 *
 * `paysParDefaut` est l'indicatif, sans « + » (« 225 » pour la Côte
 * d'Ivoire). Il sert aux numéros saisis en forme nationale, qui sont la
 * règle dans un back-office : personne ne tape « +225 » pour une cliente du
 * pays.
 *
 * Les quatre formes admises :
 *
 *   +225 07 12 34 56 78  →  +2250712345678   (déjà international)
 *   00225 0712345678     →  +2250712345678   (préfixe de sortie)
 *   0712345678           →  +2250712345678   (national, zéro de service)
 *   712345678            →  +225712345678    (national sans zéro)
 *
 * Le zéro initial de la forme nationale est retiré, et c'est volontaire :
 * conservé, il donnerait « +2250712… », numéro que le fournisseur rejette ou
 * route vers personne. Mais certains plans de numérotation — la Côte
 * d'Ivoire depuis 2021, justement — intègrent ce zéro au numéro lui-même.
 * D'où `ZeroNational` : la boutique décide, le code ne devine pas.
 */
func Normaliser(saisie, paysParDefaut string, garderZeroNational bool) (Numero, error) {
	brut := strings.TrimSpace(saisie)
	if brut == "" {
		return Numero{}, ErreurNumero{Motif: "un numéro de destinataire est requis"}
	}

	// Tout ce qui sépare visuellement un numéro est retiré. Une lettre, en
	// revanche, fait échouer: « 07 12 34 56 78 » est un numéro, « appeler
	// Awa » n'en est pas un, et les confondre enverrait un SMS au hasard.
	var chiffres strings.Builder
	plus := false
	for _, caractere := range brut {
		switch {
		// Le « + » est accepté tant qu'aucun chiffre n'a encore été lu, et
		// non au seul premier caractère: « (+225) 07 12 34 56 78 » est une
		// forme de saisie courante, et la refuser pour une parenthèse serait
		// incompréhensible à l'écran. Un « + » au milieu des chiffres, lui,
		// reste refusé: ce n'est plus un numéro.
		case caractere == '+' && chiffres.Len() == 0 && !plus:
			plus = true
		case caractere >= '0' && caractere <= '9':
			chiffres.WriteRune(caractere)
		case caractere == ' ' || caractere == '.' || caractere == '-' ||
			caractere == '(' || caractere == ')' || caractere == '/' ||
			caractere == '\u00a0':
		default:
			return Numero{}, ErreurNumero{
				Motif: "le numéro contient un caractère qui n’est pas un chiffre",
			}
		}
	}
	national := chiffres.String()
	if national == "" {
		return Numero{}, ErreurNumero{Motif: "le numéro ne contient aucun chiffre"}
	}

	indicatif := strings.TrimPrefix(strings.TrimSpace(paysParDefaut), "+")
	for _, caractere := range indicatif {
		if caractere < '0' || caractere > '9' {
			// Une configuration fautive est une panne de serveur, pas une
			// faute de saisie: elle ne doit pas être imputée à l'opératrice.
			return Numero{}, fmt.Errorf("SMS_DEFAULT_COUNTRY_CODE invalide: %q", paysParDefaut)
		}
	}

	var complet string
	switch {
	case plus:
		complet = national
	case strings.HasPrefix(national, "00"):
		complet = strings.TrimPrefix(national, "00")
	case strings.HasPrefix(national, "0"):
		if indicatif == "" {
			return Numero{}, ErreurNumero{
				Motif: "numéro national sans indicatif pays configuré sur le serveur",
			}
		}
		if garderZeroNational {
			complet = indicatif + national
		} else {
			complet = indicatif + strings.TrimPrefix(national, "0")
		}
	case indicatif != "" && strings.HasPrefix(national, indicatif):
		// « 2250712345678 » saisi sans « + »: l'indicatif est déjà là, le
		// reposer donnerait « 2252250712… ».
		complet = national
	case indicatif != "":
		complet = indicatif + national
	default:
		complet = national
	}

	// Bornes E.164: 15 chiffres au plus, indicatif compris. Le minimum de 8
	// est plus strict que la norme (qui descend à 7 pour quelques plans) mais
	// écarte les saisies tronquées, bien plus fréquentes qu'un numéro de sept
	// chiffres en boutique.
	if len(complet) < 8 || len(complet) > 15 {
		return Numero{}, ErreurNumero{
			Motif: fmt.Sprintf("un numéro international compte de 8 à 15 chiffres, celui-ci en a %d", len(complet)),
		}
	}
	if complet[0] == '0' {
		return Numero{}, ErreurNumero{
			Motif: "un numéro international ne commence pas par zéro",
		}
	}

	e164 := "+" + complet
	return Numero{E164: e164, Masque: Masquer(e164)}, nil
}

/*
 * Masquer rend la forme journalisable d'un numéro.
 *
 * Un journal d'application est lu, copié, exporté chez l'hébergeur et
 * conservé longtemps. Y écrire des numéros entiers y constitue un fichier de
 * coordonnées que personne n'a voulu créer et que personne ne surveille.
 *
 * Le masque garde l'indicatif et les deux derniers chiffres: assez pour
 * qu'une opératrice reconnaisse « son » envoi dans une trace, trop peu pour
 * rappeler quiconque.
 */
func Masquer(e164 string) string {
	chiffres := strings.TrimPrefix(e164, "+")
	if len(chiffres) <= 4 {
		return "+" + strings.Repeat("•", len(chiffres))
	}
	tete := chiffres[:3]
	queue := chiffres[len(chiffres)-2:]
	return "+" + tete + strings.Repeat("•", len(chiffres)-5) + queue
}

/*
 * Segments compte les SMS que le texte consommera réellement.
 *
 * Un « SMS » n'est pas une unité de texte mais une unité de facturation. Le
 * compte dépend de l'alphabet:
 *
 *   - GSM 03.38 (le jeu latin de base): 160 caractères, ou 153 par segment
 *     dès qu'il y en a plusieurs — l'en-tête de concaténation mange les sept
 *     autres;
 *   - tout le reste (une seule lettre accentuée hors du jeu, un emoji):
 *     UCS-2, 70 caractères, ou 67 par segment.
 *
 * La bascule est brutale et invisible à la saisie: ajouter un « œ » à un
 * message de 160 caractères le fait passer de 1 à 3 segments, donc triple la
 * facture. L'écran l'annonce avant l'envoi grâce à cette fonction.
 */
func Segments(texte string) (nombre int, unicode bool) {
	longueur := 0
	for _, caractere := range texte {
		cout := coutGSM(caractere)
		if cout == 0 {
			// Un seul caractère hors alphabet suffit à basculer le message
			// entier en UCS-2: inutile de poursuivre le compte GSM.
			return segmentsUCS2(texte), true
		}
		longueur += cout
	}
	if longueur == 0 {
		return 0, false
	}
	if longueur <= 160 {
		return 1, false
	}
	return (longueur + 152) / 153, false
}

func segmentsUCS2(texte string) int {
	// UCS-2 compte en unités de 16 bits: un caractère hors du plan de base
	// (un emoji) en occupe deux, et en consomme donc deux.
	unites := 0
	for _, caractere := range texte {
		if caractere > 0xFFFF {
			unites += 2
		} else {
			unites++
		}
	}
	if unites == 0 {
		return 0
	}
	if unites <= 70 {
		return 1
	}
	return (unites + 66) / 67
}

// alphabetGSM est le jeu GSM 03.38 de base. Les caractères de la table
// d'échappement (€ { } [ ] ~ \ | ^) comptent double et sont listés à part.
const alphabetGSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
	"¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"

const echappementGSM = "€{}[]~\\|^"

// coutGSM rend le nombre de positions qu'occupe un caractère, ou 0 s'il
// n'appartient pas à l'alphabet GSM.
func coutGSM(caractere rune) int {
	if strings.ContainsRune(alphabetGSM, caractere) {
		return 1
	}
	if strings.ContainsRune(echappementGSM, caractere) {
		return 2
	}
	return 0
}

/*
 * VerifierContenu applique les bornes du message.
 *
 * `maxSegments` borne la dépense: un copier-coller malheureux — une page
 * entière collée dans le champ — partirait en quarante segments vers chaque
 * destinataire sans que rien ne l'arrête. Jasmin lui-même refuse au-delà de
 * `long_content_max_parts` (5 par défaut), mais après facturation du
 * traitement et avec un message d'erreur qui ne dit pas cela.
 *
 * Les caractères de contrôle sont refusés : ils ne s'affichent pas sur un
 * téléphone, et un retour chariot glissé dans un paramètre de requête est
 * aussi la forme la plus simple d'injection d'en-tête.
 */
func VerifierContenu(texte string, maxSegments int) error {
	if strings.TrimSpace(texte) == "" {
		return ErreurContenu{Motif: "le message est vide"}
	}
	if !utf8.ValidString(texte) {
		return ErreurContenu{Motif: "le message n’est pas un texte valide"}
	}
	for _, caractere := range texte {
		if caractere == '\n' || caractere == '\r' || caractere == '\t' {
			continue
		}
		if caractere < 0x20 || caractere == 0x7f {
			return ErreurContenu{
				Motif: "le message contient un caractère de contrôle, qui ne s’affiche sur aucun téléphone",
			}
		}
	}
	if maxSegments < 1 {
		maxSegments = 1
	}
	nombre, _ := Segments(texte)
	if nombre > maxSegments {
		return ErreurContenu{
			Motif: fmt.Sprintf(
				"le message occupe %d segments SMS; la limite est de %d", nombre, maxSegments),
		}
	}
	return nil
}

/*
 * ContenuSensible refuse de faire partir par SMS ce qui n'a rien à y faire.
 *
 * Un SMS voyage en clair, s'affiche sur un écran verrouillé, se recopie dans
 * la sauvegarde du téléphone et transite par un opérateur et un agrégateur.
 * Un mot de passe, un numéro de carte ou une clé d'API qui emprunte ce canal
 * est à considérer comme publié.
 *
 * Le filtre est volontairement grossier et faillible : il arrête l'erreur
 * — le mot de passe collé par mégarde dans le champ — et non la malveillance.
 * Il est tout de même refusé plutôt que signalé, car un avertissement ignoré
 * dans un formulaire n'arrête rien du tout.
 */
func ContenuSensible(texte string) (string, bool) {
	minuscule := strings.ToLower(texte)
	for motif, explication := range map[string]string{
		"mot de passe": "un mot de passe",
		"motdepasse":   "un mot de passe",
		"password":     "un mot de passe",
		"sk_live":      "une clé d’API",
		"sk_test":      "une clé d’API",
		"bearer ":      "un jeton d’authentification",
		"api_key":      "une clé d’API",
		"api key":      "une clé d’API",
		"cvv":          "un cryptogramme de carte",
		"cvc ":         "un cryptogramme de carte",
	} {
		if strings.Contains(minuscule, motif) {
			return explication, true
		}
	}
	// Une suite de 13 à 19 chiffres est un numéro de carte bancaire bien
	// plus souvent qu'autre chose. Les séparateurs sont ignorés, sinon
	// « 4242 4242 4242 4242 » passerait.
	suite := 0
	for _, caractere := range texte {
		switch {
		case caractere >= '0' && caractere <= '9':
			suite++
			if suite >= 13 {
				return "un numéro de carte bancaire", true
			}
		case caractere == ' ' || caractere == '-' || caractere == '.':
		default:
			suite = 0
		}
	}
	return "", false
}
