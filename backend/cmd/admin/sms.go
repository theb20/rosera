package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/jasmin"
)

/*
 * Les routes SMS du back-office.
 *
 * Toutes exigent une session administrateur, et aucune n'a d'équivalent
 * public. C'est la règle la plus importante du fichier: une route publique
 * d'envoi de SMS, même protégée par une clé, est une facture ouverte à qui la
 * trouve. Il n'y en a pas, et `authz.Exiger` est appelé en premier dans
 * chaque handler — avant la lecture du corps, pour qu'une requête anonyme ne
 * fasse même pas travailler le serveur.
 *
 * La section d'autorisation est « sms », distincte de « notifications » : voir
 * internal/authz/admin.go. Un `lecteur` ne peut donc que consulter la liste —
 * `authz.Exiger` refuse toute méthode autre que GET pour ce rôle, sans que ce
 * fichier ait à s'en occuper.
 *
 * Ce que le frontend ne reçoit jamais: l'adresse de la passerelle, ses
 * identifiants, le contenu des variables d'environnement, et la réponse brute
 * de Jasmin. L'écran reçoit un code d'erreur stable et une phrase lisible;
 * le reste reste au serveur, dans le journal et dans `error_detail`.
 */

/*
 * Un seul envoi à la fois pour tout le service.
 *
 * Le verrou n'est pas là pour la cohérence des données — SQLite s'en charge —
 * mais pour borner la dépense. Dix requêtes d'envoi simultanées passeraient
 * toutes le contrôle de cadence avant que la première ait écrit sa ligne, et
 * la borne « trois messages par numéro » ne vaudrait plus rien. C'est le cas
 * classique du double clic, et celui d'un script qui s'emballe.
 *
 * Sérialiser les envois coûte peu: un appel à Jasmin prend quelques dizaines
 * de millisecondes, et un back-office n'envoie pas en masse depuis ce
 * formulaire.
 */
var verrouEnvoi sync.Mutex

// smsClient construit le client à chaque requête plutôt qu'une fois pour
// toutes: les variables d'environnement d'un service Railway changent au
// redémarrage, et un client mis en cache garderait une configuration périmée
// sans que rien ne le signale.
func smsClient() *jasmin.Client {
	return jasmin.Nouveau(jasmin.ConfigurationDepuisEnv())
}

/* ------------------------------------------------------------------ */
/* GET /v1/admin/sms/status                                            */
/* ------------------------------------------------------------------ */

type smsStatutReponse struct {
	Sonde         jasmin.Sonde        `json:"sonde"`
	ModeTest      bool                `json:"modeTest"`
	Configure     bool                `json:"configure"`
	PaysParDefaut string              `json:"paysParDefaut"`
	Expediteur    string              `json:"expediteur"`
	MaxSegments   int                 `json:"maxSegments"`
	Declencheurs  []smsDeclencheurVue `json:"declencheurs"`
	Cadence       smsCadenceVue       `json:"cadence"`
	StatutsConnus []string            `json:"statutsConnus"`
}

type smsDeclencheurVue struct {
	Cle          string `json:"cle"`
	Libelle      string `json:"libelle"`
	Gabarit      string `json:"gabarit"`
	Actif        bool   `json:"actif"`
	Consentement string `json:"consentement"`
}

type smsCadenceVue struct {
	ParNumero        int `json:"parNumero"`
	ParNumeroMinutes int `json:"parNumeroMinutes"`
	Global           int `json:"global"`
	GlobalMinutes    int `json:"globalMinutes"`
}

/*
 * L'état de la passerelle.
 *
 * La sonde parle au réseau: elle est donc la seule route SMS qui puisse
 * mettre une seconde à répondre, et l'écran l'annonce comme telle. Elle
 * n'envoie aucun message et ne coûte rien.
 *
 * `Expediteur` est rendu parce que ce n'est pas un secret: il s'affiche sur
 * le téléphone de la cliente. Les identifiants, eux, ne figurent nulle part
 * dans cette réponse — pas même sous forme masquée, qui aurait livré leur
 * longueur.
 */
func smsStatusHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		client := smsClient()
		config := client.Configuration()
		cadence := jasmin.CadenceParDefaut()

		declencheurs := make([]smsDeclencheurVue, 0)
		for _, declencheur := range jasmin.Declencheurs() {
			declencheurs = append(declencheurs, smsDeclencheurVue{
				Cle:          declencheur.Cle,
				Libelle:      declencheur.Libelle,
				Gabarit:      declencheur.Gabarit,
				Actif:        declencheur.Actif,
				Consentement: declencheur.Consentement,
			})
		}

		httpx.JSON(w, http.StatusOK, smsStatutReponse{
			Sonde:         client.Sonder(r.Context()),
			ModeTest:      config.ModeTest,
			Configure:     config.Active(),
			PaysParDefaut: config.PaysParDefaut,
			Expediteur:    config.Expediteur,
			MaxSegments:   config.MaxSegments,
			Declencheurs:  declencheurs,
			Cadence: smsCadenceVue{
				ParNumero:        cadence.ParNumero,
				ParNumeroMinutes: int(cadence.ParNumeroF.Minutes()),
				Global:           cadence.Global,
				GlobalMinutes:    int(cadence.GlobalF.Minutes()),
			},
			StatutsConnus: jasmin.StatutsConnus(),
		})
	}
}

/* ------------------------------------------------------------------ */
/* GET /v1/admin/sms/messages                                          */
/* ------------------------------------------------------------------ */

/*
 * La liste, paginée et filtrée en SQL.
 *
 * Un filtre inconnu est refusé et non ignoré. Ignoré, une faute de frappe
 * dans `statut` rendrait la liste entière en laissant croire qu'elle est
 * filtrée — et c'est ainsi qu'on conclut à tort que tout est parti.
 */
func smsMessagesHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		filtre := jasmin.Filtre{Limite: 25}
		requete := r.URL.Query()

		if valeur := strings.TrimSpace(requete.Get("statut")); valeur != "" {
			if !jasmin.StatutConnu(valeur) {
				httpx.Error(w, http.StatusBadRequest, "statut de filtre inconnu")
				return
			}
			filtre.Statut = valeur
		}
		if valeur := strings.TrimSpace(requete.Get("nature")); valeur != "" {
			switch valeur {
			case jasmin.NatureManuel, jasmin.NatureTest, jasmin.NatureAutomatique:
				filtre.Nature = valeur
			default:
				httpx.Error(w, http.StatusBadRequest, "nature de filtre inconnue")
				return
			}
		}
		if valeur := requete.Get("limit"); valeur != "" {
			nombre, err := strconv.Atoi(valeur)
			if err != nil || nombre < 1 || nombre > 100 {
				httpx.Error(w, http.StatusBadRequest, "limit must be between 1 and 100")
				return
			}
			filtre.Limite = nombre
		}
		if valeur := requete.Get("offset"); valeur != "" {
			nombre, err := strconv.Atoi(valeur)
			if err != nil || nombre < 0 {
				httpx.Error(w, http.StatusBadRequest, "offset must be non-negative")
				return
			}
			filtre.Decalage = nombre
		}
		// La recherche est bornée: une chaîne de dix mille caractères ne
		// trouverait rien et ferait balayer la table pour le prouver.
		recherche := strings.TrimSpace(requete.Get("q"))
		if len(recherche) > 120 {
			httpx.Error(w, http.StatusBadRequest, "la recherche est trop longue")
			return
		}
		filtre.Recherche = recherche

		page, err := jasmin.Lister(r.Context(), db, filtre)
		if err != nil {
			log.Printf("list sms messages: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le registre des SMS n’a pas pu être lu")
			return
		}
		httpx.JSON(w, http.StatusOK, page)
	}
}

/* ------------------------------------------------------------------ */
/* GET /v1/admin/sms/messages/{id}                                     */
/* ------------------------------------------------------------------ */

func smsMessageHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		message, err := jasmin.Relire(r.Context(), db, r.PathValue("id"))
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "aucun SMS sous cet identifiant")
			return
		}
		if err != nil {
			log.Printf("read sms message: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le SMS n’a pas pu être lu")
			return
		}
		httpx.JSON(w, http.StatusOK, message)
	}
}

/* ------------------------------------------------------------------ */
/* GET /v1/admin/sms/stats                                             */
/* ------------------------------------------------------------------ */

func smsStatsHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		stats, err := jasmin.Statistiser(r.Context(), db)
		if err != nil {
			log.Printf("compute sms statistics: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "les statistiques SMS n’ont pas pu être calculées")
			return
		}
		httpx.JSON(w, http.StatusOK, stats)
	}
}

