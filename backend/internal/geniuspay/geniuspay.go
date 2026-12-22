// Package geniuspay parle à la passerelle de paiement GeniusPay.
//
// Ce qui a été vérifié dans la documentation officielle, et qui commande
// tout le reste de ce paquet :
//
//   - Point d'entrée: https://geniuspay.ci/api/v1/merchant
//   - Authentification: deux en-têtes, « X-API-Key » (clé publique,
//     pk_sandbox_… ou pk_live_…) et « X-API-Secret » (clé secrète,
//     sk_sandbox_… ou sk_live_…). Il n'y a pas d'hôte d'essai distinct: le
//     préfixe des clés décide seul du monde dans lequel on travaille, ce
//     qui est un piège et justifie le garde-fou de Configuration.Verifier.
//   - Création: POST /payments. Lecture: GET /payments/{reference}.
//   - Montants: nombre en unité majeure. Le franc CFA n'a pas de décimale
//     et Rosera stocke déjà ses totaux en francs entiers: aucune
//     conversion, et surtout pas de centimes.
//   - Minimum documenté: 200 XOF. Aucun maximum documenté.
//   - Un lien de paiement expire au bout de 24 heures.
//
// ## L'idempotence n'existe pas chez GeniusPay
//
// C'est le fait le plus important de ce paquet. La documentation ne décrit
// aucun en-tête « Idempotency-Key », aucun champ de référence fourni par le
// marchand, aucune déduplication. La `reference` est engendrée par leur
// serveur et ne revient que dans la réponse.
//
// Il s'ensuit qu'un POST de création qui expire laisse le marchand sans
// réponse ET sans moyen direct de savoir si la transaction existe. Ce
// paquet ne rejoue donc JAMAIS une création: Creer n'a pas de réessai, par
// construction. L'idempotence est tenue en amont, dans la table
// payment_intents, et le cas douteux se tranche par Retrouver, qui relit la
// liste des paiements récents et y cherche notre numéro de commande.
//
// ## Statuts
//
// La documentation en donne trois listes différentes selon les pages. On
// prend donc l'union, et surtout: tout statut non reconnu est traité comme
// « à vérifier », jamais comme « payé ». Un paiement n'est acquis que
// lorsque GeniusPay dit « completed », et rien d'autre.
package geniuspay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Point d'entrée officiel, confirmé par l'exploitant.
const URLParDefaut = "https://geniuspay.ci/api/v1/merchant"

// MontantMinimum est le plancher documenté, en francs CFA.
const MontantMinimum = 200

// Codes d'erreur rendus par ce paquet. Ils sont stables et destinés à être
// stockés puis affichés; les messages de GeniusPay ne le sont pas.
const (
	CodeSucces       = "succes"
	CodeParametre    = "parametre-invalide"
	CodeIdentifiants = "identifiants-invalides"
	CodeCompte       = "compte-inactif"
	CodeIntrouvable  = "paiement-introuvable"
	CodeRefus        = "paiement-refuse"
	CodePays         = "pays-non-supporte"
	CodeDelai        = "delai-depasse"
	CodeInjoignable  = "passerelle-injoignable"
	CodeNonConfigure = "non-configure"
	CodeInattendu    = "reponse-inattendue"
)

// Statuts possibles. L'union des trois listes de la documentation.
const (
	StatutEnAttente = "pending"
	StatutEnCours   = "processing"
	StatutAbouti    = "completed"
	StatutEchoue    = "failed"
	StatutAnnule    = "cancelled"
	StatutRembourse = "refunded"
	StatutExpire    = "expired"
)

// Acquis dit si un statut vaut encaissement. Un seul statut le vaut, et
// cette fonction est le seul endroit où cela se décide.
func Acquis(statut string) bool {
	return strings.EqualFold(strings.TrimSpace(statut), StatutAbouti)
}

// Definitif dit si un statut ne bougera plus. Un statut inconnu n'est
// jamais définitif: on préfère revenir le lire que de clore à tort.
func Definitif(statut string) bool {
	switch strings.ToLower(strings.TrimSpace(statut)) {
	case StatutAbouti, StatutEchoue, StatutAnnule, StatutRembourse, StatutExpire:
		return true
	}
	return false
}

// Erreur porte un échec d'appel. Lisible part vers le client; Technique
// reste au serveur et au registre.
type Erreur struct {
	CodeErreur string
	HTTP       int
	Lisible    string
	Technique  string
}

