/*
Package jasmin parle à Jasmin SMS Gateway, et à lui seul.

Jasmin est une passerelle, pas un fournisseur : elle ne vend aucun crédit et
n'a aucun accès aux réseaux mobiles. Elle reçoit un message en HTTP et le
remet à un fournisseur SMPP qu'il faut avoir souscrit et déclaré dans sa
configuration. Une installation de Jasmin sans route SMPP répond `Error "No
route found"` à chaque envoi : c'est la panne la plus courante, et elle ne se
corrige pas ici mais chez le fournisseur.

Ce paquet est le seul endroit du backend qui connaît l'adresse et les
identifiants de Jasmin. Le reste du code — handlers, file, déclencheurs — ne
manipule que les types déclarés ici. Centraliser ainsi a une raison précise :
les identifiants d'envoi sont des identifiants de dépense, et un second chemin
d'appel serait un second endroit où les oublier dans un journal.

Faits vérifiés dans la documentation officielle (docs.jasminsms.com), et non
supposés :

  - l'API HTTP écoute sur 1401 ; la console jCli sur 8990 ; le serveur SMPP
    sur 2775 ;
  - l'envoi est `POST` ou `GET` sur `/send`, avec `username`, `password`,
    `to`, `content` ; les autres paramètres sont facultatifs ;
  - un succès rend `Success "<identifiant>"` en HTTP 200 ;
  - un échec rend `Error "<motif>"` avec un code HTTP qui dit lequel :
    400 paramètre, 403 authentification ou facturation, 412 aucune route,
    500 panne de la passerelle ;
  - il n'existe aucun point de santé ; `/metrics` sert de sonde.
*/
package jasmin

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

/*
 * Les six issues d'un envoi, nommées.
 *
 * Elles ne sont pas décoratives : chacune appelle un geste différent, et
 * c'est tout l'intérêt de les distinguer au lieu de rendre « échec ».
 * `CodeIdentifiants` se corrige dans les variables du service,
 * `CodeAucuneRoute` chez le fournisseur SMPP, `CodeDelai` ne se corrige pas
 * du tout et se réessaie. Le code est rendu tel quel au back-office, qui
 * s'en sert pour écrire la phrase à lire.
 */
const (
	CodeSucces       = "succes"
	CodeParametre    = "parametre-invalide"
	CodeIdentifiants = "identifiants-invalides"
	CodeAucuneRoute  = "aucune-route"
	CodeCredit       = "credit-insuffisant"
	CodeFournisseur  = "fournisseur-indisponible"
	CodeDelai        = "delai-depasse"
	CodeInjoignable  = "passerelle-injoignable"
	CodeNonConfigure = "non-configure"
	CodeRefus        = "envoi-refuse"
)

// ErreurNumero signale une saisie que l'on refuse d'envoyer.
type ErreurNumero struct{ Motif string }

func (e ErreurNumero) Error() string { return e.Motif }

// Code rend le code stable associé, pour que l'appelant n'ait pas à
// distinguer les types d'erreur à la main.
func (e ErreurNumero) Code() string { return CodeParametre }

// ErreurContenu signale un message que l'on refuse d'envoyer.
type ErreurContenu struct{ Motif string }

func (e ErreurContenu) Error() string { return e.Motif }
func (e ErreurContenu) Code() string  { return CodeParametre }

/*
 * ErreurJasmin est une réponse de la passerelle que l'on a su lire.
 *
 * Deux champs, et la distinction entre les deux est le cœur de la sécurité de
 * ce paquet :
 *
 *   - `Lisible` part vers le back-office. Il ne contient jamais ni
 *     identifiant, ni adresse interne, ni numéro complet.
 *   - `Technique` reste au serveur : journal et colonne `error_detail`. Il
 *     porte la réponse de Jasmin, déjà expurgée de l'identifiant que celle-ci
 *     recopie dans ses messages d'authentification.
 */
type ErreurJasmin struct {
	CodeErreur string
	HTTP       int
	Lisible    string
	Technique  string
}

func (e ErreurJasmin) Error() string { return e.Lisible }
func (e ErreurJasmin) Code() string  { return e.CodeErreur }

