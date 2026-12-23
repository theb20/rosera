package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

// Gestion des clientes par le back-office.
//
// Routes, toutes réservées à l'administration et montées sur le préfixe
// « /v1/customers/ ». Les chemins des comptes clientes (/accounts,
// /sessions) sont enregistrés à part, littéralement, et l'emportent donc sur
// ce préfixe.
//
//	GET    /v1/customers/{id}              fiche complète
//	PUT    /v1/customers/{id}              identité et consentements
//	DELETE /v1/customers/{id}?mode=…       anonymiser | supprimer
//	POST   /v1/customers/{id}/statut       bloquer | debloquer
//	DELETE /v1/customers/{id}/sessions     fermer toutes les sessions
//	POST   /v1/customers/{id}/notes        ajouter une note interne
//	DELETE /v1/customers/{id}/notes/{note} retirer une note
//	PUT    /v1/customers/{id}/etiquettes   remplacer les étiquettes
//	DELETE /v1/customers/{id}/suppression  rouvrir l'envoi d'e-mails
//	GET    /v1/customers/{id}/donnees      export des données personnelles
const (
	customersPath = "/v1/customers"

	statutActif     = "actif"
	statutBloque    = "bloque"
	statutAnonymise = "anonymise"

	// Marqueur rangé dans la colonne email d'une fiche anonymisée. Sans
	// arobase: aucune route d'envoi ne pourra jamais le prendre pour une
	// adresse.
	marqueurAnonyme = "anonymise:"

	noteMax         = 2000
	etiquetteMax    = 40
	etiquettesMax   = 20
	raisonMax       = 300
	historiqueLimit = 50
)

// AdminCustomer est une ligne de la liste des clientes.
//
// Elle porte à la fois l'état du compte et le résumé commercial: la liste
// doit permettre de décider sans ouvrir chaque fiche.
type AdminCustomer struct {
	ID                      string             `json:"id"`
	Email                   string             `json:"email"`
	FirstName               string             `json:"firstName"`
	LastName                string             `json:"lastName"`
	Phone                   string             `json:"phone"`
	CreatedAt               string             `json:"createdAt"`
	UpdatedAt               string             `json:"updatedAt,omitempty"`
	Status                  string             `json:"status"`
	StatusReason            string             `json:"statusReason,omitempty"`
	StatusChangedAt         string             `json:"statusChangedAt,omitempty"`
	Newsletter              bool               `json:"newsletter"`
	SMS                     bool               `json:"sms"`
	HasAccount              bool               `json:"hasAccount"`
	Tags                    []string           `json:"tags"`
	Orders                  int                `json:"orders"`
	Spent                   int64              `json:"spent"`
	NonCancelledOrders      int                `json:"nonCancelledOrders"`
	LastNonCancelledOrderAt string             `json:"lastNonCancelledOrderAt,omitempty"`
	SpendingByCurrency      []customerSpending `json:"spendingByCurrency"`
	LastOrderAt             string             `json:"lastOrderAt,omitempty"`
	// Raison pour laquelle on n'écrit plus à cette adresse: rebond, plainte
	// ou désabonnement. Vide quand l'envoi est ouvert.
	Suppressed string `json:"suppressed,omitempty"`
}

type customerSpending struct {
	Currency   string `json:"currency"`
	Spent      int64  `json:"spent"`
	PaidOrders int    `json:"paidOrders"`
}

type customerNote struct {
	ID        string `json:"id"`
	Author    string `json:"author"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
}

type customerOrderLine struct {
	ID            string `json:"id"`
	Number        string `json:"number"`
	Status        string `json:"status"`
	PricingStatus string `json:"pricingStatus"`
	Paid          bool   `json:"paid"`
	Total         int64  `json:"total"`
	Currency      string `json:"currency"`
	PlacedAt      string `json:"placedAt"`
}

type customerReviewLine struct {
	ID        string `json:"id"`
	ProductID string `json:"productId"`
	Rating    int    `json:"rating"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	CreatedAt string `json:"createdAt"`
}

type customerEmailLine struct {
	ID        string `json:"id"`
	Template  string `json:"template"`
	Subject   string `json:"subject"`
	Status    string `json:"status"`
	Attempts  int    `json:"attempts"`
	LastError string `json:"lastError,omitempty"`
	CreatedAt string `json:"createdAt"`
}

type customerSessionLine struct {
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt"`
}

type customerAuditLine struct {
	ID        string          `json:"id"`
	Actor     string          `json:"actor"`
	Action    string          `json:"action"`
	Payload   json.RawMessage `json:"payload"`
	CreatedAt string          `json:"createdAt"`
}

// CustomerDetail est la fiche complète: l'état du compte, et tout ce que la
// base sait rattacher à cette personne.
type CustomerDetail struct {
	AdminCustomer
	Notes    []customerNote        `json:"notes"`
	OrderLog []customerOrderLine   `json:"orderLog"`
	Reviews  []customerReviewLine  `json:"reviews"`
	Emails   []customerEmailLine   `json:"emails"`
	Sessions []customerSessionLine `json:"sessions"`
	Audit    []customerAuditLine   `json:"audit"`
}