func (e Erreur) Error() string { return e.Lisible }
func (e Erreur) Code() string  { return e.CodeErreur }

// Configuration rassemble ce que le service lit dans son environnement.
type Configuration struct {
	URL string
	// ClePublique et CleSecrete sont les deux en-têtes d'authentification.
	// La seconde ne doit jamais quitter le backend.
	ClePublique string
	CleSecrete  string
	// SecretWebhook est le « whsec_… » rendu à la création du webhook, et
	// seulement à ce moment-là. Il signe les rappels.
	SecretWebhook string
	// URLSucces et URLEchec sont les pages de la boutique vers lesquelles
	// GeniusPay renvoie le client.
	URLSucces string
	URLEchec  string
	Devise    string
	Delai     time.Duration
	// ModeTest fait tout sauf appeler GeniusPay. C'est le mode par défaut
	// tant que les clés manquent: on ne veut pas qu'un poste de
	// développement mal configuré touche de l'argent réel.
	ModeTest bool
}

// Sandbox dit si les clés sont des clés d'essai.
func (c Configuration) Sandbox() bool {
	return strings.HasPrefix(c.ClePublique, "pk_sandbox_") ||
		strings.HasPrefix(c.CleSecrete, "sk_sandbox_")
}

// Active dit si l'on peut appeler la passerelle.
func (c Configuration) Active() bool {
	return !c.ModeTest &&
		strings.TrimSpace(c.URL) != "" &&
		strings.TrimSpace(c.ClePublique) != "" &&
		strings.TrimSpace(c.CleSecrete) != ""
}

// Verifier signale les configurations qui mènent à un accident.
//
// Le cas qui justifie cette fonction: GeniusPay n'ayant pas d'hôte d'essai
// distinct, seul le préfixe des clés sépare l'essai du réel. Mélanger une
// clé publique d'essai et une clé secrète réelle ne produit pas une erreur
// franche — cela produit un comportement qu'on ne comprend qu'après coup.
func (c Configuration) Verifier() error {
	if c.ModeTest {
		return nil
	}
	if !c.Active() {
		return errors.New("clés GeniusPay incomplètes")
	}
	pubEssai := strings.HasPrefix(c.ClePublique, "pk_sandbox_")
	secEssai := strings.HasPrefix(c.CleSecrete, "sk_sandbox_")
	if pubEssai != secEssai {
		return errors.New("une clé d'essai est mélangée à une clé réelle")
	}
	if !strings.HasPrefix(c.ClePublique, "pk_") {
		return errors.New("la clé publique ne commence pas par « pk_ »")
	}
	if !strings.HasPrefix(c.CleSecrete, "sk_") {
		return errors.New("la clé secrète ne commence pas par « sk_ »")
	}
	// Une clé secrète placée dans le champ public partirait au frontend.
	if strings.HasPrefix(c.ClePublique, "sk_") {
		return errors.New("une clé secrète occupe le champ de la clé publique")
	}
	return nil
}

// ConfigurationDepuisEnv lit l'environnement du service.
func ConfigurationDepuisEnv() Configuration {
	config := Configuration{
		URL:           valeur("GENIUSPAY_API_URL", URLParDefaut),
		ClePublique:   strings.TrimSpace(os.Getenv("GENIUSPAY_API_KEY")),
		CleSecrete:    strings.TrimSpace(os.Getenv("GENIUSPAY_API_SECRET")),
		SecretWebhook: strings.TrimSpace(os.Getenv("GENIUSPAY_WEBHOOK_SECRET")),
		URLSucces:     strings.TrimSpace(os.Getenv("GENIUSPAY_SUCCESS_URL")),
		URLEchec:      strings.TrimSpace(os.Getenv("GENIUSPAY_ERROR_URL")),
		Devise:        valeur("GENIUSPAY_CURRENCY", "XOF"),
		Delai:         time.Duration(entier("GENIUSPAY_TIMEOUT_SECONDS", 20)) * time.Second,
	}
	config.ModeTest = booleen("PAYMENTS_TEST_MODE", false)
	// Sans clés, le mode test n'est pas un choix: c'est le seul état sûr.
	if config.ClePublique == "" || config.CleSecrete == "" {
		config.ModeTest = true
	}
	return config
}

