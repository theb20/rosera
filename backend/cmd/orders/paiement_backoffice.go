package main

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
	"github.com/theb20/rosera/backend/internal/httpx"
)

// Ce que le back-office voit du paiement en ligne.
//
// Deux écrans, deux questions. « Est-ce branché, et sur quel monde ? », à
// laquelle l'état de configuration répond. Et « qu'est-il arrivé à ce
// paiement ? », à laquelle répondent la liste des tentatives et celle des
// rappels reçus.
//
// Ce que ces réponses ne contiennent jamais : les clés, le secret de
// signature, l'adresse de la passerelle. Le back-office n'en a pas besoin
// pour diagnostiquer, et une clé affichée sur un écran est une clé qui finit
// dans une capture d'écran. L'écran reçoit des codes stables et écrit
// lui-même les phrases à lire.

// EtatPaiementEnLigne dit ce qui est branché, sans rien livrer de secret.
type EtatPaiementEnLigne struct {
	Actif bool `json:"active"`
	// Sandbox vient du préfixe des clés, et c'est la seule chose qui sépare
	// l'essai du réel chez GeniusPay: il n'y a pas d'hôte distinct. L'écran
	// doit le dire franchement, c'est le piège le plus coûteux du
	// prestataire.
	Sandbox          bool   `json:"sandbox"`
	WebhookConfigure bool   `json:"webhookConfigured"`
	Devise           string `json:"currency"`
	MontantMinimum   int64  `json:"minimumAmount"`
	ReconcileMinutes int    `json:"reconcileMinutes"`
	// Avertissement porte un code stable quand la configuration mérite un
	// regard. Vide le reste du temps.
	Avertissement string `json:"warning,omitempty"`
}

// TentativePaiement est une ligne de payment_intents, vue du back-office.
type TentativePaiement struct {
	ID          string `json:"id"`
	Commande    string `json:"orderNumber"`
	Reference   string `json:"reference,omitempty"`
	Montant     int64  `json:"amount"`
	Devise      string `json:"currency"`
	Methode     string `json:"method,omitempty"`
	Statut      string `json:"status"`
	Tentatives  int    `json:"attempts"`
	CodeErreur  string `json:"errorCode,omitempty"`
	Detail      string `json:"errorDetail,omitempty"`
	CheckoutURL string `json:"checkoutUrl,omitempty"`
	CreeLe      string `json:"createdAt"`
	ModifieLe   string `json:"updatedAt"`
	// Encaisse dit si un mouvement existe au registre pour cette référence.
	// C'est la question que l'on se pose réellement devant cet écran: une
	// tentative « aboutie » sans encaissement est exactement le cas qu'il
	// faut voir.
	Encaisse bool `json:"settled"`
}

// PageTentatives est le lot rendu, avec de quoi afficher un résumé.
type PageTentatives struct {
	Tentatives []TentativePaiement `json:"items"`
	Total      int                 `json:"total"`
	Limite     int                 `json:"limit"`
	Decalage   int                 `json:"offset"`
	ParStatut  map[string]int      `json:"byStatus"`
}

// RappelRecu est une ligne de payment_webhook_events.
type RappelRecu struct {
	ID        string `json:"id"`
	Evenement string `json:"event"`
	Reference string `json:"reference,omitempty"`
	RecuLe    string `json:"receivedAt"`
	TraiteLe  string `json:"processedAt,omitempty"`
	Issue     string `json:"outcome,omitempty"`
}

const (
	limiteTentativesParDefaut = 50
	limiteTentativesMax       = 200
)

// etatPaiementEnLigne sert l'état de la configuration.
func etatPaiementEnLigne(pass passerelle) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		if pass == nil {
			httpx.JSON(w, http.StatusOK, EtatPaiementEnLigne{
				Devise: "XOF", MontantMinimum: geniuspay.MontantMinimum,
				Avertissement: "non-configure",
			})
			return
		}
		config := pass.Configuration()
		etat := EtatPaiementEnLigne{
			Actif:            config.Active(),
			Sandbox:          config.Sandbox(),
			WebhookConfigure: strings.TrimSpace(config.SecretWebhook) != "",
			Devise:           config.Devise,
			MontantMinimum:   geniuspay.MontantMinimum,
			ReconcileMinutes: int(intervalleReconciliation().Minutes()),
		}
		switch {
		case !etat.Actif:
			etat.Avertissement = "non-configure"
		case !etat.WebhookConfigure:
			// Sans secret, les rappels sont tous refusés: les encaissements
			// n'arriveraient que par la réconciliation, avec un retard
			// pouvant aller jusqu'à son intervalle. Cela se dit.
			etat.Avertissement = "webhook-absent"
		case etat.ReconcileMinutes == 0:
			etat.Avertissement = "reconciliation-eteinte"
		case !etat.Sandbox:
			// Pas une erreur: un rappel. L'écran affiche que chaque
			// paiement est désormais un vrai débit.
			etat.Avertissement = "mode-reel"
		}
		httpx.JSON(w, http.StatusOK, etat)
	}
}