// customerByID aiguille tout ce qui vise une cliente précise.
func customerByID(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireAdmin(w, r) {
			return
		}
		reste := strings.Trim(strings.TrimPrefix(r.URL.Path, customersPath+"/"), "/")
		if reste == "" {
			httpx.Error(w, http.StatusNotFound, "customer not found")
			return
		}
		parts := strings.Split(reste, "/")
		id := parts[0]
		switch {
		case len(parts) == 1:
			switch r.Method {
			case http.MethodGet:
				lireFiche(db, w, r, id)
			case http.MethodPut:
				modifierCliente(db, w, r, id)
			case http.MethodDelete:
				effacerCliente(db, w, r, id)
			default:
				httpx.Error(w, http.StatusMethodNotAllowed, "method not allowed")
			}
		case len(parts) == 2 && parts[1] == "statut" && r.Method == http.MethodPost:
			changerStatut(db, w, r, id)
		case len(parts) == 2 && parts[1] == "sessions" && r.Method == http.MethodDelete:
			fermerSessions(db, w, r, id)
		case len(parts) == 2 && parts[1] == "notes" && r.Method == http.MethodPost:
			ajouterNote(db, w, r, id)
		case len(parts) == 3 && parts[1] == "notes" && r.Method == http.MethodDelete:
			retirerNote(db, w, r, id, parts[2])
		case len(parts) == 2 && parts[1] == "etiquettes" && r.Method == http.MethodPut:
			poserEtiquettes(db, w, r, id)
		case len(parts) == 2 && parts[1] == "suppression" && r.Method == http.MethodDelete:
			rouvrirEnvoi(db, w, r, id)
		case len(parts) == 2 && parts[1] == "donnees" && r.Method == http.MethodGet:
			exporterDonnees(db, w, r, id)
		default:
			httpx.Error(w, http.StatusNotFound, "customer route not found")
		}
	}
}

// fichePosable lit l'état d'une fiche avant d'y attacher quelque chose, et
// refuse une fiche anonymisée.
//
// L'anonymisation a effacé notes et étiquettes; y en reposer reconstituerait
// une donnée sur quelqu'un qui a précisément demandé l'effacement. L'écran
// masque déjà ces gestes, mais un écran n'est pas un garde: la route est
// ouverte à qui sait l'appeler.
func fichePosable(ctx context.Context, tx *sql.Tx, w http.ResponseWriter, id string) bool {
	var statut string
	err := tx.QueryRowContext(ctx, `SELECT status FROM customers WHERE id=?`, id).Scan(&statut)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return false
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return false
	}
	if statut == statutAnonymise {
		httpx.Error(w, http.StatusConflict, "this customer has been anonymised")
		return false
	}
	return true
}

// acteur rend l'adresse de l'administrateur à l'origine de l'appel, pour le
// journal et pour la signature des notes. Le service d'authentification peut
// ne pas la donner: on retombe alors sur un acteur générique plutôt que
// d'échouer, la route étant déjà protégée par ailleurs.
func acteur(r *http.Request) string {
	email, _, err := authz.Identite(r)
	if err != nil || strings.TrimSpace(email) == "" {
		return "admin"
	}
	return strings.TrimSpace(email)
}