func valeur(cle, defaut string) string {
	if v := strings.TrimSpace(os.Getenv(cle)); v != "" {
		return v
	}
	return defaut
}

func entier(cle string, defaut int) int {
	v, err := strconv.Atoi(strings.TrimSpace(os.Getenv(cle)))
	if err != nil || v <= 0 {
		return defaut
	}
	return v
}

func booleen(cle string, defaut bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(cle))) {
	case "1", "true", "oui", "yes":
		return true
	case "0", "false", "non", "no":
		return false
	}
	return defaut
}

// Client appelle GeniusPay.
type Client struct {
	config Configuration
	http   *http.Client
}

func Nouveau(config Configuration) *Client {
	delai := config.Delai
	if delai <= 0 {
		delai = 20 * time.Second
	}
	return &Client{config: config, http: &http.Client{Timeout: delai}}
}

func (c *Client) Configuration() Configuration { return c.config }

// Demande est ce que la boutique veut faire payer.
type Demande struct {
	// Reference est NOTRE identifiant, rangé dans metadata. GeniusPay ne
	// s'en sert pas pour dédupliquer — il ne déduplique rien — mais c'est
	// par lui qu'on retrouve un paiement dont la réponse s'est perdue.
	Reference   string
	NumeroOrdre string
	Montant     int64
	Devise      string
	Description string
	ClientNom   string
	ClientEmail string
	ClientTel   string
	ClientPays  string
	// Methode vide laisse GeniusPay présenter sa page de paiement, qui
	// couvre Wave, Orange Money et MTN. C'est le cas par défaut: la
	// boutique ne touche alors aucune donnée de carte.
	Methode string
}

// Paiement est ce que GeniusPay rend.
type Paiement struct {
	Reference     string         `json:"reference"`
	Statut        string         `json:"status"`
	Montant       float64        `json:"amount"`
	Devise        string         `json:"currency"`
	Frais         float64        `json:"fees"`
	MontantNet    float64        `json:"net_amount"`
	URLPaiement   string         `json:"payment_url"`
	URLCheckout   string         `json:"checkout_url"`
	Methode       string         `json:"payment_method"`
	Expire        string         `json:"expires_at"`
	Environnement string         `json:"environment"`
	Metadonnees   map[string]any `json:"metadata"`
}

// URLAPayer rend l'adresse vers laquelle envoyer le client.
func (p Paiement) URLAPayer() string {
	if strings.TrimSpace(p.URLCheckout) != "" {
		return p.URLCheckout
	}
	return p.URLPaiement
}

// retourAvecCommande ajoute « ?commande=<numéro> » à une adresse de retour.
//
// La configuration ne porte que la page (« …/commande/confirmation »), parce
// qu'elle est la même pour toutes les commandes; le numéro, lui, change à
// chaque paiement. Les deux se rejoignent donc ici, à la création.
//
// Une adresse illisible est renvoyée telle quelle plutôt qu'écartée: la
// question « où revient la cliente » se règle dans la configuration, et la
// taire ici produirait un retour silencieusement perdu.
func retourAvecCommande(base, numero string) string {
	base = strings.TrimSpace(base)
	numero = strings.TrimSpace(numero)
	if base == "" || numero == "" {
		return base
	}
	adresse, err := url.Parse(base)
	if err != nil {
		return base
	}
	requete := adresse.Query()
	requete.Set("commande", numero)
	adresse.RawQuery = requete.Encode()
	return adresse.String()
}

