package mailer

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

// Transporteur remet un message au monde extérieur.
//
// Une seule méthode : c'est ce qui permet de remplacer Resend sans toucher
// à la file, aux gabarits ni aux reprises. Le test, lui, passe un
// transporteur qui compte les appels plutôt que d'ouvrir une connexion.
type Transporteur interface {
	Envoyer(ctx context.Context, envoi Envoi) (string, error)
	Nom() string
}

// Envoi est ce que le transporteur reçoit.
type Envoi struct {
	De             string
	A              string
	Nom            string
	Objet          string
	HTML           string
	Texte          string
	Desabonnement  string
	Transactionnel bool
	RepondreA      string
}

// ErreurFournisseur distingue une panne passagère d'un refus définitif.
//
// La différence commande la suite : on réessaie une panne, jamais un refus.
// Insister sur une adresse invalide ne fait qu'abîmer la réputation du
// domaine, et avec elle la distribution des messages des autres clientes.
type ErreurFournisseur struct {
	Statut    int
	Message   string
	Definitif bool
}

func (e *ErreurFournisseur) Error() string {
	return fmt.Sprintf("fournisseur %d: %s", e.Statut, e.Message)
}

/* ------------------------------------------------------------------ */
/* Resend                                                              */
/* ------------------------------------------------------------------ */

const resendURL = "https://api.resend.com/emails"

type Resend struct {
	cle    string
	client *http.Client
	url    string
}

func NouveauResend(cle string) *Resend {
	return &Resend{
		cle: cle,
		// Un délai court et explicite : la file reprendra. Attendre trente
		// secondes un fournisseur muet immobilise l'envoyeur pour rien.
		client: &http.Client{Timeout: 15 * time.Second},
		url:    resendURL,
	}
}

func (r *Resend) Nom() string { return "resend" }

func (r *Resend) Envoyer(ctx context.Context, envoi Envoi) (string, error) {
	corps := map[string]any{
		"from":    envoi.De,
		"to":      []string{envoi.A},
		"subject": envoi.Objet,
		"html":    envoi.HTML,
		"text":    envoi.Texte,
	}
	if envoi.RepondreA != "" {
		corps["reply_to"] = envoi.RepondreA
	}
	// En-têtes de désabonnement : Gmail et Yahoo les exigent des expéditeurs
	// de volume depuis 2024, et ils offrent à la cliente un bouton propre
	// plutôt que le signalement comme indésirable, qui, lui, coûte cher.
	if envoi.Desabonnement != "" {
		corps["headers"] = map[string]string{
			"List-Unsubscribe":      "<" + envoi.Desabonnement + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		}
	}

	charge, err := json.Marshal(corps)
	if err != nil {
		return "", err
	}
	requete, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(charge))
	if err != nil {
		return "", err
	}
	requete.Header.Set("Authorization", "Bearer "+r.cle)
	requete.Header.Set("Content-Type", "application/json")

	reponse, err := r.client.Do(requete)
	if err != nil {
		// Panne réseau : passagère par nature.
		return "", &ErreurFournisseur{Statut: 0, Message: err.Error()}
	}
	defer reponse.Body.Close()
	lu, _ := io.ReadAll(io.LimitReader(reponse.Body, 1<<16))

	if reponse.StatusCode >= 200 && reponse.StatusCode < 300 {
		var ok struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(lu, &ok)
		return ok.ID, nil
	}

	var echec struct {
		Message string `json:"message"`
		Name    string `json:"name"`
	}
	_ = json.Unmarshal(lu, &echec)
	message := strings.TrimSpace(echec.Message)
	if message == "" {
		message = strings.TrimSpace(string(lu))
	}
	return "", &ErreurFournisseur{
		Statut:  reponse.StatusCode,
		Message: message,
		// 4xx est un refus de notre requête — sauf 429, qui demande
		// seulement d'attendre, et 408 qui est un délai dépassé.
		Definitif: reponse.StatusCode >= 400 && reponse.StatusCode < 500 &&
			reponse.StatusCode != http.StatusTooManyRequests &&
			reponse.StatusCode != http.StatusRequestTimeout,
	}
}

/* ------------------------------------------------------------------ */
/* Journal                                                             */
/* ------------------------------------------------------------------ */

// Journal écrit le message dans la sortie du service au lieu de l'envoyer.
//
// C'est le transporteur retenu quand aucune clé n'est configurée. Le choix
// n'est pas anodin : sans lui, développer la boutique demanderait une clé
// d'API réelle, et la première erreur de code partirait vers de vraies
// adresses. Ici, rien ne quitte la machine, mais la file, les reprises et
// les gabarits fonctionnent exactement pareil.
type Journal struct{}

func (Journal) Nom() string { return "journal" }

func (Journal) Envoyer(_ context.Context, envoi Envoi) (string, error) {
	log.Printf("e-mail non envoyé (aucune clé Resend) | %s", envoi.Objet)
	return "", &ErreurFournisseur{
		Message:   "aucun fournisseur d’e-mail configuré",
		Definitif: true,
	}
}

// TransporteurDepuisEnv choisit Resend si une clé est là, le journal sinon.
func TransporteurDepuisEnv() Transporteur {
	if cle := strings.TrimSpace(os.Getenv("RESEND_API_KEY")); cle != "" {
		return NouveauResend(cle)
	}
	return Journal{}
}
