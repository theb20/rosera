package geniuspay

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Vérification des rappels de GeniusPay.
//
// Ce que dit la documentation, et qui est reproduit ici à la lettre :
//
//	signature = HMAC-SHA256(timestamp + "." + corps, secret_whsec)
//
// transmis dans « X-Webhook-Signature », avec « X-Webhook-Timestamp » en
// secondes Unix, et une fenêtre anti-rejeu de 5 minutes.
//
// Trois pièges, qui sont la raison d'être de ce fichier :
//
//  1. L'exemple PHP de la documentation reconstruit la chaîne signée avec
//     json_encode() sur la charge déjà décodée. C'est faux dès que
//     l'émetteur et le récepteur n'ordonnent pas les clés pareil ou
//     n'échappent pas l'UTF-8 pareil. Les SDK React et Java, eux, signent
//     le corps brut. On signe donc le corps brut, exactement tel qu'il est
//     arrivé, et c'est pour cela que Verifier prend des octets et non une
//     structure.
//
//  2. La documentation ne dit pas si la signature est en hexadécimal ou en
//     base64. L'exemple PHP emploie hash_hmac() sans quatrième argument,
//     donc de l'hexadécimal minuscule. On accepte les deux encodages, la
//     comparaison restant un HMAC à secret constant dans les deux cas:
//     cela n'ouvre rien, et cela évite un refus total si l'émetteur change
//     d'avis. À resserrer sur l'hexadécimal une fois le point confirmé.
//
//  3. Un webhook se réémet. La signature prouve l'origine, pas l'unicité.
//     La déduplication se fait sur l'identifiant d'événement, en base, et
//     non ici.
//
// Enfin: un webhook valide n'est pas une preuve de paiement. Il dit où
// regarder, pas quoi croire. L'encaissement se décide après relecture par
// Client.Lire.

// Entêtes des rappels.
const (
	EnteteSignature     = "X-Webhook-Signature"
	EnteteHorodatage    = "X-Webhook-Timestamp"
	EnteteEvenement     = "X-Webhook-Event"
	EnteteLivraison     = "X-Webhook-Delivery"
	EnteteEnvironnement = "X-Webhook-Environment"
)

// FenetreRejeu est la tolérance d'horodatage documentée.
const FenetreRejeu = 5 * time.Minute

// Événements documentés.
const (
	EvenementInitie    = "payment.initiated"
	EvenementSucces    = "payment.success"
	EvenementEchec     = "payment.failed"
	EvenementAnnule    = "payment.cancelled"
	EvenementRembourse = "payment.refunded"
	EvenementExpire    = "payment.expired"
	EvenementEssai     = "webhook.test"
)

// Erreurs de vérification. Elles sont distinctes parce qu'elles ne se
// traitent pas pareil: une signature fausse est une tentative, un
// horodatage trop vieux est souvent une horloge mal réglée.
var (
	ErrSecretAbsent       = errors.New("aucun secret de webhook n’est configuré")
	ErrSignatureAbsente   = errors.New("signature absente")
	ErrHorodatageAbsent   = errors.New("horodatage absent")
	ErrHorodatageInvalide = errors.New("horodatage illisible")
	ErrTropVieux          = errors.New("horodatage hors de la fenêtre anti-rejeu")
	ErrSignatureFausse    = errors.New("signature invalide")
)

// Rappel est le corps d'un webhook, tel que documenté.
type Rappel struct {
	ID            string        `json:"id"`
	Evenement     string        `json:"event"`
	Horodatage    int64         `json:"timestamp"`
	CreeLe        string        `json:"created_at"`
	Donnees       RappelDonnees `json:"data"`
	Environnement string        `json:"environment"`
	VersionAPI    string        `json:"api_version"`
}