type enveloppe struct {
	Succes bool            `json:"success"`
	Data   json.RawMessage `json:"data"`
	Err    *struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// Creer ouvre un paiement. Elle ne réessaie jamais: voir l'en-tête du
// paquet. Un appel qui échoue sans réponse est une incertitude, pas un
// échec, et c'est à l'appelant de la lever par Retrouver.
func (c *Client) Creer(ctx context.Context, demande Demande) (Paiement, error) {
	if !c.config.Active() {
		return Paiement{}, Erreur{
			CodeErreur: CodeNonConfigure,
			Lisible:    "le paiement en ligne n’est pas disponible pour le moment",
			Technique:  "clés GeniusPay absentes ou mode test actif",
		}
	}
	if demande.Montant < MontantMinimum {
		return Paiement{}, Erreur{
			CodeErreur: CodeParametre,
			Lisible: fmt.Sprintf("le montant minimum en ligne est de %d F CFA",
				MontantMinimum),
			Technique: fmt.Sprintf("montant demandé: %d", demande.Montant),
		}
	}

	devise := demande.Devise
	if devise == "" {
		devise = c.config.Devise
	}
	corps := map[string]any{
		// Unité majeure: le franc CFA n'a pas de décimale, et Rosera stocke
		// déjà ses totaux ainsi. Convertir ici serait l'erreur.
		"amount":   demande.Montant,
		"currency": devise,
		"metadata": map[string]any{
			"order_id":  demande.NumeroOrdre,
			"intent_id": demande.Reference,
			"source":    "rosera",
		},
	}
	if d := strings.TrimSpace(demande.Description); d != "" {
		if len(d) > 500 {
			d = d[:500]
		}
		corps["description"] = d
	}
	if m := strings.TrimSpace(demande.Methode); m != "" {
		corps["payment_method"] = m
	}
	client := map[string]any{}
	if v := strings.TrimSpace(demande.ClientNom); v != "" {
		client["name"] = v
	}
	if v := strings.TrimSpace(demande.ClientEmail); v != "" {
		client["email"] = v
	}
	if v := strings.TrimSpace(demande.ClientTel); v != "" {
		client["phone"] = v
	}
	if v := strings.TrimSpace(demande.ClientPays); v != "" {
		client["country"] = v
	}
	if len(client) > 0 {
		corps["customer"] = client
	}
	// Les deux adresses de retour portent le numéro de commande: la page de
	// confirmation le lit dans « ?commande= » et n'a aucun autre moyen de
	// savoir quelle commande afficher. Sans lui, la cliente qui revient de
	// GeniusPay — ayant payé — tombe sur une page vide.
	if u := retourAvecCommande(c.config.URLSucces, demande.NumeroOrdre); u != "" {
		corps["success_url"] = u
	}
	if u := retourAvecCommande(c.config.URLEchec, demande.NumeroOrdre); u != "" {
		corps["error_url"] = u
	}

	var paiement Paiement
	if err := c.appeler(ctx, http.MethodPost, "/payments", corps, &paiement); err != nil {
		return Paiement{}, err
	}
	if strings.TrimSpace(paiement.Reference) == "" {
		// Sans référence, on ne pourra plus jamais retrouver ce paiement.
		return paiement, Erreur{
			CodeErreur: CodeInattendu,
			Lisible:    "la passerelle a accepté le paiement sans donner de référence",
			Technique:  "champ « reference » absent de la réponse de création",
		}
	}
	return paiement, nil
}

// Lire relit l'état d'un paiement. C'est la seule source de vérité: ni le
// retour du client sur la page de succès, ni le contenu d'un webhook ne
// valent décision d'encaissement.
func (c *Client) Lire(ctx context.Context, reference string) (Paiement, error) {
	if !c.config.Active() {
		return Paiement{}, Erreur{
			CodeErreur: CodeNonConfigure,
			Lisible:    "le paiement en ligne n’est pas disponible pour le moment",
			Technique:  "clés GeniusPay absentes ou mode test actif",
		}
	}
	reference = strings.TrimSpace(reference)
	if reference == "" {
		return Paiement{}, Erreur{
			CodeErreur: CodeParametre,
			Lisible:    "référence de paiement manquante",
			Technique:  "Lire appelée sans référence",
		}
	}
	var paiement Paiement
	err := c.appeler(ctx, http.MethodGet,
		"/payments/"+url.PathEscape(reference), nil, &paiement)
	return paiement, err
}

// Retrouver cherche un paiement par notre propre identifiant d'intention.
//
// C'est la sortie de l'impasse décrite en tête de paquet: quand la création
// n'a pas rendu de réponse, on ne rejoue pas — on vient voir si elle a tout
// de même eu lieu. GeniusPay ne sait pas filtrer sur metadata, donc on
// relit la page la plus récente et on compare nous-mêmes.
func (c *Client) Retrouver(ctx context.Context, intentID string) (Paiement, bool, error) {
	if strings.TrimSpace(intentID) == "" {
		return Paiement{}, false, Erreur{
			CodeErreur: CodeParametre,
			Lisible:    "identifiant d’intention manquant",
			Technique:  "Retrouver appelée sans identifiant",
		}
	}
	if !c.config.Active() {
		return Paiement{}, false, Erreur{
			CodeErreur: CodeNonConfigure,
			Lisible:    "le paiement en ligne n’est pas disponible pour le moment",
			Technique:  "clés GeniusPay absentes ou mode test actif",
		}
	}
	var brut json.RawMessage
	if err := c.appeler(ctx, http.MethodGet, "/payments?per_page=100", nil, &brut); err != nil {
		return Paiement{}, false, err
	}
	liste, err := listePaiements(brut)
	if err != nil {
		return Paiement{}, false, Erreur{
			CodeErreur: CodeInattendu,
			Lisible:    "le service de paiement a répondu dans un format inattendu",
			Technique:  "liste des paiements: " + err.Error(),
		}
	}
	for _, p := range liste {
		if p.Metadonnees == nil {
			continue
		}
		if v, _ := p.Metadonnees["intent_id"].(string); v == intentID {
			return p, true, nil
		}
	}
	return Paiement{}, false, nil
}

// listePaiements décode une page de paiements sans parier sur sa forme.
//
// La documentation ne montre pas la réponse de GET /payments. Selon les
// pages elle enveloppe les collections dans « data », dans « items » ou les
// rend telles quelles. Comme Retrouver n'est appelée que dans le cas
// douteux — une création dont on ignore si elle a eu lieu — un décodage qui
// échoue sur une forme inattendue nous laisserait sans réponse précisément
// au moment où il en faut une. On accepte donc les trois.
func listePaiements(brut []byte) ([]Paiement, error) {
	if len(brut) == 0 {
		return nil, nil
	}
	var tableau []Paiement
	if err := json.Unmarshal(brut, &tableau); err == nil {
		return tableau, nil
	}
	var enveloppe struct {
		Items    []Paiement `json:"items"`
		Data     []Paiement `json:"data"`
		Payments []Paiement `json:"payments"`
	}
	if err := json.Unmarshal(brut, &enveloppe); err != nil {
		return nil, err
	}
	switch {
	case len(enveloppe.Items) > 0:
		return enveloppe.Items, nil
	case len(enveloppe.Data) > 0:
		return enveloppe.Data, nil
	case len(enveloppe.Payments) > 0:
		return enveloppe.Payments, nil
	}
	return nil, nil
}

func (c *Client) appeler(ctx context.Context, methode, chemin string, corps any, sortie any) error {
	var lecteur io.Reader
	if corps != nil {
		brut, err := json.Marshal(corps)
		if err != nil {
			return Erreur{
				CodeErreur: CodeParametre,
				Lisible:    "la demande de paiement est invalide",
				Technique:  "encodage JSON: " + err.Error(),
			}
		}
		lecteur = bytes.NewReader(brut)
	}
	requete, err := http.NewRequestWithContext(ctx, methode,
		strings.TrimRight(c.config.URL, "/")+chemin, lecteur)
	if err != nil {
		return Erreur{
			CodeErreur: CodeInjoignable,
			Lisible:    "le service de paiement est injoignable",
			Technique:  "requête invalide: " + err.Error(),
		}
	}
	requete.Header.Set("X-API-Key", c.config.ClePublique)
	requete.Header.Set("X-API-Secret", c.config.CleSecrete)
	requete.Header.Set("Accept", "application/json")
	if corps != nil {
		requete.Header.Set("Content-Type", "application/json")
	}

	reponse, err := c.http.Do(requete)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || estDelai(err) {
			return Erreur{
				CodeErreur: CodeDelai,
				Lisible:    "le service de paiement met trop de temps à répondre",
				Technique:  expurger(err.Error()),
			}
		}
		return Erreur{
			CodeErreur: CodeInjoignable,
			Lisible:    "le service de paiement est injoignable",
			Technique:  expurger(err.Error()),
		}
	}
	defer reponse.Body.Close()
	brut, _ := io.ReadAll(io.LimitReader(reponse.Body, 256<<10))

	var env enveloppe
	_ = json.Unmarshal(brut, &env)

	if reponse.StatusCode >= 200 && reponse.StatusCode < 300 && env.Succes {
		if sortie != nil && len(env.Data) > 0 {
			if err := json.Unmarshal(env.Data, sortie); err != nil {
				return Erreur{
					CodeErreur: CodeInattendu,
					HTTP:       reponse.StatusCode,
					Lisible:    "le service de paiement a répondu dans un format inattendu",
					Technique:  "décodage: " + err.Error(),
				}
			}
		}
		return nil
	}

	code, message := "", ""
	if env.Err != nil {
		code, message = env.Err.Code, env.Err.Message
	}
	return traduire(reponse.StatusCode, code, message, brut)
}