// journaliser écrit l'acte au journal d'audit, dans la transaction qui le
// réalise. Dans la même transaction, et non après: un acte enregistré sans
// sa trace, ou l'inverse, est pire que pas de journal du tout.
func journaliser(ctx context.Context, tx *sql.Tx, acteur, action, clientID string, details map[string]any) error {
	id, err := randomID()
	if err != nil {
		return err
	}
	if details == nil {
		details = map[string]any{}
	}
	charge, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,?,?,'customer',?,?)`, id, acteur, action, clientID, string(charge))
	return err
}

// Le total dépensé ne compte que ce qui est réellement encaissé: commande
// non annulée, tarif confirmé, et un paiement « paid » enregistré. Les trois
// conditions ensemble, car une commande confirmée mais impayée gonflerait le
// chiffre d'une cliente qui n'a rien réglé.
const conditionPayee = `o.status<>'annulee' AND o.pricing_status='confirmed'
	AND EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.status='paid')`

// Les commandes se rattachent par identifiant, ou à défaut par l'adresse
// figée dans la commande: une commande passée avant la création du compte,
// ou saisie à la main, n'a pas de customer_id mais appartient bien à cette
// personne.
const jointureCommandes = `(o.customer_id=c.id OR (c.email<>'' AND
	lower(json_extract(o.customer_snapshot,'$.email'))=lower(c.email)))`

const commandesNonAnnulees = `(SELECT count(*) FROM orders o WHERE ` + jointureCommandes + ` AND o.status<>'annulee')`
const derniereCommandeNonAnnulee = `COALESCE((SELECT max(o.placed_at) FROM orders o WHERE ` + jointureCommandes + ` AND o.status<>'annulee'),'')`

const colonnesCliente = `c.id,c.email,c.first_name,c.last_name,c.phone,c.created_at,
	COALESCE(c.updated_at,''),c.status,c.status_reason,COALESCE(c.status_changed_at,''),
	c.newsletter,c.sms,(c.password_hash<>'' OR c.account_created_at IS NOT NULL),
	COALESCE((SELECT count(*) FROM orders o WHERE ` + jointureCommandes + `),0) AS nb_commandes,
	COALESCE((SELECT sum(o.total) FROM orders o WHERE ` + jointureCommandes + ` AND ` + conditionPayee + `),0) AS total_depense,
	COALESCE((SELECT max(o.placed_at) FROM orders o WHERE ` + jointureCommandes + `),'') AS derniere_commande,
	COALESCE((SELECT count(*) FROM orders o WHERE ` + jointureCommandes + ` AND o.status<>'annulee'),0) AS commandes_non_annulees,
	COALESCE((SELECT max(o.placed_at) FROM orders o WHERE ` + jointureCommandes + ` AND o.status<>'annulee'),'') AS derniere_commande_non_annulee,
	COALESCE((SELECT json_group_array(json_object('currency',spending.currency,'spent',spending.spent,'paidOrders',spending.paid_orders))
		FROM (SELECT o.currency AS currency,sum(o.total) AS spent,count(*) AS paid_orders
			FROM orders o WHERE ` + jointureCommandes + ` AND ` + conditionPayee + `
			GROUP BY o.currency) AS spending),'[]') AS depense_par_devise,
	COALESCE((SELECT s.reason FROM email_suppressions s WHERE c.email<>'' AND s.email=c.email COLLATE NOCASE),'')`

func scannerCliente(scan func(...any) error) (AdminCustomer, error) {
	var client AdminCustomer
	var spendingJSON string
	err := scan(&client.ID, &client.Email, &client.FirstName, &client.LastName, &client.Phone,
		&client.CreatedAt, &client.UpdatedAt, &client.Status, &client.StatusReason, &client.StatusChangedAt,
		&client.Newsletter, &client.SMS, &client.HasAccount, &client.Orders, &client.Spent,
		&client.LastOrderAt, &client.NonCancelledOrders, &client.LastNonCancelledOrderAt,
		&spendingJSON, &client.Suppressed)
	if err != nil {
		return client, err
	}
	if err := json.Unmarshal([]byte(spendingJSON), &client.SpendingByCurrency); err != nil {
		return client, err
	}
	client.Tags = []string{}
	if client.SpendingByCurrency == nil {
		client.SpendingByCurrency = []customerSpending{}
	}
	// Le marqueur interne ne sort jamais: une fiche anonymisée se présente
	// sans adresse, et non avec un identifiant déguisé en adresse.
	if strings.HasPrefix(client.Email, marqueurAnonyme) {
		client.Email = ""
	}
	return client, err
}

// etiquettesDe lit les étiquettes d'un lot de clientes en une requête. Une
// requête par ligne mettrait la liste à genoux dès quelques centaines de
// fiches.
func etiquettesDe(ctx context.Context, db *database.DB, ids []string) (map[string][]string, error) {
	resultat := make(map[string][]string, len(ids))
	if len(ids) == 0 {
		return resultat, nil
	}
	arguments := make([]any, len(ids))
	for i, id := range ids {
		arguments[i] = id
	}
	requete := `SELECT customer_id,tag FROM customer_tags WHERE customer_id IN (?` +
		strings.Repeat(",?", len(ids)-1) + `) ORDER BY tag COLLATE NOCASE`
	rows, err := db.QueryContext(ctx, requete, arguments...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, tag string
		if err := rows.Scan(&id, &tag); err != nil {
			return nil, err
		}
		resultat[id] = append(resultat[id], tag)
	}
	return resultat, rows.Err()
}

func lireFiche(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	client, err := scannerCliente(db.QueryRowContext(r.Context(),
		`SELECT `+colonnesCliente+` FROM customers c WHERE c.id=?`, id).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil {
		log.Printf("read customer %s: %v", id, err)
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return
	}
	etiquettes, err := etiquettesDe(r.Context(), db, []string{id})
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer tags")
		return
	}
	if tags := etiquettes[id]; tags != nil {
		client.Tags = tags
	}

	fiche := CustomerDetail{
		AdminCustomer: client,
		Notes:         []customerNote{},
		OrderLog:      []customerOrderLine{},
		Reviews:       []customerReviewLine{},
		Emails:        []customerEmailLine{},
		Sessions:      []customerSessionLine{},
		Audit:         []customerAuditLine{},
	}
	if err := remplirFiche(r.Context(), db, &fiche); err != nil {
		log.Printf("read customer detail %s: %v", id, err)
		httpx.Error(w, http.StatusInternalServerError, "could not read customer history")
		return
	}
	httpx.JSON(w, http.StatusOK, fiche)
}

func remplirFiche(ctx context.Context, db *database.DB, fiche *CustomerDetail) error {
	id, email := fiche.ID, fiche.Email

	notes, err := db.QueryContext(ctx, `SELECT id,author,body,created_at FROM customer_notes
		WHERE customer_id=? ORDER BY created_at DESC,id DESC LIMIT ?`, id, historiqueLimit)
	if err != nil {
		return err
	}
	defer notes.Close()
	for notes.Next() {
		var note customerNote
		if err := notes.Scan(&note.ID, &note.Author, &note.Body, &note.CreatedAt); err != nil {
			return err
		}
		fiche.Notes = append(fiche.Notes, note)
	}
	if err := notes.Err(); err != nil {
		return err
	}

	commandes, err := db.QueryContext(ctx, `SELECT o.id,o.number,o.status,o.pricing_status,
		EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.status='paid'),
		o.total,o.currency,o.placed_at
		FROM orders o, customers c WHERE c.id=? AND `+jointureCommandes+`
		ORDER BY o.placed_at DESC LIMIT ?`, id, historiqueLimit)
	if err != nil {
		return err
	}
	defer commandes.Close()
	for commandes.Next() {
		var ligne customerOrderLine
		if err := commandes.Scan(&ligne.ID, &ligne.Number, &ligne.Status, &ligne.PricingStatus,
			&ligne.Paid, &ligne.Total, &ligne.Currency, &ligne.PlacedAt); err != nil {
			return err
		}
		fiche.OrderLog = append(fiche.OrderLog, ligne)
	}
	if err := commandes.Err(); err != nil {
		return err
	}

	sessions, err := db.QueryContext(ctx, `SELECT created_at,expires_at FROM customer_sessions
		WHERE customer_id=? AND expires_at>? ORDER BY created_at DESC`,
		id, time.Now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return err
	}
	defer sessions.Close()
	for sessions.Next() {
		var ligne customerSessionLine
		if err := sessions.Scan(&ligne.CreatedAt, &ligne.ExpiresAt); err != nil {
			return err
		}
		fiche.Sessions = append(fiche.Sessions, ligne)
	}
	if err := sessions.Err(); err != nil {
		return err
	}

	audits, err := db.QueryContext(ctx, `SELECT id,actor,action,payload_json,created_at FROM audit_events
		WHERE resource='customer' AND resource_id=? ORDER BY created_at DESC,id DESC LIMIT ?`,
		id, historiqueLimit)
	if err != nil {
		return err
	}
	defer audits.Close()
	for audits.Next() {
		var ligne customerAuditLine
		var charge string
		if err := audits.Scan(&ligne.ID, &ligne.Actor, &ligne.Action, &charge, &ligne.CreatedAt); err != nil {
			return err
		}
		ligne.Payload = json.RawMessage(charge)
		fiche.Audit = append(fiche.Audit, ligne)
	}
	if err := audits.Err(); err != nil {
		return err
	}

	// Avis et courrier se rattachent par l'adresse. Une fiche anonymisée n'en
	// a plus: on ne va pas chercher au hasard.
	if email == "" {
		return nil
	}

	avis, err := db.QueryContext(ctx, `SELECT id,product_id,rating,title,status,created_at
		FROM product_reviews WHERE customer_email=? COLLATE NOCASE
		ORDER BY created_at DESC LIMIT ?`, email, historiqueLimit)
	if err != nil {
		return err
	}
	defer avis.Close()
	for avis.Next() {
		var ligne customerReviewLine
		if err := avis.Scan(&ligne.ID, &ligne.ProductID, &ligne.Rating, &ligne.Title,
			&ligne.Status, &ligne.CreatedAt); err != nil {
			return err
		}
		fiche.Reviews = append(fiche.Reviews, ligne)
	}
	if err := avis.Err(); err != nil {
		return err
	}

	courriers, err := db.QueryContext(ctx, `SELECT id,template,subject,status,attempts,last_error,created_at
		FROM email_outbox WHERE recipient=? COLLATE NOCASE
		ORDER BY created_at DESC LIMIT ?`, email, historiqueLimit)
	if err != nil {
		return err
	}
	defer courriers.Close()
	for courriers.Next() {
		var ligne customerEmailLine
		if err := courriers.Scan(&ligne.ID, &ligne.Template, &ligne.Subject, &ligne.Status,
			&ligne.Attempts, &ligne.LastError, &ligne.CreatedAt); err != nil {
			return err
		}
		fiche.Emails = append(fiche.Emails, ligne)
	}
	return courriers.Err()
}

// modifierCliente met à jour l'identité et les consentements.
//
// Les champs sont des pointeurs: un champ absent du corps n'est pas touché.
// Sans cela, un écran qui n'envoie que le téléphone effacerait le nom.
func modifierCliente(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	var saisie struct {
		Email      *string `json:"email"`
		FirstName  *string `json:"firstName"`
		LastName   *string `json:"lastName"`
		Phone      *string `json:"phone"`
		Newsletter *bool   `json:"newsletter"`
		SMS        *bool   `json:"sms"`
	}
	if !decodeAccountBody(w, r, &saisie) {
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()

	var statut, emailActuel string
	err = tx.QueryRowContext(r.Context(), `SELECT status,email FROM customers WHERE id=?`, id).
		Scan(&statut, &emailActuel)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return
	}
	// Une fiche anonymisée n'est plus modifiable: la remplir à nouveau
	// reviendrait à défaire l'effacement qu'on vient de promettre.
	if statut == statutAnonymise {
		httpx.Error(w, http.StatusConflict, "this customer has been anonymised")
		return
	}

	changements := map[string]any{}
	if saisie.Email != nil {
		nouvelle := strings.ToLower(strings.TrimSpace(*saisie.Email))
		adresse, err := mail.ParseAddress(nouvelle)
		if err != nil || adresse.Address != nouvelle || len(nouvelle) > 254 {
			httpx.Error(w, http.StatusBadRequest, "a valid email address is required")
			return
		}
		if !strings.EqualFold(nouvelle, emailActuel) {
			var pris int
			if err := tx.QueryRowContext(r.Context(),
				`SELECT EXISTS(SELECT 1 FROM customers WHERE email=? COLLATE NOCASE AND id<>?)`,
				nouvelle, id).Scan(&pris); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not check the email address")
				return
			}
			if pris != 0 {
				httpx.Error(w, http.StatusConflict, "another customer already uses this email address")
				return
			}
			if _, err := tx.ExecContext(r.Context(), `UPDATE customers SET email=? WHERE id=?`, nouvelle, id); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not update the email address")
				return
			}
			changements["email"] = map[string]string{"avant": emailActuel, "apres": nouvelle}
		}
	}
	for champ, valeur := range map[string]*string{
		"first_name": saisie.FirstName, "last_name": saisie.LastName, "phone": saisie.Phone,
	} {
		if valeur == nil {
			continue
		}
		propre := strings.TrimSpace(*valeur)
		limite := 100
		if champ == "phone" {
			limite = 50
		}
		if len(propre) > limite {
			httpx.Error(w, http.StatusBadRequest, "a field exceeds its maximum length")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE customers SET `+champ+`=? WHERE id=?`, propre, id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update the customer")
			return
		}
		changements[champ] = propre
	}
	for champ, valeur := range map[string]*bool{"newsletter": saisie.Newsletter, "sms": saisie.SMS} {
		if valeur == nil {
			continue
		}
		drapeau := 0
		if *valeur {
			drapeau = 1
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE customers SET `+champ+`=? WHERE id=?`, drapeau, id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update the consent")
			return
		}
		changements[champ] = *valeur
	}
	if len(changements) == 0 {
		httpx.Error(w, http.StatusBadRequest, "nothing to update")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE customers SET updated_at=? WHERE id=?`,
		time.Now().UTC().Format(time.RFC3339), id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update the customer")
		return
	}
	// L'avis part à l'ANCIENNE adresse: la nouvelle est entre les mains de
	// qui a fait le changement, et seule l'ancienne permet à la personne de
	// s'apercevoir qu'on lui a pris son compte.
	if trace, change := changements["email"].(map[string]string); change {
		nouvelle := trace["apres"]
		var prenom string
		if err := tx.QueryRowContext(r.Context(), `SELECT first_name FROM customers WHERE id=?`, id).
			Scan(&prenom); err == nil {
			mettreEnFileEmailModifie(r.Context(), tx, id, emailActuel, nouvelle, prenom)
		}
	}
	if err := journaliser(r.Context(), tx, acteur(r), "customer-updated", id, changements); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save the customer")
		return
	}
	lireFiche(db, w, r, id)
}