/* ------------------------------------------------------------------ */
/* POST /v1/admin/sms/send et /v1/admin/sms/test                       */
/* ------------------------------------------------------------------ */

type smsEnvoiSaisie struct {
	Destinataire string `json:"destinataire"`
	Contenu      string `json:"contenu"`
	// Confirme est la confirmation d'un envoi inhabituel: plusieurs segments.
	// Elle ne protège de rien techniquement — l'écran pourrait la poser
	// toujours vraie — mais elle oblige le formulaire à montrer le coût avant
	// de l'engager, et c'est ce que le serveur peut exiger de mieux.
	Confirme bool `json:"confirme"`
}

type smsEnvoiReponse struct {
	Message jasmin.Message `json:"message"`
	// Code est le code stable de l'issue: `succes` ou l'un des codes
	// d'erreur. L'écran s'en sert pour écrire la phrase à lire, plutôt que
	// d'interpréter un texte libre.
	Code    string `json:"code"`
	Lisible string `json:"lisible"`
}

// smsSendHandler envoie à un numéro saisi.
func smsSendHandler(db *database.DB) http.HandlerFunc {
	return smsEnvoyer(db, jasmin.NatureManuel)
}

/*
 * smsTestHandler envoie un message d'essai.
 *
 * Il emprunte exactement le même chemin que l'envoi réel — même validation,
 * même client, même registre — et ne s'en distingue que par la nature
 * enregistrée. Un test qui n'emprunterait pas la même route ne prouverait
 * rien sur l'envoi, et c'est pourtant précisément ce qu'on lui demande de
 * prouver.
 *
 * Le contenu est imposé: un bouton « tester » ne doit pas devenir un second
 * formulaire d'envoi libre qui contournerait la confirmation du coût.
 */
func smsTestHandler(db *database.DB) http.HandlerFunc {
	return smsEnvoyer(db, jasmin.NatureTest)
}

const contenuTest = "ROSERA: test de la passerelle SMS. Aucune action requise."

