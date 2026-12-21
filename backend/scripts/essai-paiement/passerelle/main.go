// Fausse passerelle GeniusPay, et fausse authentification, pour éprouver la
// chaîne de paiement sans compte marchand.
//
// Elle parle comme la vraie d'après sa documentation : enveloppe
// « {success, data} », authentification par les deux en-têtes X-API-Key et
// X-API-Secret, référence engendrée par le serveur et rendue seulement dans
// la réponse, rappels signés en HMAC-SHA256 sur « horodatage.corps ».
//
// Ce qu'elle fait et qu'aucun test unitaire ne fait : émettre un vrai rappel
// HTTP signé vers le vrai service des commandes. C'est ce passage-là qui
// casserait en silence si un proxy touchait au corps de la requête, et le
// symptôme serait des paiements encaissés chez le prestataire mais invisibles
// dans la boutique.
//
// Elle sait aussi mal se comporter, parce que c'est là que tout se joue :
//
//   - /pilote/panne?actif=1 coupe la connexion en pleine création, sans
//     répondre. C'est le cas qui rend une tentative « incertaine » et que la
//     boutique ne doit JAMAIS rejouer.
//   - /pilote/regler/{ref}?rappel=0 règle un paiement sans prévenir la
//     boutique. C'est le webhook perdu, que seule l'horloge rattrape.
//   - /pilote/regler/{ref}?statut=failed fait mentir le rappel : il annonce
//     un succès que la relecture de l'API dément.
package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// SecretWebhook est repris tel quel par le scénario: les deux doivent
// s'accorder, sinon tous les rappels sont refusés — ce qui est précisément
// le comportement voulu en cas de désaccord.
const SecretWebhook = "whsec_essai_bout_en_bout"

// JetonAdmin est le seul jeton que la fausse authentification reconnaît.
const JetonAdmin = "jeton-admin-essai"

type paiement struct {
	Reference   string         `json:"reference"`
	Statut      string         `json:"status"`
	Montant     float64        `json:"amount"`
	Devise      string         `json:"currency"`
	URLCheckout string         `json:"checkout_url"`
	Methode     string         `json:"payment_method"`
	Expire      string         `json:"expires_at"`
	Metadonnees map[string]any `json:"metadata"`
}

var (
	verrou    sync.Mutex
	paiements = map[string]*paiement{}
	compteur  int
	enPanne   bool
)

func main() {
	if len(os.Args) < 4 {
		log.Fatal("usage: passerelle <port-auth> <port-passerelle> <url-du-service-des-commandes>")
	}
	portAuth, portPasserelle, urlCommandes := os.Args[1], os.Args[2], os.Args[3]

	pret := make(chan struct{})
	go servirAuthentification(portAuth, pret)
	<-pret

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/merchant/payments", func(w http.ResponseWriter, r *http.Request) {
		if !clesPresentes(w, r) {
			return
		}
		switch r.Method {
		case http.MethodPost:
			creer(w, r, portPasserelle)
		case http.MethodGet:
			lister(w)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	})
	mux.HandleFunc("/api/v1/merchant/payments/", func(w http.ResponseWriter, r *http.Request) {
		if !clesPresentes(w, r) {
			return
		}
		reference := strings.TrimPrefix(r.URL.Path, "/api/v1/merchant/payments/")
		verrou.Lock()
		p, connu := paiements[reference]
		verrou.Unlock()
		if !connu {
			repondreErreur(w, http.StatusNotFound, "TRANSACTION_NOT_FOUND", "paiement inconnu")
			return
		}
		repondre(w, p)
	})

	mux.HandleFunc("/pilote/regler/", func(w http.ResponseWriter, r *http.Request) {
		reference := strings.TrimPrefix(r.URL.Path, "/pilote/regler/")
		statut := r.URL.Query().Get("statut")
		if statut == "" {
			statut = "completed"
		}
		verrou.Lock()
		p, connu := paiements[reference]
		if connu {
			p.Statut = statut
		}
		verrou.Unlock()
		if !connu {
			http.Error(w, "paiement inconnu", http.StatusNotFound)
			return
		}
		if r.URL.Query().Get("rappel") == "0" {
			fmt.Fprintln(w, "réglé sans rappel")
			return
		}
		if err := emettreRappel(urlCommandes, p); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		fmt.Fprintln(w, "rappel émis")
	})

	mux.HandleFunc("/pilote/panne", func(w http.ResponseWriter, r *http.Request) {
		verrou.Lock()
		enPanne = r.URL.Query().Get("actif") == "1"
		verrou.Unlock()
		fmt.Fprintln(w, "ok")
	})

	log.Printf("fausse passerelle GeniusPay sur :%s", portPasserelle)
	log.Fatal(http.ListenAndServe(":"+portPasserelle, mux))
}

// servirAuthentification répond à /v1/auth/me, que authz interroge.
//
// Le canal `pret` existe pour une raison apprise à la dure: sans lui, le
// scénario lance sa première requête d'administration avant que ce serveur
// n'écoute, la tarification est refusée, et tout le reste s'effondre sur une
// cause qui n'a rien à voir avec le paiement.
func servirAuthentification(port string, pret chan<- struct{}) {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/auth/me", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+JetonAdmin {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"email":"gerante@rosera.test","role":"proprietaire","permissions":null}`)
	})
	serveur := &http.Server{Addr: ":" + port, Handler: mux}
	ecoute, err := net.Listen("tcp", serveur.Addr)
	if err != nil {
		log.Fatalf("fausse authentification: %v", err)
	}
	log.Printf("fausse authentification sur :%s", port)
	close(pret)
	log.Fatal(serveur.Serve(ecoute))
}