// changerStatut bloque ou débloque un compte.
//
// Bloquer ferme aussi les sessions ouvertes: laisser une cliente bloquée
// naviguer jusqu'à l'expiration de son jeton viderait la mesure de son sens.
func changerStatut(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	var saisie struct {
		Statut string `json:"statut"`
		Raison string `json:"raison"`
	}
	if !decodeAccountBody(w, r, &saisie) {
		return
	}
	vise := strings.TrimSpace(saisie.Statut)
	if vise != statutActif && vise != statutBloque {
		httpx.Error(w, http.StatusBadRequest, "statut must be actif or bloque")
		return
	}
	raison := trimTo(strings.TrimSpace(saisie.Raison), raisonMax)
	if vise == statutBloque && raison == "" {
		httpx.Error(w, http.StatusBadRequest, "a reason is required to suspend an account")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()

	var statut string
	err = tx.QueryRowContext(r.Context(), `SELECT status FROM customers WHERE id=?`, id).Scan(&statut)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return
	}
	if statut == statutAnonymise {
		httpx.Error(w, http.StatusConflict, "this customer has been anonymised")
		return
	}
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE customers SET status=?,status_reason=?,status_changed_at=?,updated_at=? WHERE id=?`,
		vise, raison, time.Now().UTC().Format(time.RFC3339), time.Now().UTC().Format(time.RFC3339), id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not change the account status")
		return
	}
	fermees := int64(0)
	if vise == statutBloque {
		resultat, err := tx.ExecContext(r.Context(), `DELETE FROM customer_sessions WHERE customer_id=?`, id)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not close the sessions")
			return
		}
		fermees, _ = resultat.RowsAffected()
	}
	action := "customer-unblocked"
	if vise == statutBloque {
		action = "customer-blocked"
	}
	var emailCliente, prenomCliente string
	if err := tx.QueryRowContext(r.Context(), `SELECT email,first_name FROM customers WHERE id=?`, id).
		Scan(&emailCliente, &prenomCliente); err == nil {
		mettreEnFileChangementStatut(r.Context(), tx, id, emailCliente, prenomCliente, vise, raison)
	}
	if err := journaliser(r.Context(), tx, acteur(r), action, id,
		map[string]any{"raison": raison, "sessionsFermees": fermees}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not change the account status")
		return
	}
	lireFiche(db, w, r, id)
}

// fermerSessions déconnecte la cliente de tous ses appareils, sans toucher à
// son compte. Utile quand un téléphone est perdu.
func fermerSessions(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	if !fichePosable(r.Context(), tx, w, id) {
		return
	}
	resultat, err := tx.ExecContext(r.Context(), `DELETE FROM customer_sessions WHERE customer_id=?`, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close the sessions")
		return
	}
	fermees, _ := resultat.RowsAffected()
	if err := journaliser(r.Context(), tx, acteur(r), "customer-sessions-closed", id,
		map[string]any{"sessionsFermees": fermees}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close the sessions")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"closed": fermees})
}

func ajouterNote(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	var saisie struct {
		Body string `json:"body"`
	}
	if !decodeAccountBody(w, r, &saisie) {
		return
	}
	corps := strings.TrimSpace(saisie.Body)
	if corps == "" || len(corps) > noteMax {
		httpx.Error(w, http.StatusBadRequest, "a note body of 1 to 2000 characters is required")
		return
	}
	noteID, err := randomID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create the note")
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	if !fichePosable(r.Context(), tx, w, id) {
		return
	}
	signataire := acteur(r)
	if _, err := tx.ExecContext(r.Context(),
		`INSERT INTO customer_notes(id,customer_id,author,body,created_at) VALUES(?,?,?,?,?)`,
		noteID, id, signataire, corps, time.Now().UTC().Format(time.RFC3339)); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save the note")
		return
	}
	if err := journaliser(r.Context(), tx, signataire, "customer-note-added", id,
		map[string]any{"note": noteID}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not save the note")
		return
	}
	lireFiche(db, w, r, id)
}

func retirerNote(db *database.DB, w http.ResponseWriter, r *http.Request, id, noteID string) {
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	resultat, err := tx.ExecContext(r.Context(),
		`DELETE FROM customer_notes WHERE id=? AND customer_id=?`, noteID, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not delete the note")
		return
	}
	if effacees, _ := resultat.RowsAffected(); effacees == 0 {
		httpx.Error(w, http.StatusNotFound, "note not found")
		return
	}
	if err := journaliser(r.Context(), tx, acteur(r), "customer-note-removed", id,
		map[string]any{"note": noteID}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not delete the note")
		return
	}
	lireFiche(db, w, r, id)
}

// poserEtiquettes remplace d'un coup la liste des étiquettes.
//
// Remplacer plutôt qu'ajouter et retirer une à une: l'écran envoie l'état
// voulu, et deux onglets ouverts ne se marchent pas dessus pour aboutir à
// une liste que personne n'a demandée.
func poserEtiquettes(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	var saisie struct {
		Etiquettes []string `json:"etiquettes"`
	}
	if !decodeAccountBody(w, r, &saisie) {
		return
	}
	propres := make([]string, 0, len(saisie.Etiquettes))
	vues := map[string]bool{}
	for _, brute := range saisie.Etiquettes {
		etiquette := strings.TrimSpace(brute)
		if etiquette == "" {
			continue
		}
		if len(etiquette) > etiquetteMax {
			httpx.Error(w, http.StatusBadRequest, "a tag exceeds 40 characters")
			return
		}
		clef := strings.ToLower(etiquette)
		if vues[clef] {
			continue
		}
		vues[clef] = true
		propres = append(propres, etiquette)
	}
	if len(propres) > etiquettesMax {
		httpx.Error(w, http.StatusBadRequest, "a customer cannot carry more than 20 tags")
		return
	}
	sort.Slice(propres, func(i, j int) bool {
		return strings.ToLower(propres[i]) < strings.ToLower(propres[j])
	})

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	if !fichePosable(r.Context(), tx, w, id) {
		return
	}
	if _, err := tx.ExecContext(r.Context(), `DELETE FROM customer_tags WHERE customer_id=?`, id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update the tags")
		return
	}
	for _, etiquette := range propres {
		if _, err := tx.ExecContext(r.Context(),
			`INSERT INTO customer_tags(customer_id,tag,created_at) VALUES(?,?,?)`,
			id, etiquette, time.Now().UTC().Format(time.RFC3339)); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not update the tags")
			return
		}
	}
	if err := journaliser(r.Context(), tx, acteur(r), "customer-tags-set", id,
		map[string]any{"etiquettes": propres}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update the tags")
		return
	}
	lireFiche(db, w, r, id)
}

// rouvrirEnvoi retire l'adresse de la liste de suppression.
//
// À manier avec prudence: on ne retire une adresse qui a rebondi ou porté
// plainte qu'en connaissance de cause. Écrire de nouveau à une adresse qui
// vous a signalé abîme la réputation du domaine, et donc la distribution du
// courrier que les autres clientes attendent.
func rouvrirEnvoi(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()
	var email string
	err = tx.QueryRowContext(r.Context(), `SELECT email FROM customers WHERE id=?`, id).Scan(&email)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil || email == "" {
		httpx.Error(w, http.StatusConflict, "this customer has no email address")
		return
	}
	var raison string
	if err := tx.QueryRowContext(r.Context(),
		`SELECT COALESCE((SELECT reason FROM email_suppressions WHERE email=? COLLATE NOCASE),'')`,
		email).Scan(&raison); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the suppression list")
		return
	}
	if raison == "" {
		httpx.Error(w, http.StatusConflict, "this address is not on the suppression list")
		return
	}
	if _, err := tx.ExecContext(r.Context(),
		`DELETE FROM email_suppressions WHERE email=? COLLATE NOCASE`, email); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update the suppression list")
		return
	}
	if err := journaliser(r.Context(), tx, acteur(r), "customer-mail-reopened", id,
		map[string]any{"raisonLevee": raison}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not update the suppression list")
		return
	}
	lireFiche(db, w, r, id)
}

// effacerCliente efface une fiche, de deux façons qui ne se valent pas.
//
//	?mode=anonymiser (défaut) — la ligne reste, tout ce qui désigne une
//	personne est vidé: nom, adresse, téléphone, mot de passe, sessions,
//	notes, étiquettes. Les commandes restent rattachées à une fiche sans
//	nom. C'est ce qui permet d'honorer une demande d'effacement sans
//	détruire des pièces comptables.
//
//	?mode=supprimer — la ligne disparaît. Les commandes, elles, ne
//	disparaissent pas: la clé étrangère les détache (ON DELETE SET NULL) et
//	elles deviennent orphelines, leur snapshot gardant le nom et l'adresse
//	de la cliente. C'est pourquoi ce mode exige que la fiche n'ait aucune
//	commande: sinon il promet un effacement qu'il ne réalise pas, tout en
//	cassant le lien qui permettrait de le faire plus tard.
func effacerCliente(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	mode := strings.TrimSpace(r.URL.Query().Get("mode"))
	if mode == "" {
		mode = "anonymiser"
	}
	if mode != "anonymiser" && mode != "supprimer" {
		httpx.Error(w, http.StatusBadRequest, "mode must be anonymiser or supprimer")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start customer transaction")
		return
	}
	defer tx.Rollback()

	var email, statut string
	err = tx.QueryRowContext(r.Context(), `SELECT email,status FROM customers WHERE id=?`, id).
		Scan(&email, &statut)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return
	}

	var commandes int
	if err := tx.QueryRowContext(r.Context(),
		`SELECT count(*) FROM orders o, customers c WHERE c.id=? AND `+jointureCommandes, id).
		Scan(&commandes); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not count the orders")
		return
	}

	signataire := acteur(r)
	if mode == "supprimer" {
		if commandes > 0 {
			httpx.Error(w, http.StatusConflict,
				"this customer has orders: anonymise instead of deleting")
			return
		}
		// Le journal est écrit avant l'effacement, et conserve l'adresse:
		// c'est la seule trace qui restera de l'acte, et une trace qui ne
		// dit pas sur qui l'on a agi n'en est pas une.
		if err := journaliser(r.Context(), tx, signataire, "customer-deleted", id,
			map[string]any{"email": email}); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not record the change")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM customers WHERE id=?`, id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not delete the customer")
			return
		}
		if err := tx.Commit(); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "could not delete the customer")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"mode": "supprimer", "id": id})
		return
	}

	if statut == statutAnonymise {
		httpx.Error(w, http.StatusConflict, "this customer is already anonymised")
		return
	}
	maintenant := time.Now().UTC().Format(time.RFC3339)
	for _, requete := range []struct {
		sql string
		arg []any
	}{
		// La colonne email est UNIQUE et NOT NULL: on ne peut donc pas la
		// vider, deux fiches anonymisées se heurteraient aussitôt sur la
		// même chaîne. Elle reçoit un marqueur porté par l'identifiant,
		// unique par construction et dépourvu d'arobase — rien ne pourra
		// jamais lui écrire. L'API ne le montre pas: voir scannerCliente.
		{`UPDATE customers SET email=?,first_name='',last_name='',phone='',
			password_hash='',password_salt='',password_iterations=0,
			payload_json='{}',newsletter=0,sms=0,
			status=?,status_reason='',status_changed_at=?,updated_at=? WHERE id=?`,
			[]any{marqueurAnonyme + id, statutAnonymise, maintenant, maintenant, id}},
		{`DELETE FROM customer_sessions WHERE customer_id=?`, []any{id}},
		{`DELETE FROM customer_notes WHERE customer_id=?`, []any{id}},
		{`DELETE FROM customer_tags WHERE customer_id=?`, []any{id}},
	} {
		if _, err := tx.ExecContext(r.Context(), requete.sql, requete.arg...); err != nil {
			log.Printf("anonymise customer %s: %v", id, err)
			httpx.Error(w, http.StatusInternalServerError, "could not anonymise the customer")
			return
		}
	}
	// L'adresse quitte aussi la file d'envoi et la liste de suppression:
	// garder l'une ou l'autre reviendrait à conserver l'adresse qu'on vient
	// d'effacer.
	if email != "" {
		for _, requete := range []string{
			`DELETE FROM email_outbox WHERE recipient=? COLLATE NOCASE`,
			// Un message qu'elle a écrit à la boutique est adressé à la
			// maison : seule l'adresse de réponse la désigne encore.
			`DELETE FROM email_outbox WHERE reply_to=? COLLATE NOCASE`,
			`DELETE FROM email_suppressions WHERE email=? COLLATE NOCASE`,
		} {
			if _, err := tx.ExecContext(r.Context(), requete, email); err != nil {
				httpx.Error(w, http.StatusInternalServerError, "could not clear the mail trail")
				return
			}
		}
	}
	if err := journaliser(r.Context(), tx, signataire, "customer-anonymised", id,
		map[string]any{"commandesConservees": commandes}); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not record the change")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not anonymise the customer")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"mode": "anonymiser", "id": id, "ordersKept": commandes,
	})
}