// traduire range une erreur de GeniusPay dans notre vocabulaire. Les codes
// applicatifs priment sur le code HTTP: ils sont plus précis, et la
// documentation les associe explicitement.
func traduire(http_ int, code, message string, brut []byte) Erreur {
	// Le message vient du prestataire et peut citer ce qu'on lui a envoyé,
	// clés comprises: il passe par le même filtre que le corps brut. Ce
	// détail finit dans la table des intentions, donc le laisser passer
	// reviendrait à conserver une clé d'API en base.
	technique := expurger(strings.TrimSpace(message))
	if technique == "" {
		technique = expurger(string(brut))
	}
	if code != "" {
		technique = code + ": " + technique
	}
	if len(technique) > 400 {
		technique = technique[:400] + "…"
	}

	switch strings.ToUpper(strings.TrimSpace(code)) {
	case "MISSING_API_KEY", "INVALID_API_KEY":
		return Erreur{CodeIdentifiants, http_,
			"le paiement en ligne est mal configuré sur le serveur", technique}
	case "MERCHANT_INACTIVE":
		return Erreur{CodeCompte, http_,
			"le compte marchand est inactif chez le prestataire", technique}
	case "TRANSACTION_NOT_FOUND":
		return Erreur{CodeIntrouvable, http_,
			"ce paiement est introuvable chez le prestataire", technique}
	case "VALIDATION_ERROR":
		return Erreur{CodeParametre, http_,
			"le prestataire a refusé un élément de la demande", technique}
	case "PAYMENT_INIT_FAILED":
		return Erreur{CodeRefus, http_,
			"le prestataire n’a pas pu ouvrir le paiement", technique}
	case "COUNTRY_NOT_SUPPORTED":
		return Erreur{CodePays, http_,
			"ce pays n’est pas desservi par le prestataire", technique}
	}

	switch {
	case http_ == http.StatusUnauthorized, http_ == http.StatusForbidden:
		return Erreur{CodeIdentifiants, http_,
			"le paiement en ligne est mal configuré sur le serveur", technique}
	case http_ == http.StatusNotFound:
		return Erreur{CodeIntrouvable, http_,
			"ce paiement est introuvable chez le prestataire", technique}
	case http_ == http.StatusTooManyRequests:
		return Erreur{CodeInjoignable, http_,
			"le service de paiement est saturé, réessayez dans un instant", technique}
	case http_ >= 500:
		return Erreur{CodeInjoignable, http_,
			"le service de paiement est indisponible", technique}
	case http_ >= 400:
		return Erreur{CodeParametre, http_,
			"le prestataire a refusé un élément de la demande", technique}
	}
	return Erreur{CodeInattendu, http_,
		"le service de paiement a répondu dans un format inattendu", technique}
}