// CodeDe rend le code stable d'une erreur, quelle qu'en soit la forme.
func CodeDe(err error) string {
	if err == nil {
		return CodeSucces
	}
	var porteur interface{ Code() string }
	if errors.As(err, &porteur) {
		return porteur.Code()
	}
	return CodeFournisseur
}

/*
 * Configuration — tout vient de l'environnement, rien du code.
 *
 * Aucune valeur par défaut ne porte de secret, et l'absence d'identifiant
 * n'est pas traitée comme une panne mais comme un service non souscrit :
 * `Active()` rend faux, la boutique l'annonce à l'écran et rien n'est
 * envoyé. Une boutique qui n'a pas de Jasmin ne doit pas voir sa file se
 * remplir de messages qui ne partiront jamais.
 */
type Configuration struct {
	// URL de base de l'API HTTP de Jasmin, réseau privé compris :
	// « http://jasmin.railway.internal:1401 ». Jamais exposée au frontend.
	URL string
	// Identifiants de l'utilisateur Jasmin créé en jCli (`user -a`). Ce ne
	// sont pas les identifiants jCli, et ce ne sont pas non plus ceux du
	// fournisseur SMPP : trois jeux distincts, que l'on confond souvent.
	Utilisateur string
	MotDePasse  string
	// Expéditeur affiché sur le téléphone. Les alphanumériques (« ROSERA »)
	// ne sont pas acceptés partout et doivent être déclarés chez l'opérateur;
	// vide, l'expéditeur est celui que le fournisseur impose.
	Expediteur string
	// Indicatif du pays par défaut, sans « + », pour les numéros saisis en
	// forme nationale.
	PaysParDefaut string
	// GarderZeroNational: voir Normaliser. Faux par défaut.
	GarderZeroNational bool
	// MaxSegments borne la dépense d'un message. Jasmin refuse au-delà de
	// son `long_content_max_parts`, 5 par défaut.
	MaxSegments int
	// ModeTest fait tout sauf appeler Jasmin: validation, normalisation,
	// comptage, enregistrement. Le message est rangé en « simulé ». C'est le
	// mode d'un poste de développement, et le mode par défaut tant que les
	// identifiants manquent.
	ModeTest bool
	// Delai borne un appel. Au-delà, l'issue est inconnue: le message est
	// peut-être parti.
	Delai time.Duration
	// MaxEssais borne l'acharnement sur les pannes passagères.
	MaxEssais int
	// URLAccuse reçoit les accusés de réception de Jasmin (`dlr-url`). Vide,
	// aucun accusé n'est demandé et les messages restent « envoyés » sans
	// jamais passer « livrés ».
	URLAccuse string
}

// Valeurs de repli. Aucune n'est un secret.
const (
	URLParDefaut        = "http://127.0.0.1:1401"
	DelaiParDefaut      = 12 * time.Second
	MaxEssaisParDefaut  = 3
	MaxSegmentsParOmiss = 4
)

/*
 * ConfigurationDepuisEnv lit les variables du service.
 *
 * Les noms sont préfixés `JASMIN_` pour ce qui est propre à la passerelle, et
 * `SMS_` pour ce qui relève de la politique d'envoi de la boutique. La
 * distinction compte le jour où Jasmin est remplacé: les `SMS_` restent.
 */
func ConfigurationDepuisEnv() Configuration {
	config := Configuration{
		URL:                strings.TrimRight(env("JASMIN_HTTP_URL", URLParDefaut), "/"),
		Utilisateur:        env("JASMIN_HTTP_USER", ""),
		MotDePasse:         os.Getenv("JASMIN_HTTP_PASSWORD"),
		Expediteur:         env("SMS_SENDER_ID", ""),
		PaysParDefaut:      env("SMS_DEFAULT_COUNTRY_CODE", ""),
		GarderZeroNational: env("SMS_KEEP_NATIONAL_ZERO", "") == "true",
		MaxSegments:        entier("SMS_MAX_SEGMENTS", MaxSegmentsParOmiss),
		Delai:              time.Duration(entier("JASMIN_TIMEOUT_SECONDS", 12)) * time.Second,
		MaxEssais:          entier("SMS_MAX_ATTEMPTS", MaxEssaisParDefaut),
		URLAccuse:          env("JASMIN_DLR_URL", ""),
	}
	if config.Delai <= 0 {
		config.Delai = DelaiParDefaut
	}
	// Le mode test est explicite, ou implicite faute d'identifiants. La
	// seconde moitié évite le pire des cas: un poste de développement qui
	// croit simuler et facture de vrais SMS, ou l'inverse.
	config.ModeTest = env("SMS_TEST_MODE", "") == "true" ||
		strings.TrimSpace(config.Utilisateur) == "" ||
		strings.TrimSpace(config.MotDePasse) == ""
	return config
}

