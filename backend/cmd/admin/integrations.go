package main

import (
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/jasmin"
)

type integrationStatus struct {
	Key    string `json:"key"`
	Name   string `json:"name"`
	State  string `json:"state"`
	Detail string `json:"detail"`
	Path   string `json:"path,omitempty"`
}

func integrationsHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		var ready int
		if err := db.QueryRowContext(r.Context(), `SELECT 1`).Scan(&ready); err != nil {
			log.Printf("check integrations database status: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not check integration status")
			return
		}

		canva, err := readCanvaStatus(r.Context(), db)
		if err != nil {
			log.Printf("read Canva integration status: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "could not check integration status")
			return
		}

		canvaState, canvaDetail := "needs-configuration", "La configuration serveur de Canva est requise."
		if canva.Configured && !canva.Connected {
			canvaState, canvaDetail = "not-connected", "La configuration est prête; aucun compte Canva n’est connecté."
		} else if canva.Connected {
			canvaState, canvaDetail = "connected", "Canva est connecté et disponible dans la gestion des e-mails."
		}

		emailReady := strings.TrimSpace(os.Getenv("RESEND_API_KEY")) != "" &&
			len(strings.TrimSpace(os.Getenv("MAIL_SECRET"))) >= 32
		emailDetail := "Le fournisseur d’envoi ou la clé de chiffrement des e-mails confidentiels manque sur le serveur."
		if emailReady {
			emailDetail = "Le fournisseur d’envoi et le chiffrement des e-mails confidentiels sont configurés."
		}
		emailState := "needs-configuration"
		if emailReady {
			emailState = "ready"
		}

		/*
		 * Jasmin. Trois états, parce que les trois appellent des gestes
		 * différents: pas d'adresse (rien n'est branché), adresse sans
		 * identifiants ou mode test (branché mais rien ne partira), et prêt.
		 * Aucun identifiant n'entre dans cette réponse.
		 */
		sms := jasmin.ConfigurationDepuisEnv()
		smsState, smsDetail := "needs-configuration",
			"L’adresse et les identifiants de la passerelle SMS manquent sur le serveur."
		switch {
		case sms.Active() && !sms.ModeTest:
			smsState = "ready"
			smsDetail = "La passerelle SMS est configurée. L’état de la connexion se vérifie dans SMS."
		case sms.ModeTest && strings.TrimSpace(sms.URL) != "":
			smsState = "not-connected"
			smsDetail = "La passerelle est en mode test: les messages sont enregistrés, aucun n’est envoyé."
		}

		httpx.JSON(w, http.StatusOK, map[string]any{
			"services": []integrationStatus{
				{
					Key: "backend", Name: "API & base de données", State: "ready",
					Detail: "L’API d’administration et la base SQLite répondent.",
				},
				{Key: "canva", Name: "Canva", State: canvaState, Detail: canvaDetail, Path: "/emails"},
				{Key: "email", Name: "Envoi des e-mails", State: emailState, Detail: emailDetail, Path: "/emails"},
				{Key: "sms", Name: "Jasmin SMS Gateway", State: smsState, Detail: smsDetail, Path: "/sms"},
				{
					Key: "payments", Name: "Paiement en ligne", State: "not-available",
					Detail: "Aucun prestataire de paiement externe n’est branché. Les moyens proposés se gèrent dans Paiements.",
					Path:   "/paiements",
				},
				{
					Key: "webhooks", Name: "Webhooks & clés API", State: "not-available",
					Detail: "Aucun endpoint webhook ni gestionnaire de clés d’intégration n’est actuellement disponible.",
				},
			},
		})
	}
}
