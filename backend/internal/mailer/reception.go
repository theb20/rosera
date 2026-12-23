package mailer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
)

// Recepteur va chercher un message reçu par le fournisseur.
//
// Il est distinct de Transporteur parce que recevoir et envoyer ne vont pas
// toujours de pair : le journal de développement sait feindre un envoi, mais
// rien ne peut feindre un message que personne n'a écrit.
type Recepteur interface {
	Recevoir(ctx context.Context, id string) (Recu, error)
}

// Recu est un message entrant, tel que le fournisseur le rend.
type Recu struct {
	De    string
	Objet string
	HTML  string
	Texte string
	// Nombre de pièces jointes, et rien d'autre : elles ne sont pas
	// réexpédiées, mais la maison doit savoir qu'elles existent.
	PiecesJointes int
}

// tailleRecueMax borne la mémoire qu'un seul message peut prendre.
//
// Les images collées dans le corps reviennent encodées dans le HTML : la
// limite doit laisser passer quelques photos de produit, sans permettre à un
// inconnu de faire tomber le service en écrivant un message énorme.
const tailleRecueMax = 32 << 20

// Recevoir lit le contenu complet d'un message entrant.
//
// Les erreurs ne citent que le statut, jamais la réponse : elles finissent
// dans les journaux, et la réponse est du courrier de cliente.
func (r *Resend) Recevoir(ctx context.Context, id string) (Recu, error) {
	if strings.TrimSpace(id) == "" {
		return Recu{}, errors.New("identifiant de message reçu manquant")
	}
	requete, err := http.NewRequestWithContext(ctx, http.MethodGet, r.url+"/receiving/"+url.PathEscape(id), nil)
	if err != nil {
		return Recu{}, err
	}
	requete.Header.Set("Authorization", "Bearer "+r.cle)

	reponse, err := r.client.Do(requete)
	if err != nil {
		return Recu{}, err
	}
	defer reponse.Body.Close()
	if reponse.StatusCode != http.StatusOK {
		return Recu{}, fmt.Errorf("lecture du message reçu refusée par le fournisseur: statut %d", reponse.StatusCode)
	}
	lu, err := io.ReadAll(io.LimitReader(reponse.Body, tailleRecueMax+1))
	if err != nil {
		return Recu{}, fmt.Errorf("lecture du message reçu interrompue: %w", err)
	}
	if len(lu) > tailleRecueMax {
		return Recu{}, errors.New("message reçu trop volumineux")
	}

	var message struct {
		From        string            `json:"from"`
		Subject     string            `json:"subject"`
		HTML        string            `json:"html"`
		Text        string            `json:"text"`
		Attachments []json.RawMessage `json:"attachments"`
	}
	if err := json.Unmarshal(lu, &message); err != nil {
		return Recu{}, errors.New("message reçu illisible")
	}
	return Recu{
		De: message.From, Objet: message.Subject, HTML: message.HTML, Texte: message.Text,
		PiecesJointes: len(message.Attachments),
	}, nil
}

// RecepteurDepuisEnv rend nil sans clé : l'appelant doit pouvoir dire que la
// réception n'est pas configurée plutôt que d'essuyer un refus à chaque appel.
func RecepteurDepuisEnv() Recepteur {
	if cle := strings.TrimSpace(os.Getenv("RESEND_API_KEY")); cle != "" {
		return NouveauResend(cle)
	}
	return nil
}