// exporterDonnees rend tout ce que la base garde sur une personne, en JSON.
// C'est la réponse à une demande d'accès: un document qu'on peut transmettre
// tel quel.
func exporterDonnees(db *database.DB, w http.ResponseWriter, r *http.Request, id string) {
	client, err := scannerCliente(db.QueryRowContext(r.Context(),
		`SELECT `+colonnesCliente+` FROM customers c WHERE c.id=?`, id).Scan)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "customer not found")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer")
		return
	}
	etiquettes, err := etiquettesDe(r.Context(), db, []string{id})
	if err == nil && etiquettes[id] != nil {
		client.Tags = etiquettes[id]
	}
	fiche := CustomerDetail{
		AdminCustomer: client,
		Notes:         []customerNote{}, OrderLog: []customerOrderLine{},
		Reviews: []customerReviewLine{}, Emails: []customerEmailLine{},
		Sessions: []customerSessionLine{}, Audit: []customerAuditLine{},
	}
	if err := remplirFiche(r.Context(), db, &fiche); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer history")
		return
	}
	nom := client.ID
	if client.Email != "" {
		nom = strings.ReplaceAll(client.Email, "@", "-at-")
	}
	w.Header().Set("Content-Disposition", `attachment; filename="donnees-`+nom+`.json"`)
	httpx.JSON(w, http.StatusOK, map[string]any{
		"exportedAt": time.Now().UTC().Format(time.RFC3339),
		"customer":   fiche,
		// Les notes internes sont écrites par la boutique sur la cliente,
		// pas par elle: elles font partie de ses données personnelles et
		// figurent donc dans l'export.
		"note": "Export des données détenues sur cette personne, notes internes comprises.",
	})
}

