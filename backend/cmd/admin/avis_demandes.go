package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/kundello"
)

/*
 * File des demandes d'avis.
 *
 * Elle existe pour une raison précise : sans elle, savoir si une demande est
 * partie supposait d'ouvrir les journaux de l'hébergeur. Une intégration dont
 * on ne peut vérifier l'état que par les logs est une intégration qu'on
 * n'ose pas toucher.
 *
 * L'écran ne montre que ce que la boutique sait : ce qu'elle a transmis, et
 * ce que le service tiers a répondu. Il ne dit pas si la cliente a reçu
 * l'e-mail ni si elle a laissé un avis — cela se passe chez Kundello, et
 * prétendre le contraire donnerait une fausse assurance.
 */

type demandeAvis struct {
	ID           string `json:"id"`
	Email        string `json:"email"`
	Nom          string `json:"nom"`
	Commande     string `json:"commande"`
	Produits     int    `json:"produits"`
	Statut       string `json:"statut"`
	Tentatives   int    `json:"tentatives"`
	ProchainEcc  string `json:"prochainEssai,omitempty"`
	DerniereErr  string `json:"derniereErreur,omitempty"`
	CreeLe       string `json:"creeLe"`
	ModifieLe    string `json:"modifieLe"`
	ServiceDecrt string `json:"service"`
}

type fileAvisReponse struct {
	// Configure dit si la boutique a de quoi parler au service. C'est la
	// première question à poser devant une file qui ne bouge pas.
	Configure bool                `json:"configure"`
	Compteurs map[string]int      `json:"compteurs"`
	Demandes  []demandeAvis       `json:"demandes"`
	Limites   fileAvisExplication `json:"limites"`
}

type fileAvisExplication struct {
	Declencheur   string `json:"declencheur"`
	MaxTentatives int    `json:"maxTentatives"`
}

func fileAvisHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		reponse, err := lireFileAvis(r.Context(), db, strings.TrimSpace(r.URL.Query().Get("statut")))
		if err != nil {
			log.Printf("read review invitation queue: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "la file des demandes d’avis n’a pas pu être lue")
			return
		}
		httpx.JSON(w, http.StatusOK, reponse)
	}
}

func lireFileAvis(ctx context.Context, db *database.DB, statut string) (fileAvisReponse, error) {
	reponse := fileAvisReponse{
		Configure: kundello.ConfigurationDepuisEnv().Active(),
		Compteurs: map[string]int{},
		Demandes:  []demandeAvis{},
		Limites: fileAvisExplication{
			Declencheur:   "livree",
			MaxTentatives: kundello.MaxTentatives,
		},
	}

	compteurs, err := db.QueryContext(ctx,
		`SELECT status,count(*) FROM review_invitations GROUP BY status`)
	if err != nil {
		return reponse, err
	}
	defer compteurs.Close()
	for compteurs.Next() {
		var cle string
		var nombre int
		if err := compteurs.Scan(&cle, &nombre); err != nil {
			return reponse, err
		}
		reponse.Compteurs[cle] = nombre
	}
	if err := compteurs.Err(); err != nil {
		return reponse, err
	}

	// Le filtre est appliqué en SQL plutôt que côté navigateur: la file peut
	// porter des mois de commandes, et on n'en affiche qu'une page.
	requete := `SELECT id,service,email,first_name,last_name,order_number,products_json,
			status,attempts,next_attempt_at,last_error,created_at,updated_at
		FROM review_invitations`
	arguments := []any{}
	if statut != "" {
		requete += ` WHERE status=?`
		arguments = append(arguments, statut)
	}
	requete += ` ORDER BY created_at DESC LIMIT 100`

	rows, err := db.QueryContext(ctx, requete, arguments...)
	if err != nil {
		return reponse, err
	}
	defer rows.Close()
	for rows.Next() {
		var ligne demandeAvis
		var prenom, nom, produits string
		if err := rows.Scan(&ligne.ID, &ligne.ServiceDecrt, &ligne.Email, &prenom, &nom,
			&ligne.Commande, &produits, &ligne.Statut, &ligne.Tentatives,
			&ligne.ProchainEcc, &ligne.DerniereErr, &ligne.CreeLe, &ligne.ModifieLe); err != nil {
			return reponse, err
		}
		ligne.Nom = strings.TrimSpace(prenom + " " + nom)
		var liste []kundello.Produit
		if err := json.Unmarshal([]byte(produits), &liste); err == nil {
			ligne.Produits = len(liste)
		}
		// Une demande aboutie ou abandonnée n'a plus d'essai à venir: montrer
		// une date dans ce cas laisserait croire qu'il se passera encore
		// quelque chose.
		if ligne.Statut != kundello.StatutEnAttente {
			ligne.ProchainEcc = ""
		}
		reponse.Demandes = append(reponse.Demandes, ligne)
	}
	return reponse, rows.Err()
}

/*
 * Relancer une demande abandonnée.
 *
 * Après six échecs, une demande est abandonnée et ne repart plus seule. Sans
 * ce geste, corriger la cause d'une panne ne servirait à rien pour les
 * commandes déjà passées: elles resteraient définitivement sans demande
 * d'avis, et la seule issue serait d'écrire dans la base à la main.
 *
 * Le compteur d'essais est remis à zéro, sinon la demande relancée serait
 * abandonnée au premier échec suivant. La clé d'idempotence n'est pas touchée:
 * c'est la même demande qu'on rejoue, pas une nouvelle.
 */
func avisRelancerHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		resultat, err := db.ExecContext(r.Context(), `UPDATE review_invitations
			SET status='en-attente', attempts=0, next_attempt_at=?, last_error='',
			    updated_at=CURRENT_TIMESTAMP
			WHERE id=? AND status<>'envoye'`,
			time.Now().UTC().Format(time.RFC3339), r.PathValue("id"))
		if err != nil {
			log.Printf("retry review invitation: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "la demande n’a pas pu être relancée")
			return
		}
		if lignes, _ := resultat.RowsAffected(); lignes == 0 {
			// Soit la demande n'existe pas, soit elle est déjà partie. Dans
			// les deux cas, la relancer n'a pas de sens.
			httpx.Error(w, http.StatusNotFound, "aucune demande à relancer sous cet identifiant")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]string{"statut": "en-attente"})
	}
}
