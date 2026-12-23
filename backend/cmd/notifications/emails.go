package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const (
	emailsPath        = "/v1/notifications/emails"
	desabonnementPath = "/v1/notifications/desabonnement"
	webhookPath       = "/v1/notifications/resend"
)

// emails montre au gérant ce qui est parti, ce qui attend et ce qui a échoué.
//
// Une file d'envoi invisible est une file dans laquelle personne ne regarde :
// le jour où une inscription ne reçoit rien, c'est la seule page qui dise
// pourquoi.
func emails(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		if r.Method != http.MethodGet {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		limit, offset, ok := pageParameters(r)
		if !ok {
			httpx.Error(w, http.StatusBadRequest, "invalid pagination parameters")
			return
		}

		var attente, envoyes, abandons int
		if err := db.QueryRowContext(r.Context(), `SELECT
			COALESCE(SUM(status='en-attente'),0),
			COALESCE(SUM(status='envoye'),0),
			COALESCE(SUM(status='abandonne'),0) FROM email_outbox`).Scan(&attente, &envoyes, &abandons); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count emails")
			return
		}

		rows, err := db.QueryContext(r.Context(), `SELECT id,template,recipient,subject,status,attempts,
			next_attempt_at,provider_id,last_error,created_at,updated_at
			FROM email_outbox ORDER BY created_at DESC, id LIMIT ? OFFSET ?`, limit, offset)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not load emails")
			return
		}
		defer rows.Close()

		type ligne struct {
			ID            string `json:"id"`
			Template      string `json:"template"`
			Recipient     string `json:"recipient"`
			Subject       string `json:"subject"`
			Status        string `json:"status"`
			Attempts      int    `json:"attempts"`
			NextAttemptAt string `json:"nextAttemptAt"`
			ProviderID    string `json:"providerId"`
			LastError     string `json:"lastError"`
			CreatedAt     string `json:"createdAt"`
			UpdatedAt     string `json:"updatedAt"`
		}
		items := make([]ligne, 0)
		for rows.Next() {
			var l ligne
			if err := rows.Scan(&l.ID, &l.Template, &l.Recipient, &l.Subject, &l.Status, &l.Attempts,
				&l.NextAttemptAt, &l.ProviderID, &l.LastError, &l.CreatedAt, &l.UpdatedAt); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read emails")
				return
			}
			items = append(items, l)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read emails")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{
			"items": items, "pending": attente, "sent": envoyes, "abandoned": abandons,
			"limit": limit, "offset": offset,
		})
	}
}

// desabonnement traite le lien d'un e-mail, et le bouton des webmails.
//
// GET parce qu'une cliente clique, POST parce que Gmail et Yahoo appellent
// l'URL sans ouvrir de navigateur (List-Unsubscribe-Post). Les deux doivent
// marcher, et aucun ne demande de session : on ne force personne à se
// connecter pour cesser de recevoir du courrier.
func desabonnement(envoyeur *mailer.Envoyeur) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodPost {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		adresse := strings.TrimSpace(r.URL.Query().Get("email"))
		signature := strings.TrimSpace(r.URL.Query().Get("signature"))
		if !envoyeur.VerifierDesabonnement(adresse, signature) {
			httpx.Error(w, http.StatusForbidden, "invalid unsubscribe link")
			return
		}
		if err := envoyeur.Supprimer(r.Context(), adresse, "desabonnement", ""); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not record unsubscribe")
			return
		}
		if r.Method == http.MethodPost {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(pageDesabonnement))
	}
}