// listeClientes remplace la liste d'origine: mêmes paramètres, plus les
// filtres, le tri, le résumé commercial et l'export CSV.
//
//	q=…            recherche sur nom, adresse, téléphone
//	statut=…       actif | bloque | anonymise
//	etiquette=…    une étiquette exacte
//	tri=…          recent | ancien | depense | commandes | nom
//	format=csv     toute la sélection, sans pagination
func listeClientes(db *database.DB, w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := customerPageParameters(r)
	if !ok {
		httpx.Error(w, http.StatusBadRequest, "invalid pagination or search parameters")
		return
	}
	recherche := strings.TrimSpace(r.URL.Query().Get("q"))
	statut := strings.TrimSpace(r.URL.Query().Get("statut"))
	if statut != "" && statut != statutActif && statut != statutBloque && statut != statutAnonymise {
		httpx.Error(w, http.StatusBadRequest, "unknown statut filter")
		return
	}
	etiquette := strings.TrimSpace(r.URL.Query().Get("etiquette"))
	if len(etiquette) > etiquetteMax {
		httpx.Error(w, http.StatusBadRequest, "tag filter is too long")
		return
	}

	conditions := []string{`(instr(lower(c.email),lower(?))>0 OR instr(lower(c.first_name),lower(?))>0
		OR instr(lower(c.last_name),lower(?))>0 OR instr(lower(c.phone),lower(?))>0)`}
	arguments := []any{recherche, recherche, recherche, recherche}
	if statut != "" {
		conditions = append(conditions, `c.status=?`)
		arguments = append(arguments, statut)
	}
	if etiquette != "" {
		conditions = append(conditions, `EXISTS(SELECT 1 FROM customer_tags t
			WHERE t.customer_id=c.id AND t.tag=? COLLATE NOCASE)`)
		arguments = append(arguments, etiquette)
	}
	segment := strings.TrimSpace(r.URL.Query().Get("segment"))
	segments := map[string]string{
		"nouveau":   `(c.status<>'anonymise' AND ` + commandesNonAnnulees + `=1 AND datetime(` + derniereCommandeNonAnnulee + `)>=datetime('now','-30 days'))`,
		"recurrent": `(c.status<>'anonymise' AND ` + commandesNonAnnulees + `>=2)`,
		"vip":       `(c.status<>'anonymise' AND EXISTS(SELECT 1 FROM customer_tags t WHERE t.customer_id=c.id AND t.tag='VIP' COLLATE NOCASE))`,
		"inactif": `(c.status<>'anonymise' AND datetime(c.created_at)<=datetime('now','-90 days')
			AND (` + derniereCommandeNonAnnulee + `='' OR datetime(` + derniereCommandeNonAnnulee + `)<=datetime('now','-90 days')))`,
	}
	if segment != "" {
		condition, connu := segments[segment]
		if !connu {
			httpx.Error(w, http.StatusBadRequest, "unknown client segment")
			return
		}
		conditions = append(conditions, condition)
	}
	filtre := strings.Join(conditions, " AND ")

	// Les clés de tri sont choisies dans une table close, jamais reprises de
	// l'URL: une colonne venue du dehors et collée dans un ORDER BY est une
	// injection SQL, que les paramètres liés n'empêchent pas.
	tris := map[string]string{
		"recent":    `c.created_at DESC,c.email COLLATE NOCASE`,
		"ancien":    `c.created_at ASC,c.email COLLATE NOCASE`,
		"depense":   `total_depense DESC,c.created_at DESC`,
		"commandes": `nb_commandes DESC,c.created_at DESC`,
		"nom":       `c.last_name COLLATE NOCASE,c.first_name COLLATE NOCASE`,
	}
	cle := strings.TrimSpace(r.URL.Query().Get("tri"))
	if cle == "" {
		cle = "recent"
	}
	ordre, connu := tris[cle]
	if !connu {
		httpx.Error(w, http.StatusBadRequest, "unknown tri")
		return
	}

	var total int
	if err := db.QueryRowContext(r.Context(),
		`SELECT count(*) FROM customers c WHERE `+filtre, arguments...).Scan(&total); err != nil {
		log.Printf("count customers: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not count customers")
		return
	}

	csvDemande := strings.EqualFold(r.URL.Query().Get("format"), "csv")
	pageLimit, pageOffset := limit, offset
	if csvDemande {
		// L'export porte sur la sélection entière, pas sur la page affichée:
		// exporter 25 lignes quand l'écran en annonce 400 serait un piège.
		pageLimit, pageOffset = maxExportCSV, 0
	}
	rows, err := db.QueryContext(r.Context(),
		`SELECT `+colonnesCliente+` FROM customers c WHERE `+filtre+
			` ORDER BY `+ordre+` LIMIT ? OFFSET ?`,
		append(append([]any{}, arguments...), pageLimit, pageOffset)...)
	if err != nil {
		log.Printf("list customers: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not load customers")
		return
	}
	defer rows.Close()
	items := make([]AdminCustomer, 0, limit)
	ids := make([]string, 0, limit)
	for rows.Next() {
		client, err := scannerCliente(rows.Scan)
		if err != nil {
			log.Printf("read customers: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not read customers")
			return
		}
		items = append(items, client)
		ids = append(ids, client.ID)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customers")
		return
	}
	etiquettes, err := etiquettesDe(r.Context(), db, ids)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read customer tags")
		return
	}
	for i := range items {
		if tags := etiquettes[items[i].ID]; tags != nil {
			items[i].Tags = tags
		}
	}

	if csvDemande {
		ecrireCSV(w, items)
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"items": items, "total": total, "limit": limit, "offset": offset,
		// Les étiquettes en usage, pour alimenter le filtre sans que l'écran
		// ait à parcourir toutes les fiches.
		"tags": etiquettesConnues(r.Context(), db),
	})
}