// Active dit si la boutique a de quoi parler à Jasmin pour de vrai.
func (c Configuration) Active() bool {
	return strings.TrimSpace(c.URL) != "" &&
		strings.TrimSpace(c.Utilisateur) != "" &&
		strings.TrimSpace(c.MotDePasse) != ""
}

/*
 * Client appelle Jasmin.
 *
 * Il ne touche ni à la base ni à la file: c'est `journal.go` qui enregistre.
 * Séparer les deux permet au diagnostic de jouer un envoi sans laisser de
 * trace de message, et aux tests de vérifier le client sans base.
 */
type Client struct {
	config Configuration
	http   *http.Client
}

func Nouveau(config Configuration) *Client {
	delai := config.Delai
	if delai <= 0 {
		delai = DelaiParDefaut
	}
	return &Client{
		config: config,
		// Pas de redirection suivie: une passerelle qui redirige l'envoi
		// n'est pas la passerelle attendue, et suivre la redirection
		// posterait les identifiants ailleurs.
		http: &http.Client{
			Timeout: delai,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

// Configuration rend la configuration portée, pour que l'appelant lise les
// bornes (segments, pays, mode test) sans relire l'environnement.
func (c *Client) Configuration() Configuration { return c.config }

// Envoi décrit ce qui part.
type Envoi struct {
	Destinataire Numero
	Contenu      string
	// Reference est l'identifiant interne du message. Il n'est pas transmis
	// à Jasmin — l'API n'a pas de champ pour cela — mais sert à relier
	// l'accusé de réception, que Jasmin renvoie avec son propre identifiant.
	Reference string
}

// Resultat est ce que l'on sait après un envoi accepté.
type Resultat struct {
	// IdentifiantDistant est le « message id » rendu par Jasmin. C'est la
	// seule prise que l'on ait pour rapprocher un accusé de réception.
	IdentifiantDistant string
	// Simule dit que rien n'est parti: mode test.
	Simule bool
	// DureeMs sert au diagnostic.
	DureeMs int64
}

/*
 * Envoyer remet un message à Jasmin, en réessayant ce qui mérite de l'être.
 *
 * Trois règles de reprise, et chacune évite un dégât précis :
 *
 *  1. On ne réessaie que les pannes passagères — passerelle injoignable,
 *     erreur 500. Réessayer un mot de passe refusé ou un numéro mal formé ne
 *     fait que répéter l'échec en trois fois plus de temps.
 *
 *  2. On ne réessaie JAMAIS après un délai dépassé. L'issue est inconnue:
 *     Jasmin a peut-être accepté et facturé le message, et le réessai
 *     enverrait un second SMS à la même personne. Entre un doublon et un
 *     message manquant signalé comme tel, le second se rattrape, pas le
 *     premier.
 *
 *  3. Les reprises sont espacées, et bornées par le contexte de l'appelant:
 *     une requête d'administration ne doit pas rester ouverte une minute.
 */
func (c *Client) Envoyer(ctx context.Context, envoi Envoi) (Resultat, error) {
	debut := time.Now()
	if envoi.Destinataire.E164 == "" {
		return Resultat{}, ErreurNumero{Motif: "le destinataire n’a pas été normalisé"}
	}
	if err := VerifierContenu(envoi.Contenu, c.config.MaxSegments); err != nil {
		return Resultat{}, err
	}

	if c.config.ModeTest {
		// Rien ne part, et c'est dit. Rendre un faux identifiant qui
		// ressemble à celui de Jasmin aurait laissé croire à un envoi réel
		// dans la liste du back-office.
		return Resultat{Simule: true, DureeMs: time.Since(debut).Milliseconds()}, nil
	}
	if !c.config.Active() {
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeNonConfigure,
			Lisible:    "aucune passerelle SMS n’est configurée sur le serveur",
			Technique:  "JASMIN_HTTP_URL, JASMIN_HTTP_USER ou JASMIN_HTTP_PASSWORD manquante",
		}
	}

	essais := c.config.MaxEssais
	if essais < 1 {
		essais = 1
	}
	var derniere error
	for essai := 1; essai <= essais; essai++ {
		resultat, err := c.appeler(ctx, envoi)
		if err == nil {
			resultat.DureeMs = time.Since(debut).Milliseconds()
			return resultat, nil
		}
		derniere = err
		if !reessayable(err) || essai == essais {
			break
		}
		attente := time.Duration(essai) * 400 * time.Millisecond
		select {
		case <-ctx.Done():
			return Resultat{}, ErreurJasmin{
				CodeErreur: CodeDelai,
				Lisible:    "la passerelle SMS n’a pas répondu dans le temps imparti",
				Technique:  ctx.Err().Error(),
			}
		case <-time.After(attente):
		}
	}
	return Resultat{}, derniere
}

// reessayable dit si insister a une chance de changer l'issue.
func reessayable(err error) bool {
	switch CodeDe(err) {
	case CodeInjoignable, CodeFournisseur:
		return true
	default:
		// CodeDelai compris: voir la règle 2 d'Envoyer.
		return false
	}
}

/*
 * appeler fait un aller-retour, et un seul.
 *
 * Les paramètres partent en corps de formulaire, jamais en chaîne de requête,
 * bien que Jasmin accepte les deux. La raison est le mot de passe: une URL
 * est écrite dans le journal d'accès HTTP de Jasmin (`http-access.log`), dans
 * les traces de tout intermédiaire et dans l'historique de n'importe quel
 * outil de capture. Un corps POST ne l'est pas.
 */
func (c *Client) appeler(ctx context.Context, envoi Envoi) (Resultat, error) {
	champs := url.Values{}
	champs.Set("username", c.config.Utilisateur)
	champs.Set("password", c.config.MotDePasse)
	champs.Set("to", envoi.Destinataire.E164)
	champs.Set("content", envoi.Contenu)
	if expediteur := strings.TrimSpace(c.config.Expediteur); expediteur != "" {
		champs.Set("from", expediteur)
	}
	if _, unicode := Segments(envoi.Contenu); unicode {
		// coding=8 est UCS-2. Sans lui, un message accentué arrive tronqué
		// ou en caractères de remplacement sur le téléphone.
		champs.Set("coding", "8")
	}
	if accuse := strings.TrimSpace(c.config.URLAccuse); accuse != "" {
		champs.Set("dlr", "yes")
		champs.Set("dlr-url", accuse)
		// Niveau 3: l'accusé du centre SMS *et* celui du terminal. C'est le
		// second qui dit que le téléphone a reçu; le premier dit seulement
		// que l'opérateur a pris le message.
		champs.Set("dlr-level", "3")
		champs.Set("dlr-method", "POST")
	}

	requete, err := http.NewRequestWithContext(ctx, http.MethodPost,
		c.config.URL+"/send", strings.NewReader(champs.Encode()))
	if err != nil {
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeParametre,
			Lisible:    "la requête d’envoi n’a pas pu être construite",
			Technique:  err.Error(),
		}
	}
	requete.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	reponse, err := c.http.Do(requete)
	if err != nil {
		return Resultat{}, erreurReseau(err)
	}
	defer reponse.Body.Close()
	// Borné: une passerelle en panne peut répondre une page entière, et la
	// lire en mémoire serait un levier de déni de service.
	corps, _ := io.ReadAll(io.LimitReader(reponse.Body, 4<<10))
	return interpreter(reponse.StatusCode, strings.TrimSpace(string(corps)))
}

func erreurReseau(err error) error {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return ErreurJasmin{
			CodeErreur: CodeDelai,
			Lisible:    "la passerelle SMS n’a pas répondu dans le temps imparti; l’envoi est incertain",
			Technique:  err.Error(),
		}
	}
	var expire net.Error
	if errors.As(err, &expire) && expire.Timeout() {
		return ErreurJasmin{
			CodeErreur: CodeDelai,
			Lisible:    "la passerelle SMS n’a pas répondu dans le temps imparti; l’envoi est incertain",
			Technique:  err.Error(),
		}
	}
	return ErreurJasmin{
		CodeErreur: CodeInjoignable,
		Lisible:    "la passerelle SMS est injoignable",
		// L'adresse interne figure dans l'erreur réseau. Elle reste au
		// serveur: c'est une information de topologie.
		Technique: err.Error(),
	}
}