const pageDesabonnement = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Désabonnement</title></head>
<body style="margin:0;background:#f2f2f2;font-family:Helvetica,Arial,sans-serif;">
<div style="max-width:520px;margin:12vh auto;background:#fff;border-radius:24px;padding:48px 40px;text-align:center;">
<p style="margin:0 0 20px;font-family:Georgia,serif;font-size:24px;letter-spacing:.18em;">ROSERA</p>
<p style="margin:0 0 12px;font-size:17px;color:#111;">C’est noté.</p>
<p style="margin:0;font-size:14px;line-height:1.7;color:#666;">
Vous ne recevrez plus nos nouveautés. Les messages liés à vos commandes et à votre compte,
eux, continuent de vous parvenir&nbsp;: ils vous sont nécessaires.
</p></div></body></html>`

// webhookResend recueille ce que devient chaque message après l'envoi.
//
// Un envoi accepté par le fournisseur n'est pas un message reçu. Les rebonds
// et les plaintes n'arrivent que plus tard, et seul ce point d'entrée les
// apprend. Les ignorer reviendrait à continuer d'écrire à des adresses
// mortes, ce qui finit par faire classer tout le domaine en indésirable.
func webhookResend(db *database.DB, envoyeur *mailer.Envoyeur, secret string, reception reception) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		// Sans secret configuré, le point d'entrée reste fermé : un webhook
		// ouvert laisserait n'importe qui déclarer qu'une adresse a rebondi,
		// et donc couper le courrier d'une cliente.
		if secret == "" {
			httpx.Error(w, http.StatusServiceUnavailable, "webhook secret not configured")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		corps, err := io.ReadAll(r.Body)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, "unreadable webhook payload")
			return
		}
		if !signatureValide(r.Header, corps, secret) {
			httpx.Error(w, http.StatusForbidden, "invalid webhook signature")
			return
		}

		var evenement struct {
			Type string `json:"type"`
			Data struct {
				EmailID     string   `json:"email_id"`
				To          []string `json:"to"`
				ReceivedFor []string `json:"received_for"`
			} `json:"data"`
		}
		if err := json.Unmarshal(corps, &evenement); err != nil {
			httpx.Error(w, http.StatusBadRequest, "invalid webhook payload")
			return
		}

		adresse := ""
		if len(evenement.Data.To) > 0 {
			adresse = evenement.Data.To[0]
		}
		switch evenement.Type {
		case "email.bounced":
			if adresse != "" {
				_ = envoyeur.Supprimer(r.Context(), adresse, "rebond", evenement.Data.EmailID)
			}
		case "email.complained":
			if adresse != "" {
				_ = envoyeur.Supprimer(r.Context(), adresse, "plainte", evenement.Data.EmailID)
			}
		case "email.delivered":
			if evenement.Data.EmailID != "" {
				_, _ = db.ExecContext(r.Context(), `UPDATE email_outbox
					SET last_error='', updated_at=CURRENT_TIMESTAMP WHERE provider_id=?`, evenement.Data.EmailID)
			}
		case "email.received":
			destinataires := append(evenement.Data.To, evenement.Data.ReceivedFor...)
			if statut, motif := reception.reexpedier(r.Context(), db, envoyeur, evenement.Data.EmailID, destinataires); motif != "" {
				httpx.Error(w, statut, motif)
				return
			}
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// demarrerEnvoyeur met la boucle d'envoi en route.
func demarrerEnvoyeur(db *sql.DB) *mailer.Envoyeur {
	return mailer.Nouveau(db, mailer.BoutiqueDepuisEnv(), mailer.TransporteurDepuisEnv(), mailer.SecretDepuisEnv())
}

// intervalleEnvoi : assez court pour qu'une inscription reçoive son message
// dans la minute, assez long pour ne pas interroger la base sans arrêt.
const intervalleEnvoi = 15 * time.Second

// intervalleAvis est plus lent que celui du courrier : une demande d'avis
// attend de toute façon le délai réglé chez Kundello, une minute de plus ou de
// moins ne se voit pas. Interroger la base aussi souvent que pour les e-mails
// n'apporterait rien.
const intervalleAvis = time.Minute

/* ------------------------------------------------------------------ */
/* Signature des webhooks (Svix, employé par Resend)                   */
/* ------------------------------------------------------------------ */

// toleranceHorloge borne l'âge d'un appel accepté.
//
// Sans elle, une requête signée captée aujourd'hui pourrait être rejouée
// dans six mois pour couper le courrier d'une cliente : la signature, elle,
// resterait valable à jamais.
const toleranceHorloge = 5 * time.Minute

// signatureValide vérifie l'en-tête svix-signature d'un appel Resend.
//
// Le secret vaut « whsec_<base64> » ; ce qui signe est sa partie décodée,
// appliquée à « id.horodatage.corps ». L'en-tête peut porter plusieurs
// signatures séparées par des espaces, le temps d'une rotation de clé : il
// suffit qu'une seule corresponde.
func signatureValide(entetes http.Header, corps []byte, secret string) bool {
	id := entetes.Get("svix-id")
	horodatage := entetes.Get("svix-timestamp")
	signatures := entetes.Get("svix-signature")
	if id == "" || horodatage == "" || signatures == "" {
		return false
	}

	seconde, err := strconv.ParseInt(horodatage, 10, 64)
	if err != nil {
		return false
	}
	ecart := time.Since(time.Unix(seconde, 0))
	if ecart > toleranceHorloge || ecart < -toleranceHorloge {
		return false
	}

	cle, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, "whsec_"))
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, cle)
	mac.Write([]byte(id + "." + horodatage + "."))
	mac.Write(corps)
	attendue := base64.StdEncoding.EncodeToString(mac.Sum(nil))

	for _, candidate := range strings.Fields(signatures) {
		// Chaque entrée vaut « v1,<signature> ».
		_, valeur, trouve := strings.Cut(candidate, ",")
		if !trouve {
			continue
		}
		if hmac.Equal([]byte(valeur), []byte(attendue)) {
			return true
		}
	}
	return false
}