func smsEnvoyer(db *database.DB, nature string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		session, ok := authz.Exiger(w, r)
		if !ok {
			return
		}

		// Corps borné: un formulaire d'envoi n'a aucune raison de peser plus
		// de quelques kilo-octets, et accepter davantage serait offrir un
		// levier de saturation mémoire à toute session compromise.
		var saisie smsEnvoiSaisie
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&saisie); err != nil {
			httpx.Error(w, http.StatusBadRequest, "requête d’envoi illisible")
			return
		}

		client := smsClient()
		config := client.Configuration()

		numero, err := jasmin.Normaliser(saisie.Destinataire, config.PaysParDefaut, config.GarderZeroNational)
		if err != nil {
			var refus jasmin.ErreurNumero
			if errors.As(err, &refus) {
				httpx.Error(w, http.StatusBadRequest, refus.Motif)
				return
			}
			// Configuration fautive du serveur: ce n'est pas la faute de
			// l'opératrice, et le message le dit sans livrer la valeur.
			log.Printf("sms: configuration du pays par défaut invalide: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable,
				"la configuration SMS du serveur est incomplète")
			return
		}

		contenu := strings.TrimSpace(saisie.Contenu)
		if nature == jasmin.NatureTest {
			contenu = contenuTest
		}
		if err := jasmin.VerifierContenu(contenu, config.MaxSegments); err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		if quoi, sensible := jasmin.ContenuSensible(contenu); sensible {
			// Refus, et non avertissement: un avertissement dans un
			// formulaire n'arrête rien. Un SMS s'affiche sur un écran
			// verrouillé et se recopie dans la sauvegarde du téléphone.
			httpx.Error(w, http.StatusBadRequest,
				"ce message semble contenir "+quoi+"; le SMS n’est pas un canal sûr pour cela")
			return
		}

		segments, _ := jasmin.Segments(contenu)
		if segments > 1 && !saisie.Confirme && nature == jasmin.NatureManuel {
			// 409 et non 400: la demande est valide, il manque un accord.
			// L'écran affiche le coût et repropose le même envoi confirmé.
			httpx.JSON(w, http.StatusConflict, map[string]any{
				"error":              "ce message occupe plusieurs segments; confirmez l’envoi",
				"code":               "confirmation-requise",
				"segments":           segments,
				"destinataireMasque": numero.Masque,
			})
			return
		}

		verrouEnvoi.Lock()
		defer verrouEnvoi.Unlock()

		if err := jasmin.VerifierCadence(r.Context(), db, numero.E164, jasmin.CadenceParDefaut()); err != nil {
			if errors.Is(err, jasmin.ErrTropDEnvois) {
				httpx.JSON(w, http.StatusTooManyRequests, map[string]any{
					"error": err.Error(),
					"code":  "cadence-depassee",
				})
				return
			}
			log.Printf("check sms rate limit: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "la cadence d’envoi n’a pas pu être vérifiée")
			return
		}

		cle, err := cleIdempotence()
		if err != nil {
			log.Printf("generate sms idempotency key: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "l’envoi n’a pas pu être préparé")
			return
		}

		identifiant, err := jasmin.Enregistrer(r.Context(), db, jasmin.Demande{
			Cle:          cle,
			Destinataire: numero,
			Contenu:      contenu,
			Nature:       nature,
			Auteur:       session.Email,
			// Un envoi déclenché à la main depuis le back-office est tenu
			// pour transactionnel: une opératrice qui écrit à une cliente
			// précise répond à une demande, elle ne prospecte pas. Les
			// campagnes, elles, passeront par le déclencheur « campagne »,
			// qui est commercial et consulte la liste de suppression.
			Transactionnel: true,
		})
		if err != nil {
			if errors.Is(err, jasmin.ErrSupprime) {
				httpx.JSON(w, http.StatusConflict, map[string]any{
					"error": "ce numéro a demandé à ne plus recevoir de SMS",
					"code":  "numero-supprime",
				})
				return
			}
			log.Printf("record sms message: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le SMS n’a pas pu être enregistré")
			return
		}

		// L'audit est écrit avant la transmission, et sans le contenu du
		// message: le journal d'activité dit qui a envoyé quoi à qui, pas ce
		// qui a été dit. Le texte vit dans le registre, derrière la section
		// « sms »; le journal, lui, est lu par la section « journal ».
		journaliserSMS(r.Context(), db, session.Email, "sms-envoye", identifiant, map[string]any{
			"destinataire": numero.Masque,
			"segments":     segments,
			"nature":       nature,
		})

		message, err := client.Transmettre(r.Context(), db, identifiant)
		if err != nil {
			log.Printf("transmit sms %s: %v", identifiant, err)
			httpx.Error(w, http.StatusBadGateway, "le SMS a été enregistré mais son envoi n’a pas abouti")
			return
		}

		reponse := smsEnvoiReponse{Message: message, Code: jasmin.CodeSucces}
		switch message.Statut {
		case jasmin.StatutSimule:
			reponse.Code = "simule"
			reponse.Lisible = "mode test: le message a été enregistré, rien n’a été envoyé"
		case jasmin.StatutEchoue:
			reponse.Code = message.CodeErreur
			reponse.Lisible = "l’envoi a échoué"
		default:
			reponse.Lisible = "le message a été remis à la passerelle"
		}
		// 200 dans tous les cas: la requête a abouti et le registre dit
		// l'issue. Rendre 502 sur un échec d'envoi obligerait l'écran à lire
		// l'erreur HTTP *et* le registre pour la même information.
		httpx.JSON(w, http.StatusOK, reponse)
	}
}

/*
 * journaliserSMS écrit au journal d'activité, sans faire échouer l'envoi.
 *
 * Un journal qui n'a pas pu s'écrire est un problème à signaler, pas une
 * raison de refuser un envoi déjà enregistré et peut-être déjà parti.
 */
func journaliserSMS(ctx context.Context, db *database.DB, acteur, action, identifiant string,
	details map[string]any) {
	if acteur == "" {
		acteur = "admin"
	}
	charge, err := json.Marshal(details)
	if err != nil {
		log.Printf("encode sms audit payload: %v", err)
		return
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,?,?,'sms',?,?)`, uuid.NewString(), acteur, action, identifiant, string(charge)); err != nil {
		log.Printf("record sms audit event: %v", err)
	}
}

func cleIdempotence() (string, error) {
	brut := make([]byte, 16)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return "sms:" + hex.EncodeToString(brut), nil
}