// maxExportCSV borne l'export: au-delà, c'est un extrait de base de données
// qui part par la porte d'un navigateur, et la mémoire du service y passe.
const maxExportCSV = 5000

func etiquettesConnues(ctx context.Context, db *database.DB) []string {
	rows, err := db.QueryContext(ctx,
		`SELECT tag,count(*) FROM customer_tags GROUP BY tag COLLATE NOCASE
		 ORDER BY count(*) DESC,tag COLLATE NOCASE LIMIT 100`)
	if err != nil {
		return []string{}
	}
	defer rows.Close()
	connues := []string{}
	for rows.Next() {
		var tag string
		var nombre int
		if err := rows.Scan(&tag, &nombre); err != nil {
			return connues
		}
		connues = append(connues, tag)
	}
	return connues
}

func ecrireCSV(w http.ResponseWriter, items []AdminCustomer) {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition",
		`attachment; filename="clientes-`+time.Now().UTC().Format("2006-01-02")+`.csv"`)
	// Point-virgule et BOM: c'est ce qu'attend Excel en français. Avec une
	// virgule, tout le fichier atterrit dans la première colonne.
	if _, err := w.Write([]byte{0xEF, 0xBB, 0xBF}); err != nil {
		return
	}
	plume := csv.NewWriter(w)
	plume.Comma = ';'
	defer plume.Flush()
	_ = plume.Write([]string{"Identifiant", "E-mail", "Prénom", "Nom", "Téléphone",
		"Statut", "Motif", "Compte", "Lettre", "SMS", "Étiquettes",
		"Commandes", "Dépensé (centimes)", "Dernière commande", "Courrier bloqué", "Créée le"})
	for _, client := range items {
		_ = plume.Write([]string{
			client.ID, client.Email, client.FirstName, client.LastName, client.Phone,
			client.Status, client.StatusReason, ouiNon(client.HasAccount),
			ouiNon(client.Newsletter), ouiNon(client.SMS), strings.Join(client.Tags, ", "),
			itoa(client.Orders), i64toa(client.Spent), client.LastOrderAt,
			client.Suppressed, client.CreatedAt,
		})
	}
}

func ouiNon(valeur bool) string {
	if valeur {
		return "oui"
	}
	return "non"
}

func itoa(valeur int) string     { return strconv.FormatInt(int64(valeur), 10) }
func i64toa(valeur int64) string { return strconv.FormatInt(valeur, 10) }
