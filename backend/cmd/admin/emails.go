package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/mailer"
)

const (
	emailTestRecipientLimit = 5
	emailTestGlobalLimit    = 20
	emailTestWindow         = time.Hour
)

func emailTemplatesHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		items, err := mailer.CatalogueGabarits()
		if err != nil {
			log.Printf("load embedded email template catalogue: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email template catalogue")
			return
		}
		records := make([]EmailTemplateRecord, 0, len(items))
		for _, item := range items {
			records = append(records, EmailTemplateRecord{
				ID: item.ID, Name: item.ID, Category: item.Categorie, Trigger: item.Declencheur,
				Recipient: item.Destinataire, Subject: item.Objet, HTMLFile: item.FichierHTML,
				TextFile: item.FichierTexte, LayoutFile: item.MiseEnPage,
				AvailableVariables: item.VariablesDisponibles, Source: "embedded", Status: "intégré",
			})
		}
		if err := attachCanvaOverrides(r.Context(), db, records); err != nil {
			log.Printf("load Canva overrides for embedded email templates: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load Canva email template status")
			return
		}
		custom, err := listEmailTemplates(r.Context(), db)
		if err != nil {
			log.Printf("load custom email templates: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load custom email templates")
			return
		}
		for _, item := range custom {
			if item.SourceTemplateID == "" {
				records = append(records, item)
			}
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": records, "total": len(records)})
	}
}

type emailTestRequest struct {
	Recipient string `json:"recipient"`
}

type emailTestResult struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	Recipient string `json:"recipient"`
	Template  string `json:"template"`
	CreatedAt string `json:"createdAt"`
	LastError string `json:"lastError,omitempty"`
}

func emailTemplateTestHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		var input emailTestRequest
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&input); err != nil {
			httpx.Error(w, http.StatusBadRequest, "adresse e-mail invalide")
			return
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			httpx.Error(w, http.StatusBadRequest, "corps de requête invalide")
			return
		}
		recipient, ok := adresseEmail(input.Recipient)
		if !ok {
			httpx.Error(w, http.StatusBadRequest, "saisissez une adresse e-mail valide")
			return
		}

		templateID := strings.TrimSpace(r.PathValue("id"))
		catalogue, err := mailer.CatalogueGabarits()
		if err != nil {
			log.Printf("load embedded email template catalogue: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email template catalogue")
			return
		}
		var selected *mailer.GabaritCatalogue
		var custom *EmailTemplateRecord
		if strings.HasPrefix(templateID, "custom-") {
			record, loadErr := loadEmailTemplate(r.Context(), db.DB, templateID)
			if errors.Is(loadErr, sql.ErrNoRows) {
				httpx.Error(w, http.StatusNotFound, "modèle d’e-mail inconnu")
				return
			}
			if loadErr != nil {
				log.Printf("load custom email template %q: %v", templateID, loadErr)
				httpx.Error(w, http.StatusInternalServerError, "could not load email template")
				return
			}
			if record.Status != "brouillon" {
				httpx.Error(w, http.StatusConflict, "ce modèle n’est pas disponible pour les tests")
				return
			}
			custom = &record
		} else {
			for i := range catalogue {
				if catalogue[i].ID == templateID {
					selected = &catalogue[i]
					break
				}
			}
		}
		if selected == nil && custom == nil {
			httpx.Error(w, http.StatusNotFound, "modèle d’e-mail inconnu")
			return
		}
		if (templateID == "mot-de-passe-oublie" ||
			(custom != nil && custom.SourceTemplateID == "mot-de-passe-oublie")) &&
			len(mailer.SecretDepuisEnv()) < 32 {
			httpx.Error(w, http.StatusServiceUnavailable, "clé de chiffrement des e-mails confidentiels non configurée")
			return
		}

		transport := mailer.TransporteurDepuisEnv()
		if transport.Nom() == "journal" {
			httpx.Error(w, http.StatusServiceUnavailable, "aucun fournisseur d’e-mail n’est configuré")
			return
		}

		ctx := r.Context()
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			log.Printf("begin email test transaction: %v", err)
			httpx.Error(w, http.StatusServiceUnavailable, "service d’envoi indisponible")
			return
		}
		defer tx.Rollback()

		supprime, err := emailSupprime(ctx, tx, recipient)
		if err != nil {
			log.Printf("check email suppression for test: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier l’adresse destinataire")
			return
		}
		if supprime {
			httpx.Error(w, http.StatusConflict, "cette adresse est dans la liste de suppression")
			return
		}
		limite, err := limiteAtteinte(ctx, tx, recipient)
		if err != nil {
			log.Printf("count recent email tests: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "impossible de vérifier la limite d’envoi")
			return
		}
		if limite {
			httpx.Error(w, http.StatusTooManyRequests, "limite d’envoi des e-mails de test atteinte")
			return
		}

		envoyeur := mailer.Nouveau(db.DB, mailer.BoutiqueDepuisEnv(), transport, mailer.SecretDepuisEnv())
		var id string
		if custom != nil {
			boutique := mailer.BoutiqueDepuisEnv()
			var rendered mailer.Rendu
			if custom.HTMLContent != "" {
				message := mailer.Message{
					Gabarit: templateID, Nom: "Awa", A: recipient,
					Cle: "email-test:" + uuid.NewString(), Objet: "[TEST] " + custom.Design.Subject,
					Transactionnel: true,
				}
				if custom.SourceTemplateID != "" {
					selected, found, lookupErr := embeddedEmailTemplate(custom.SourceTemplateID)
					if lookupErr != nil {
						log.Printf("load embedded template for Canva test %q: %v", templateID, lookupErr)
						httpx.Error(w, http.StatusInternalServerError, "could not load embedded email template")
						return
					}
					if !found {
						httpx.Error(w, http.StatusConflict, "ce brouillon Canva n’est plus lié à un modèle intégré")
						return
					}
					message, err = exempleMessage(selected, boutique)
					if err != nil {
						log.Printf("build sample for linked Canva template %q: %v", templateID, err)
						httpx.Error(w, http.StatusUnprocessableEntity, "impossible de préparer ce modèle pour le test")
						return
					}
					message.Gabarit = custom.SourceTemplateID
					message.A = recipient
					message.Cle = "email-test:" + uuid.NewString()
					message.Transactionnel = true
					message.Confidentiel = custom.SourceTemplateID == "mot-de-passe-oublie"
				} else {
					message.Donnees = mailer.DonneesBienvenue{
						Prenom: "Awa", ActionURL: strings.TrimRight(boutique.SiteURL, "/") + "/compte",
						ActionLabel: "Voir mon espace", Titre: "Bonjour Awa",
						Preheader: "E-mail de test ROSERA.",
					}
				}
				rendered, err = envoyeur.RendreCanva(message, custom.HTMLContent, custom.TextContent)
				if err != nil {
					log.Printf("render Canva email test %q: %v", templateID, err)
					httpx.Error(w, http.StatusUnprocessableEntity, "le modèle n’a pas pu être rendu pour l’envoi")
					return
				}
				if !strings.HasPrefix(rendered.Objet, "[TEST] ") {
					rendered.Objet = "[TEST] " + rendered.Objet
				}
				message.Objet = rendered.Objet
				id, err = envoyeur.EnqueueRendu(ctx, tx, message, rendered)
			} else {
				rendered, err = renderCustomEmail(*custom.Design, boutique)
				if err != nil {
					log.Printf("render sample for custom template %q: %v", templateID, err)
					httpx.Error(w, http.StatusUnprocessableEntity, "le modèle n’a pas pu être rendu pour l’envoi")
					return
				}
				message := mailer.Message{
					Gabarit: templateID, Nom: "Awa", A: recipient,
					Cle: "email-test:" + uuid.NewString(), Objet: "[TEST] " + rendered.Objet,
					Transactionnel: true,
				}
				rendered.Objet = message.Objet
				id, err = envoyeur.EnqueueRendu(ctx, tx, message, rendered)
			}
			if err != nil || strings.TrimSpace(rendered.HTML) == "" || strings.TrimSpace(rendered.Texte) == "" {
				log.Printf("enqueue/render Canva sample for custom template %q: %v", templateID, err)
				httpx.Error(w, http.StatusUnprocessableEntity, "le modèle n’a pas pu être rendu pour l’envoi")
				return
			}
		} else {
			message, buildErr := exempleMessage(*selected, mailer.BoutiqueDepuisEnv())
			if buildErr != nil {
				log.Printf("build sample email for %q: %v", templateID, buildErr)
				httpx.Error(w, http.StatusUnprocessableEntity, "impossible de préparer ce modèle pour le test")
				return
			}
			message.Cle = "email-test:" + uuid.NewString()
			message.A = recipient
			message.Transactionnel = true
			message.Confidentiel = templateID == "mot-de-passe-oublie"
			id, err = envoyeur.Enqueue(ctx, tx, message)
		}
		if err != nil {
			log.Printf("enqueue test email %q: %v", templateID, err)
			httpx.Error(w, http.StatusUnprocessableEntity, "le modèle n’a pas pu être rendu pour l’envoi")
			return
		}
		var status, createdAt string
		if err := tx.QueryRowContext(ctx, `SELECT status,created_at FROM email_outbox WHERE id=?`, id).
			Scan(&status, &createdAt); err != nil {
			log.Printf("read queued test email %q: %v", id, err)
			httpx.Error(w, http.StatusInternalServerError, "impossible de confirmer la mise en file de l’e-mail")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit test email %q: %v", templateID, err)
			httpx.Error(w, http.StatusInternalServerError, "l’e-mail de test n’a pas été mis en file")
			return
		}

		httpx.JSON(w, http.StatusAccepted, emailTestResult{
			ID: id, Status: status, Recipient: recipient, Template: templateID, CreatedAt: createdAt,
		})
	}
}

func emailTestStatusHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if len(id) > 64 || id == "" {
			httpx.Error(w, http.StatusNotFound, "e-mail de test introuvable")
			return
		}
		var result emailTestResult
		err := db.QueryRowContext(r.Context(), `SELECT id,status,recipient,template,created_at,last_error
			FROM email_outbox WHERE id=? AND idempotency_key LIKE 'email-test:%'`, id).
			Scan(&result.ID, &result.Status, &result.Recipient, &result.Template, &result.CreatedAt, &result.LastError)
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "e-mail de test introuvable")
			return
		}
		if err != nil {
			log.Printf("read email test status: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load email test status")
			return
		}
		httpx.JSON(w, http.StatusOK, result)
	}
}

func adresseEmail(value string) (string, bool) {
	value = strings.TrimSpace(value)
	if len(value) < 3 || len(value) > 254 || strings.ContainsAny(value, "\r\n") {
		return "", false
	}
	parsed, err := mail.ParseAddress(value)
	if err != nil || parsed.Name != "" || !strings.EqualFold(parsed.Address, value) {
		return "", false
	}
	return strings.ToLower(parsed.Address), true
}

func limiteAtteinte(ctx context.Context, tx *sql.Tx, recipient string) (bool, error) {
	var pourAdresse, total int
	debut := time.Now().UTC().Add(-emailTestWindow).Format("2006-01-02 15:04:05")
	err := tx.QueryRowContext(ctx, `SELECT
		COALESCE(SUM(recipient=?),0),
		COUNT(*)
		FROM email_outbox
		WHERE idempotency_key LIKE 'email-test:%' AND created_at>=?`, recipient, debut).
		Scan(&pourAdresse, &total)
	if err != nil {
		return false, err
	}
	return pourAdresse >= emailTestRecipientLimit || total >= emailTestGlobalLimit, nil
}