func clesPresentes(w http.ResponseWriter, r *http.Request) bool {
	// Les clés doivent voyager en en-tête, jamais dans l'URL.
	if r.Header.Get("X-API-Key") == "" || r.Header.Get("X-API-Secret") == "" {
		repondreErreur(w, http.StatusUnauthorized, "MISSING_API_KEY", "clés absentes")
		return false
	}
	return true
}

func creer(w http.ResponseWriter, r *http.Request, portPasserelle string) {
	verrou.Lock()
	coupure := enPanne
	verrou.Unlock()
	if coupure {
		// On coupe la connexion sans répondre. Le client ne saura pas si la
		// transaction existe, et c'est exactement l'impasse que
		// `payment_intents` est là pour trancher.
		if hijacker, ok := w.(http.Hijacker); ok {
			if conn, _, err := hijacker.Hijack(); err == nil {
				conn.Close()
				return
			}
		}
		repondreErreur(w, http.StatusBadGateway, "", "coupure simulée")
		return
	}

	var corps struct {
		Montant     float64        `json:"amount"`
		Devise      string         `json:"currency"`
		Methode     string         `json:"payment_method"`
		Metadonnees map[string]any `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&corps); err != nil {
		repondreErreur(w, http.StatusBadRequest, "VALIDATION_ERROR", "corps illisible")
		return
	}
	// Le plancher documenté. La boutique le vérifie déjà de son côté; on le
	// vérifie ici aussi pour que les deux contrôles ne divergent pas sans
	// qu'on s'en aperçoive.
	if corps.Montant < 200 {
		repondreErreur(w, http.StatusBadRequest, "VALIDATION_ERROR", "montant sous le minimum")
		return
	}

	verrou.Lock()
	compteur++
	reference := fmt.Sprintf("MTX-%06d", compteur)
	p := &paiement{
		Reference:   reference,
		Statut:      "pending",
		Montant:     corps.Montant,
		Devise:      corps.Devise,
		URLCheckout: "http://localhost:" + portPasserelle + "/page-de-paiement/" + reference,
		Methode:     corps.Methode,
		Expire:      time.Now().Add(24 * time.Hour).UTC().Format(time.RFC3339),
		Metadonnees: corps.Metadonnees,
	}
	paiements[reference] = p
	verrou.Unlock()

	log.Printf("paiement créé: %s (%.0f %s) metadata=%v", reference, p.Montant, p.Devise, p.Metadonnees)
	repondre(w, p)
}

func lister(w http.ResponseWriter) {
	verrou.Lock()
	liste := make([]*paiement, 0, len(paiements))
	for _, p := range paiements {
		liste = append(liste, p)
	}
	verrou.Unlock()
	repondre(w, liste)
}

func emettreRappel(urlCommandes string, p *paiement) error {
	rappel := map[string]any{
		// Un identifiant unique par émission: c'est ce qui permet au scénario
		// de distinguer la déduplication par événement de celle par référence.
		"id":        "evt-" + p.Reference + "-" + strconv.FormatInt(time.Now().UnixNano(), 36),
		"event":     "payment.success",
		"timestamp": time.Now().Unix(),
		"data": map[string]any{
			"object":    "payment",
			"reference": p.Reference,
			"amount":    p.Montant,
			"currency":  p.Devise,
			"status":    p.Statut,
			"metadata":  p.Metadonnees,
		},
		"environment": "sandbox",
	}
	corps, err := json.Marshal(rappel)
	if err != nil {
		return err
	}
	horodatage := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(SecretWebhook))
	mac.Write([]byte(horodatage))
	mac.Write([]byte("."))
	mac.Write(corps)

	requete, err := http.NewRequest(http.MethodPost,
		urlCommandes+"/v1/orders/paiements/geniuspay", bytes.NewReader(corps))
	if err != nil {
		return err
	}
	requete.Header.Set("Content-Type", "application/json")
	requete.Header.Set("X-Webhook-Signature", hex.EncodeToString(mac.Sum(nil)))
	requete.Header.Set("X-Webhook-Timestamp", horodatage)
	requete.Header.Set("X-Webhook-Event", "payment.success")

	reponse, err := http.DefaultClient.Do(requete)
	if err != nil {
		return err
	}
	defer reponse.Body.Close()
	lu, _ := io.ReadAll(io.LimitReader(reponse.Body, 4<<10))
	log.Printf("rappel %s → %d %s", p.Reference, reponse.StatusCode, strings.TrimSpace(string(lu)))
	if reponse.StatusCode != http.StatusOK {
		return fmt.Errorf("le service des commandes a répondu %d", reponse.StatusCode)
	}
	return nil
}

func repondre(w http.ResponseWriter, donnees any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": donnees})
}

func repondreErreur(w http.ResponseWriter, code int, codeErreur, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"success": false,
		"error":   map[string]string{"code": codeErreur, "message": message},
	})
}