/*
 * interpreter traduit la réponse de Jasmin.
 *
 * Les correspondances viennent de la table d'erreurs documentée, pas d'une
 * supposition. Le code HTTP est la clé principale, le corps précise. Un code
 * inconnu est traité comme une panne du fournisseur plutôt que comme un
 * succès: se tromper dans ce sens fait réessayer un message, se tromper dans
 * l'autre fait croire qu'un message est parti.
 */
func interpreter(code int, corps string) (Resultat, error) {
	expurge := expurger(corps)

	if code == http.StatusOK && strings.HasPrefix(corps, "Success") {
		identifiant := strings.Trim(strings.TrimSpace(strings.TrimPrefix(corps, "Success")), `"`)
		if identifiant == "" {
			return Resultat{}, ErreurJasmin{
				CodeErreur: CodeFournisseur,
				HTTP:       code,
				Lisible:    "la passerelle a accepté le message sans donner d’identifiant",
				Technique:  expurge,
			}
		}
		return Resultat{IdentifiantDistant: identifiant}, nil
	}

	switch code {
	case http.StatusBadRequest:
		// La documentation annonce 403 pour un refus d'authentification, mais
		// Jasmin 0.11.0 répond en réalité 400 « Argument [password] has an
		// invalid value » quand le mot de passe est faux — vérifié contre une
		// passerelle réelle. Sans ce cas, le back-office enverrait chercher un
		// paramètre d'envoi fautif alors que ce sont les identifiants du
		// serveur qu'il faut corriger. Le 403 reste traité plus bas : les deux
		// formes existent selon la version.
		if contientArgument(corps, "password") || contientArgument(corps, "username") {
			return Resultat{}, ErreurJasmin{
				CodeErreur: CodeIdentifiants,
				HTTP:       code,
				Lisible:    "la passerelle SMS a refusé les identifiants du serveur",
				Technique:  expurge,
			}
		}
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeParametre,
			HTTP:       code,
			Lisible:    "la passerelle a refusé un paramètre de l’envoi",
			Technique:  expurge,
		}
	case http.StatusForbidden:
		// 403 recouvre deux causes très différentes, et les confondre
		// enverrait chercher un mot de passe là où il manque du crédit.
		if strings.Contains(corps, "Cannot charge submit_sm") {
			return Resultat{}, ErreurJasmin{
				CodeErreur: CodeCredit,
				HTTP:       code,
				Lisible:    "le compte SMS n’a plus assez de crédit chez le fournisseur",
				Technique:  expurge,
			}
		}
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeIdentifiants,
			HTTP:       code,
			Lisible:    "la passerelle SMS a refusé les identifiants du serveur",
			Technique:  expurge,
		}
	case http.StatusPreconditionFailed:
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeAucuneRoute,
			HTTP:       code,
			Lisible: "aucune route SMS ne dessert ce numéro; " +
				"un fournisseur SMPP doit être branché à la passerelle",
			Technique: expurge,
		}
	case http.StatusInternalServerError, http.StatusBadGateway,
		http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeFournisseur,
			HTTP:       code,
			Lisible:    "la passerelle SMS est en panne; le message n’est pas parti",
			Technique:  expurge,
		}
	default:
		return Resultat{}, ErreurJasmin{
			CodeErreur: CodeFournisseur,
			HTTP:       code,
			Lisible:    fmt.Sprintf("la passerelle SMS a répondu de façon inattendue (HTTP %d)", code),
			Technique:  expurge,
		}
	}
}