func estDelai(err error) bool {
	var net interface{ Timeout() bool }
	return errors.As(err, &net) && net.Timeout()
}

// expurger retire des traces techniques ce qui ne doit jamais y figurer.
// Les clés de GeniusPay se reconnaissent à leur préfixe, et une URL peut en
// transporter une si quelqu'un en met une en paramètre un jour.
func expurger(texte string) string {
	for _, prefixe := range []string{"pk_sandbox_", "pk_live_", "sk_sandbox_", "sk_live_", "whsec_"} {
		// On balaie avec un décalage, et jamais depuis le début: le
		// remplacement réinsère le préfixe (c'est voulu, il dit de quelle
		// clé il s'agit), donc repartir de zéro le retrouverait
		// indéfiniment. La première version de cette fonction bouclait
		// sans fin et figeait la requête sur toute erreur citant une clé.
		depart := 0
		for {
			index := strings.Index(texte[depart:], prefixe)
			if index < 0 {
				break
			}
			index += depart
			fin := index + len(prefixe)
			for fin < len(texte) && (isAlnum(texte[fin]) || texte[fin] == '-' || texte[fin] == '_') {
				fin++
			}
			remplacement := prefixe + "[masqué]"
			texte = texte[:index] + remplacement + texte[fin:]
			depart = index + len(remplacement)
		}
	}
	if len(texte) > 400 {
		texte = texte[:400] + "…"
	}
	return texte
}

func isAlnum(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}