// RappelDonnees est la charge utile. On ne s'en sert que pour savoir quelle
// référence relire; les montants qui s'y trouvent ne font pas foi.
type RappelDonnees struct {
	Objet       string         `json:"object"`
	ID          any            `json:"id"`
	Reference   string         `json:"reference"`
	Montant     float64        `json:"amount"`
	Devise      string         `json:"currency"`
	Statut      string         `json:"status"`
	Methode     string         `json:"payment_method"`
	Fournisseur string         `json:"provider"`
	Metadonnees map[string]any `json:"metadata"`
}

// Signer calcule la signature attendue. Exportée parce que les tests en ont
// besoin pour fabriquer des rappels authentiques, et parce qu'un
// administrateur peut vouloir rejouer un rappel à la main.
func Signer(secret string, horodatage int64, corps []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(horodatage, 10)))
	mac.Write([]byte("."))
	mac.Write(corps)
	return hex.EncodeToString(mac.Sum(nil))
}

// Verifier authentifie un rappel à partir du corps BRUT.
//
// `maintenant` est passé plutôt que lu, pour que la fenêtre anti-rejeu soit
// testable sans faire dormir personne.
func (c *Client) Verifier(corps []byte, signature, horodatage string, maintenant time.Time) error {
	return Verifier(c.config.SecretWebhook, corps, signature, horodatage, maintenant)
}

// Verifier est la forme libre, utilisable sans client.
func Verifier(secret string, corps []byte, signature, horodatage string, maintenant time.Time) error {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		// Sans secret, on ne peut rien prouver. Accepter « faute de mieux »
		// transformerait l'adresse du webhook en porte ouverte sur le
		// registre d'encaissement.
		return ErrSecretAbsent
	}
	signature = strings.TrimSpace(signature)
	if signature == "" {
		return ErrSignatureAbsente
	}
	horodatage = strings.TrimSpace(horodatage)
	if horodatage == "" {
		return ErrHorodatageAbsent
	}
	secondes, err := strconv.ParseInt(horodatage, 10, 64)
	if err != nil {
		return ErrHorodatageInvalide
	}
	ecart := maintenant.Sub(time.Unix(secondes, 0))
	if ecart < 0 {
		ecart = -ecart
	}
	if ecart > FenetreRejeu {
		return ErrTropVieux
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(horodatage))
	mac.Write([]byte("."))
	mac.Write(corps)
	attendu := mac.Sum(nil)

	// Hexadécimal d'abord, c'est ce que produit l'exemple officiel.
	if recu, err := hex.DecodeString(strings.TrimPrefix(signature, "sha256=")); err == nil {
		if hmac.Equal(recu, attendu) {
			return nil
		}
	}
	if recu, err := base64.StdEncoding.DecodeString(signature); err == nil {
		if hmac.Equal(recu, attendu) {
			return nil
		}
	}
	return ErrSignatureFausse
}

// LireRappel décode un corps déjà authentifié.
func LireRappel(corps []byte) (Rappel, error) {
	var rappel Rappel
	if err := json.Unmarshal(corps, &rappel); err != nil {
		return Rappel{}, err
	}
	rappel.Evenement = strings.TrimSpace(rappel.Evenement)
	rappel.ID = strings.TrimSpace(rappel.ID)
	rappel.Donnees.Reference = strings.TrimSpace(rappel.Donnees.Reference)
	return rappel, nil
}

// IntentID rend notre propre identifiant d'intention, s'il a survécu au
// voyage. C'est le lien de secours quand la référence ne suffit pas.
func (r Rappel) IntentID() string {
	if r.Donnees.Metadonnees == nil {
		return ""
	}
	v, _ := r.Donnees.Metadonnees["intent_id"].(string)
	return strings.TrimSpace(v)
}

// Interessant dit si un événement mérite qu'on relise le paiement. Un
// événement inconnu est intéressant: on préfère une lecture inutile à un
// encaissement manqué.
func (r Rappel) Interessant() bool {
	return r.Evenement != EvenementEssai && strings.TrimSpace(r.Donnees.Reference) != ""
}
