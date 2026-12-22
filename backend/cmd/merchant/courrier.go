package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"
)

// Courrier de décision au marchand.
//
// Le portail affiche déjà le statut et le motif ; encore faut-il y aller. Un
// marchand qui attend une réponse ne rafraîchit pas une page pendant trois
// jours : sans e-mail, un refus reste invisible jusqu'à ce qu'il téléphone.
//
// Ce service vit sur sa propre base : il ne peut pas écrire dans la file
// d'envoi, qui appartient au service notifications. Il lui transmet donc les
// faits — qui, quelle version, quel motif — et c'est là-bas que le message
// est rédigé et mis en file.
//
// L'envoi n'est jamais bloquant pour l'administrateur qui a tranché : la
// décision est déjà enregistrée et vaut par elle-même. Un courrier qui ne
// part pas est journalisé, pas remonté en erreur — refuser un rejet déjà
// commis ne ferait que l'effacer de l'écran sans l'effacer de la base.

type decisionMarchandCourrier struct {
	Evenement  string `json:"event"`
	RevisionID string `json:"revisionId"`
	Email      string `json:"email"`
	Nom        string `json:"name"`
	Version    int    `json:"version"`
	Motif      string `json:"note"`
	Produits   int    `json:"products"`
}

// previenirMarchand met en file l'e-mail de décision, sans faire attendre
// l'appelant au-delà de quelques secondes.
func (s *service) previenirMarchand(ctx context.Context, decision decisionMarchandCourrier) {
	if s.notificationsURL == "" || s.serviceToken == "" {
		// Déploiement sans service de notifications : le portail reste la
		// seule source, et c'est un choix d'exploitation, pas une anomalie.
		return
	}
	if strings.TrimSpace(decision.Email) == "" {
		log.Printf("décision %q sur %s: aucune adresse marchande", decision.Evenement, decision.RevisionID)
		return
	}
	corps, err := json.Marshal(decision)
	if err != nil {
		log.Printf("décision %q sur %s non encodée: %v", decision.Evenement, decision.RevisionID, err)
		return
	}
	// Le contexte de la requête HTTP d'origine est déjà en train de se
	// terminer : on garde ses valeurs, pas son annulation.
	ctx, annuler := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer annuler()

	request, err := http.NewRequestWithContext(ctx, http.MethodPost,
		s.notificationsURL+"/v1/notifications/catalogue-marchand", bytes.NewReader(corps))
	if err != nil {
		log.Printf("décision %q sur %s non transmise: %v", decision.Evenement, decision.RevisionID, err)
		return
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Rosera-Service-Token", s.serviceToken)
	response, err := s.httpClient.Do(request)
	if err != nil {
		log.Printf("décision %q sur %s non transmise: %v", decision.Evenement, decision.RevisionID, err)
		return
	}
	defer response.Body.Close()
	if response.StatusCode >= 300 {
		log.Printf("décision %q sur %s refusée par les notifications: %s",
			decision.Evenement, decision.RevisionID, response.Status)
	}
}

// destinataireMarchand lit l'adresse et le nom du compte à prévenir.
func (s *service) destinataireMarchand(ctx context.Context, merchantID string) (email, nom string, err error) {
	if err := s.db.QueryRowContext(ctx,
		`SELECT email, name FROM merchant_accounts WHERE id = $1`, merchantID).Scan(&email, &nom); err != nil {
		return "", "", fmt.Errorf("lire le compte marchand: %w", err)
	}
	return email, nom, nil
}