func emailSupprime(ctx context.Context, tx *sql.Tx, recipient string) (bool, error) {
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM email_suppressions WHERE email=? COLLATE NOCASE`,
		recipient).Scan(&count); err != nil {
		return false, err
	}
	return count > 0, nil
}

func exempleMessage(template mailer.GabaritCatalogue, boutique mailer.Boutique) (mailer.Message, error) {
	site := strings.TrimRight(boutique.SiteURL, "/")
	numero := "TEST-RO-20261219"
	objet := strings.ReplaceAll(template.Objet, "{nom de la boutique}", boutique.Nom)
	objet = strings.ReplaceAll(objet, "{numéro de commande}", numero)
	objet = "[TEST] " + objet

	switch {
	case template.ID == "bienvenue":
		return mailer.Message{
			Gabarit: template.ID, Nom: "Awa",
			Objet: objet,
			Donnees: mailer.DonneesBienvenue{
				Prenom: "Awa", ActionURL: site + "/compte", ActionLabel: "Voir mon espace",
				Titre: "Bienvenue", SousTitre: "Ceci est un message d’essai du back-office.",
				Preheader: "E-mail de test ROSERA.",
			},
		}, nil
	case strings.HasPrefix(template.ID, "commande-") || strings.HasPrefix(template.ID, "paiement-") ||
		strings.HasPrefix(template.ID, "remboursement-"):
		titre, sousTitre, message, action := "Votre commande", "E-mail d’essai ROSERA", "Ceci est un aperçu envoyé depuis le back-office.", "Suivre ma commande"
		if template.ID == "commande-confirmee" {
			titre, message = "C’est confirmé", "Votre commande d’essai est confirmée."
		}
		if template.ID == "commande-en-attente" {
			titre, message = "Bien reçue", "Votre commande d’essai a été enregistrée."
		}
		if template.ID == "commande-expediee" {
			titre, message = "En route", "Votre commande d’essai est partie."
		}
		if template.ID == "commande-livree" {
			titre, message = "Livrée", "Votre commande d’essai est marquée comme livrée."
		}
		if template.ID == "commande-annulee" {
			titre, message, action = "Annulée", "Votre commande d’essai a été annulée.", "Retourner à la boutique"
		}
		if template.ID == "paiement-confirme" {
			titre, message = "Paiement reçu", "Ceci est un reçu fictif, envoyé pour tester la mise en page."
			objet = "[TEST] Votre paiement est bien reçu — " + numero
		}
		if template.ID == "paiement-echoue" {
			titre, message = "Paiement refusé", "Ceci est un exemple de paiement d’essai qui n’a pas abouti."
		}
		if strings.HasPrefix(template.ID, "remboursement-") {
			titre, message = "Remboursement", "Ceci est un exemple de remboursement, sans opération financière réelle."
		}
		motif := ""
		if template.ID == "commande-annulee" {
			motif = "Motif d’annulation de démonstration."
		} else if template.ID == "paiement-echoue" {
			motif = "Échec de paiement de démonstration."
		} else if strings.HasPrefix(template.ID, "remboursement-") {
			motif = "Remboursement de démonstration."
		}
		return mailer.Message{
			Gabarit: template.ID, Nom: "Awa", Objet: objet,
			Donnees: mailer.DonneesCommande{
				Numero: numero, Prenom: "Awa", Titre: titre, SousTitre: sousTitre,
				Preheader: "E-mail de test ROSERA.", Message: message,
				Lignes:        []mailer.LigneCommande{{Nom: "Parfum de démonstration", Variante: "50 ml", Quantite: 1, PrixUnitaire: "12 000 FCFA", Total: "12 000 FCFA"}},
				Totaux:        []mailer.TotalCommande{{Libelle: "Total", Valeur: "12 000 FCFA", Fort: true}},
				Adresse:       []string{"Awa Exemple", "Abidjan, Côte d’Ivoire"},
				ModeLivraison: "Livraison standard", ModePaiement: "Paiement à la livraison",
				Motif:     motif,
				ActionURL: site + "/suivre-une-commande", ActionLabel: action,
			},
		}, nil
	case strings.HasPrefix(template.ID, "catalogue-marchand-"):
		titre, objetMarchand := "Catalogue en ligne", "Votre catalogue est en ligne — version 3"
		sousTitreMarchand := "Votre version 3 est publiée sur la boutique."
		message := "ceci est un exemple de mise en ligne envoyé depuis le back-office."
		motif, produits := "", 12
		if template.ID == "catalogue-marchand-refuse" {
			titre, objetMarchand = "Catalogue non validé", "Votre catalogue n’a pas été validé — version 3"
			sousTitreMarchand = "Voici pourquoi, et ce que vous pouvez faire."
			message = "cet exemple montre le message adressé à un marchand après un refus de contrôle."
			motif, produits = "Motif de démonstration : trois fiches sans visuel.", 0
		}
		return mailer.Message{
			Gabarit: template.ID, Nom: "Awa", Objet: "[TEST] " + objetMarchand,
			Donnees: mailer.DonneesCatalogueMarchand{
				Nom: "Awa", Titre: titre, SousTitre: sousTitreMarchand,
				Preheader: "E-mail de test ROSERA.", Message: message,
				Version: 3, Motif: motif, Produits: produits,
				ActionURL: site, ActionLabel: "Ouvrir le portail marchand",
			},
		}, nil
	case strings.HasPrefix(template.ID, "avis-"):
		titre, objetAvis, message := "Votre avis est en ligne", "Votre avis est en ligne", "Ceci est un avis d’essai envoyé depuis le back-office."
		motif := ""
		if template.ID == "avis-refuse" {
			titre, objetAvis, message, motif = "Avis non publié", "Votre avis n’a pas été publié",
				"Cet exemple montre le message adressé après un refus de modération.", "Motif : exemple de démonstration."
		}
		return mailer.Message{
			Gabarit: template.ID, Nom: "Awa", Objet: "[TEST] " + objetAvis,
			Donnees: mailer.DonneesAvis{
				Prenom: "Awa", Titre: titre, SousTitre: "E-mail d’essai ROSERA.",
				Preheader: "E-mail de test ROSERA.", Message: message, Motif: motif,
				ActionURL: site + "/produit/rose-demo", ActionLabel: "Voir le produit",
			},
		}, nil
	default:
		return securiteMessageTest(template.ID, objet, site)
	}
}

func securiteMessageTest(templateID, objet, site string) (mailer.Message, error) {
	titre, sousTitre := "Sécurité du compte", "E-mail d’essai ROSERA."
	message, action, lien := "Ceci est un message d’essai du back-office. Aucune modification n’a été faite à votre compte.",
		"Me connecter", site+"/login"
	switch templateID {
	case "mot-de-passe-oublie":
		titre, sousTitre, message, action, lien = "Nouveau mot de passe", "E-mail d’essai — le lien ci-dessous est inutilisable.",
			"Ce lien fictif sert uniquement à vérifier le rendu du modèle.", "Choisir un mot de passe",
			site+"/mot-de-passe/nouveau#jeton=EXEMPLE-INUTILISABLE"
	case "mot-de-passe-modifie":
		titre, message = "Mot de passe modifié", "Ceci est une confirmation d’essai. Votre mot de passe n’a pas été modifié."
	case "compte-bloque":
		titre, message = "Compte suspendu", "Ceci est un exemple de notification ; aucun compte n’a été suspendu."
	case "compte-reactive":
		titre, message = "Compte rouvert", "Ceci est un exemple de notification ; aucun compte n’a été réactivé."
	case "email-modifie":
		titre, message = "Adresse modifiée", "Ceci est un exemple de notification ; votre adresse n’a pas été modifiée."
	case "connexion-nouvel-appareil":
		titre, message = "Nouvelle connexion", "Ceci est un exemple de notification de connexion."
	default:
		return mailer.Message{}, fmt.Errorf("modèle de sécurité inconnu: %s", templateID)
	}
	return mailer.Message{
		Gabarit: templateID, Nom: "Awa", Objet: objet,
		Donnees: mailer.DonneesSecurite{
			Prenom: "Awa", Titre: titre, SousTitre: sousTitre, Preheader: "E-mail de test ROSERA.",
			Message: message, ActionURL: lien, ActionLabel: action,
			Validite: "aucune (lien fictif)", SiCeNestPasVous: "Message d’essai : aucune action n’est nécessaire.",
		},
	}, nil
}