// tentativesPaiement sert la liste des tentatives.
func tentativesPaiement(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		limite := entierBorne(r.URL.Query().Get("limit"), limiteTentativesParDefaut, 1, limiteTentativesMax)
		decalage := entierBorne(r.URL.Query().Get("offset"), 0, 0, 1<<20)
		statut := strings.TrimSpace(r.URL.Query().Get("status"))
		if statut != "" && !statutIntentionConnu(statut) {
			httpx.Error(w, http.StatusBadRequest, "unknown payment attempt status")
			return
		}

		// Le compte par statut est la première chose que l'on regarde: il dit
		// s'il y a quelque chose à regarder. Il porte sur toute la table,
		// jamais sur la page affichée.
		parStatut := map[string]int{}
		rows, err := db.QueryContext(r.Context(),
			`SELECT status,count(*) FROM payment_intents WHERE provider=? GROUP BY status`,
			fournisseurGeniusPay)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count payment attempts")
			return
		}
		for rows.Next() {
			var cle string
			var nombre int
			if err := rows.Scan(&cle, &nombre); err != nil {
				rows.Close()
				httpx.Error(w, http.StatusInternalServerError, "could not count payment attempts")
				return
			}
			parStatut[cle] = nombre
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not count payment attempts")
			return
		}

		total := 0
		for cle, nombre := range parStatut {
			if statut == "" || cle == statut {
				total += nombre
			}
		}

		// `settled` se lit au registre, pas dans l'intention: c'est tout
		// l'intérêt de cet écran de pouvoir les comparer.
		requete := `SELECT i.id,COALESCE(o.number,''),i.provider_reference,i.amount,i.currency,
			i.method,i.status,i.attempts,i.error_code,i.error_detail,i.checkout_url,
			i.created_at,i.updated_at,
			EXISTS(SELECT 1 FROM payments p
			       WHERE p.provider=i.provider AND p.provider_reference=i.provider_reference
			         AND p.kind=? AND p.status='paid' AND i.provider_reference<>'')
			FROM payment_intents i
			LEFT JOIN orders o ON o.id=i.order_id
			WHERE i.provider=?`
		arguments := []any{mouvementEncaissement, fournisseurGeniusPay}
		if statut != "" {
			requete += ` AND i.status=?`
			arguments = append(arguments, statut)
		}
		requete += ` ORDER BY i.created_at DESC LIMIT ? OFFSET ?`
		arguments = append(arguments, limite, decalage)

		lignes, err := db.QueryContext(r.Context(), requete, arguments...)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not list payment attempts")
			return
		}
		defer lignes.Close()
		page := PageTentatives{
			Tentatives: []TentativePaiement{},
			Total:      total, Limite: limite, Decalage: decalage, ParStatut: parStatut,
		}
		for lignes.Next() {
			var t TentativePaiement
			if err := lignes.Scan(&t.ID, &t.Commande, &t.Reference, &t.Montant, &t.Devise,
				&t.Methode, &t.Statut, &t.Tentatives, &t.CodeErreur, &t.Detail,
				&t.CheckoutURL, &t.CreeLe, &t.ModifieLe, &t.Encaisse); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read payment attempts")
				return
			}
			page.Tentatives = append(page.Tentatives, t)
		}
		if err := lignes.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read payment attempts")
			return
		}
		httpx.JSON(w, http.StatusOK, page)
	}
}

// rappelsPaiement sert les derniers rappels reçus.
//
// C'est l'écran que l'on ouvre quand une cliente affirme avoir payé: il dit
// si le prestataire a prévenu, et ce que nous en avons fait.
func rappelsPaiement(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}
		limite := entierBorne(r.URL.Query().Get("limit"), limiteTentativesParDefaut, 1, limiteTentativesMax)
		reference := strings.TrimSpace(r.URL.Query().Get("reference"))

		requete := `SELECT id,event,provider_reference,received_at,processed_at,outcome
			FROM payment_webhook_events WHERE provider=?`
		arguments := []any{fournisseurGeniusPay}
		if reference != "" {
			requete += ` AND provider_reference=?`
			arguments = append(arguments, reference)
		}
		requete += ` ORDER BY received_at DESC LIMIT ?`
		arguments = append(arguments, limite)

		rows, err := db.QueryContext(r.Context(), requete, arguments...)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not list webhook events")
			return
		}
		defer rows.Close()
		rappels := []RappelRecu{}
		for rows.Next() {
			var item RappelRecu
			if err := rows.Scan(&item.ID, &item.Evenement, &item.Reference,
				&item.RecuLe, &item.TraiteLe, &item.Issue); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not read webhook events")
				return
			}
			rappels = append(rappels, item)
		}
		if err := rows.Err(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not read webhook events")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"items": rappels, "total": len(rappels)})
	}
}

func statutIntentionConnu(statut string) bool {
	switch statut {
	case intentionCreation, intentionIncertain, intentionEnCours,
		intentionAbouti, intentionEchoue, intentionExpire, intentionAnnule:
		return true
	}
	return false
}

func entierBorne(brut string, defaut, minimum, maximum int) int {
	valeur, err := strconv.Atoi(strings.TrimSpace(brut))
	if err != nil || valeur < minimum || valeur > maximum {
		return defaut
	}
	return valeur
}