/*
 * expurger retire de la réponse ce qui ne doit jamais être conservé.
 *
 * Jasmin recopie l'identifiant dans ses messages d'authentification:
 * `Error "Authentication failure for username:rosera-prod"`. Cette réponse
 * est écrite dans le journal et rangée en base dans `error_detail`, où elle
 * livrerait la moitié du couple d'identification à qui lit la base ou les
 * traces.
 */
// contientArgument dit si Jasmin se plaint nommément d'un argument donné.
// Ses messages prennent deux formes — « Argument [password] has an invalid
// value: [...] » et « Mandatory argument [to] is not found. » — et le nom y
// est toujours entre crochets, ce qui évite de confondre une plainte sur
// l'argument « password » avec un mot de passe qui contiendrait ce mot.
func contientArgument(corps, nom string) bool {
	return strings.Contains(strings.ToLower(corps), "["+strings.ToLower(nom)+"]")
}

func expurger(corps string) string {
	expurge := corps
	// Jasmin renvoie la valeur fautive entre crochets, juste après le nom de
	// l'argument : « Argument [password] has an invalid value: [secret]. »
	// Ce détail est rangé en base avec le message, donc le laisser passer
	// reviendrait à conserver le mot de passe en clair. Vérifié contre une
	// passerelle réelle : c'est bien la réponse à un mot de passe faux.
	for _, nom := range []string{"password", "username"} {
		debut := strings.Index(strings.ToLower(expurge), "["+nom+"]")
		if debut < 0 {
			continue
		}
		suite := expurge[debut+len(nom)+2:]
		ouvrante := strings.Index(suite, "[")
		if ouvrante < 0 {
			continue
		}
		fermante := strings.Index(suite[ouvrante:], "]")
		if fermante < 0 {
			continue
		}
		expurge = expurge[:debut+len(nom)+2] + suite[:ouvrante+1] + "masqué" +
			suite[ouvrante+fermante:]
	}
	for _, marqueur := range []string{"username:", "password:", "password="} {
		if index := strings.Index(strings.ToLower(expurge), marqueur); index >= 0 {
			expurge = expurge[:index+len(marqueur)] + "[masqué]\""
		}
	}
	if len(expurge) > 300 {
		expurge = expurge[:300] + "…"
	}
	return expurge
}

