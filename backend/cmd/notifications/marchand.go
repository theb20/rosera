package main

import (
	"crypto/hmac"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"os"
	"strconv"
	"strings"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const marchandPath = "/v1/notifications/catalogue-marchand"

// Décisions de catalogue marchand, mises en file pour le compte du service
// marchand.
//
// Ce service-là vit sur sa propre base PostgreSQL : il ne peut pas écrire
// dans la file d'envoi, qui est ici. Il appelle donc cette porte, et c'est
// tout ce qu'elle fait — elle ne décide rien, elle met en file.
//
// Le texte du message est écrit ici plutôt que chez l'appelant : un service
// qui peut dicter le contenu d'un e-mail partant du domaine de la boutique
// est un service qui peut écrire n'importe quoi en son nom. L'appelant ne
// transmet que des faits — qui, quelle version, quel motif.

type decisionMarchand struct {
	// « refuse » ou « publie ».
	Evenement string `json:"event"`
	// Identifiant de la révision : il fait la clé d'idempotence, donc une
	// décision rejouée ne produit pas un second message.
	RevisionID string `json:"revisionId"`
	Email      string `json:"email"`
	Nom        string `json:"name"`
	Version    int    `json:"version"`
	Motif      string `json:"note"`
	Produits   int    `json:"products"`
}

func decisionCatalogueMarchand(db *database.DB, envoyeur *mailer.Envoyeur, secret string) http.HandlerFunc {
	portail := strings.TrimRight(env("MERCHANT_PORTAL_URL", ""), "/")
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		if strings.TrimSpace(secret) == "" {
			// Dire « non configuré » plutôt que « interdit » : sans cela, une
			// variable d'environnement oubliée se lit comme une panne de jeton
			// et se cherche du mauvais côté.
			httpx.Error(w, http.StatusServiceUnavailable, "notifications marchandes non configurées")
			return
		}
		if !jetonServiceValide(r.Header.Get("X-Rosera-Service-Token"), secret) {
			httpx.Error(w, http.StatusUnauthorized, "jeton de service invalide")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		var decision decisionMarchand
		if err := json.NewDecoder(r.Body).Decode(&decision); err != nil {
			httpx.Error(w, http.StatusBadRequest, "décision marchande invalide")
			return
		}
		adresse := strings.ToLower(strings.TrimSpace(decision.Email))
		if address, err := mail.ParseAddress(adresse); err != nil || address.Address != adresse {
			httpx.Error(w, http.StatusBadRequest, "adresse marchande invalide")
			return
		}
		if strings.TrimSpace(decision.RevisionID) == "" || decision.Version < 1 {
			httpx.Error(w, http.StatusBadRequest, "révision marchande invalide")
			return
		}
		motif := strings.TrimSpace(decision.Motif)
		if len(motif) > 4000 {
			motif = motif[:4000]
		}
		nom := strings.TrimSpace(decision.Nom)

		version := strconv.Itoa(decision.Version)
		var gabarit, objet string
		donnees := mailer.DonneesCatalogueMarchand{
			Nom: nom, Version: decision.Version,
			ActionURL: portail, ActionLabel: "Ouvrir le portail marchand",
		}
		switch decision.Evenement {
		case "refuse":
			gabarit = "catalogue-marchand-refuse"
			objet = "Votre catalogue n’a pas été validé — version " + version
			donnees.Titre = "Catalogue non validé"
			donnees.SousTitre = "Voici pourquoi, et ce que vous pouvez faire."
			donnees.Preheader = "La version " + version + " de votre catalogue n’a pas été retenue."
			donnees.Message = "la version " + version + " de votre catalogue n’a pas été retenue. " +
				"Le motif est indiqué ci-dessous ; il est aussi rappelé dans votre portail."
			donnees.Motif = motif
			if donnees.Motif == "" {
				donnees.Motif = "Aucun motif n’a été précisé. Répondez à ce message pour en connaître la raison."
			}
		case "publie":
			gabarit = "catalogue-marchand-publie"
			objet = "Votre catalogue est en ligne — version " + version
			donnees.Titre = "Catalogue en ligne"
			donnees.SousTitre = "Votre version " + version + " est publiée sur la boutique."
			donnees.Preheader = "La version " + version + " de votre catalogue est en ligne."
			donnees.Message = "la version " + version + " de votre catalogue est publiée. " +
				"Vos produits sont visibles sur la boutique."
			donnees.Produits = decision.Produits
		default:
			httpx.Error(w, http.StatusBadRequest, "évènement marchand inconnu")
			return
		}

		_, err := envoyeur.Enqueue(r.Context(), db.DB, mailer.Message{
			// La clé porte la décision : un catalogue refusé puis publié
			// produit deux messages, la même décision rejouée un seul.
			Cle:            gabarit + ":" + decision.RevisionID,
			Gabarit:        gabarit,
			A:              adresse,
			Nom:            nom,
			Objet:          objet,
			Transactionnel: true,
			Donnees:        donnees,
		})
		switch {
		case errors.Is(err, mailer.ErrDejaEnFile):
			httpx.JSON(w, http.StatusOK, map[string]string{"status": "deja-en-file"})
		case err != nil:
			log.Printf("décision marchande %q non mise en file pour %s: %v", gabarit, decision.RevisionID, err)
			httpx.Error(w, http.StatusInternalServerError, "impossible de mettre l’e-mail en file")
		default:
			httpx.JSON(w, http.StatusAccepted, map[string]string{"status": "en-file"})
		}
	}
}

// jetonServiceValide compare en temps constant.
//
// Le jeton doit faire au moins 24 caractères : un secret court se devine,
// et le refuser ici évite qu'une valeur d'essai survive en production.
func jetonServiceValide(recu, attendu string) bool {
	recu = strings.TrimSpace(recu)
	if len(attendu) < 24 || recu == "" {
		return false
	}
	return hmac.Equal([]byte(recu), []byte(attendu))
}

func jetonServiceDepuisEnv() string {
	return strings.TrimSpace(os.Getenv("INTERNAL_SERVICE_TOKEN"))
}