/*
 * Sonder dit si la passerelle répond, sans envoyer de message.
 *
 * Jasmin ne documente aucun point de santé. Deux routes servent de sonde, et
 * elles ne disent pas la même chose :
 *
 *   - `/metrics` répond sans identifiant: il prouve que le processus est
 *     vivant et joignable, rien de plus;
 *   - `/balance` exige les identifiants: il prouve en plus qu'ils sont bons.
 *
 * Les deux sont tentées dans cet ordre, pour que l'écran distingue « la
 * passerelle est éteinte » de « la passerelle tourne mais refuse notre mot de
 * passe ». Sans cette distinction, les deux pannes se présentent de la même
 * façon et se cherchent au mauvais endroit.
 */
type Sonde struct {
	Joignable      bool    `json:"joignable"`
	Authentifiee   bool    `json:"authentifiee"`
	Solde          float64 `json:"solde,omitempty"`
	SoldeConnu     bool    `json:"soldeConnu"`
	Code           string  `json:"code"`
	Message        string  `json:"message"`
	DureeMs        int64   `json:"dureeMs"`
	ModeTestActif  bool    `json:"modeTest"`
	ConfigComplete bool    `json:"configure"`
}

func (c *Client) Sonder(ctx context.Context) Sonde {
	debut := time.Now()
	sonde := Sonde{
		ModeTestActif:  c.config.ModeTest,
		ConfigComplete: c.config.Active(),
	}
	defer func() { sonde.DureeMs = time.Since(debut).Milliseconds() }()

	if strings.TrimSpace(c.config.URL) == "" {
		sonde.Code = CodeNonConfigure
		sonde.Message = "aucune adresse de passerelle n’est configurée sur le serveur"
		return sonde
	}

	requete, err := http.NewRequestWithContext(ctx, http.MethodGet, c.config.URL+"/metrics", nil)
	if err != nil {
		sonde.Code = CodeInjoignable
		sonde.Message = "l’adresse de la passerelle est invalide"
		return sonde
	}
	reponse, err := c.http.Do(requete)
	if err != nil {
		sonde.Code = CodeDe(erreurReseau(err))
		sonde.Message = "la passerelle SMS ne répond pas"
		return sonde
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(reponse.Body, 64<<10))
	reponse.Body.Close()
	if reponse.StatusCode >= 500 {
		sonde.Code = CodeFournisseur
		sonde.Message = "la passerelle SMS répond en erreur"
		return sonde
	}
	sonde.Joignable = true
	sonde.Code = CodeSucces
	sonde.Message = "la passerelle répond"

	if !c.config.Active() {
		sonde.Code = CodeNonConfigure
		sonde.Message = "la passerelle répond, mais aucun identifiant n’est configuré sur le serveur"
		return sonde
	}
	c.sonderSolde(ctx, &sonde)
	return sonde
}

func (c *Client) sonderSolde(ctx context.Context, sonde *Sonde) {
	champs := url.Values{}
	champs.Set("username", c.config.Utilisateur)
	champs.Set("password", c.config.MotDePasse)
	requete, err := http.NewRequestWithContext(ctx, http.MethodPost,
		c.config.URL+"/balance", strings.NewReader(champs.Encode()))
	if err != nil {
		return
	}
	requete.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	reponse, err := c.http.Do(requete)
	if err != nil {
		sonde.Code = CodeDe(erreurReseau(err))
		sonde.Message = "la passerelle ne répond plus en cours de vérification"
		return
	}
	defer reponse.Body.Close()
	corps, _ := io.ReadAll(io.LimitReader(reponse.Body, 4<<10))

	if reponse.StatusCode == http.StatusForbidden {
		sonde.Code = CodeIdentifiants
		sonde.Message = "la passerelle répond, mais elle refuse les identifiants du serveur"
		return
	}
	if reponse.StatusCode == http.StatusMethodNotAllowed {
		// Jasmin 0.11.0 n'accepte POST que sur /send : /balance et /rate sont
		// en lecture seule. Or on refuse d'interroger /balance en GET, car les
		// identifiants partiraient alors dans l'URL et Jasmin les écrirait en
		// clair dans son propre http-accesslog.log — vérifié. On reste donc
		// sans preuve d'authentification, et il faut le dire plutôt que de
		// déclarer une panne : l'envoi, lui, fonctionne. Les identifiants
		// faux se révèlent au premier envoi, qui ne fuite rien.
		sonde.Message = "la passerelle répond; les identifiants ne seront " +
			"vérifiés qu’au premier envoi"
		return
	}
	if reponse.StatusCode != http.StatusOK {
		sonde.Code = CodeFournisseur
		sonde.Message = "la passerelle répond, mais la vérification du compte a échoué"
		return
	}
	sonde.Authentifiee = true
	sonde.Message = "la passerelle répond et accepte les identifiants"
	// Le solde est un nombre à virgule dans un petit JSON. Le lire à la main
	// évite d'imposer une structure à une réponse dont la forme peut varier
	// d'une version à l'autre; son absence n'est pas une panne.
	if valeur, ok := extraireSolde(string(corps)); ok {
		sonde.Solde, sonde.SoldeConnu = valeur, true
	}
}

func extraireSolde(corps string) (float64, bool) {
	index := strings.Index(corps, `"balance"`)
	if index < 0 {
		return 0, false
	}
	reste := corps[index+len(`"balance"`):]
	reste = strings.TrimLeft(reste, " :\t")
	fin := strings.IndexAny(reste, ",}")
	if fin < 0 {
		fin = len(reste)
	}
	valeur, err := strconv.ParseFloat(strings.TrimSpace(strings.Trim(reste[:fin], `"`)), 64)
	if err != nil {
		return 0, false
	}
	return valeur, true
}

func env(cle, repli string) string {
	if valeur := strings.TrimSpace(os.Getenv(cle)); valeur != "" {
		return valeur
	}
	return repli
}

func entier(cle string, repli int) int {
	valeur, err := strconv.Atoi(strings.TrimSpace(os.Getenv(cle)))
	if err != nil || valeur <= 0 {
		return repli
	}
	return valeur
}
