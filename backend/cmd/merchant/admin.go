package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/password"
)

type merchantAccountSummary struct {
	ID          string     `json:"id"`
	Email       string     `json:"email"`
	Name        string     `json:"name"`
	Status      string     `json:"status"`
	CreatedAt   time.Time  `json:"createdAt"`
	LastLoginAt *time.Time `json:"lastLoginAt,omitempty"`
}

func (s *service) listAccountsHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) || !s.requireAdmin(w, r) {
		return
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT id, email, name, status, created_at, last_login_at
		FROM merchant_accounts ORDER BY created_at DESC, id`)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger les comptes marchands")
		return
	}
	defer rows.Close()
	accounts := make([]merchantAccountSummary, 0)
	for rows.Next() {
		var account merchantAccountSummary
		var lastLogin sql.NullTime
		if err := rows.Scan(&account.ID, &account.Email, &account.Name, &account.Status, &account.CreatedAt, &lastLogin); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de lire les comptes marchands")
			return
		}
		if lastLogin.Valid {
			account.LastLoginAt = &lastLogin.Time
		}
		accounts = append(accounts, account)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire les comptes marchands")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": accounts})
}

func (s *service) createAccountHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) || !s.requireAdmin(w, r) {
		return
	}
	session, ok, err := authz.Compte(r)
	if err != nil || !ok {
		httpx.Error(w, http.StatusUnauthorized, "session administrateur invalide")
		return
	}
	if !session.PeutGererLesComptes() {
		httpx.Error(w, http.StatusForbidden, "seul le propriétaire peut créer un compte marchand")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input struct {
		Email    string `json:"email"`
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if err := decodeStrictJSON(r, &input); err != nil {
		httpx.Error(w, http.StatusBadRequest, "données de compte invalides")
		return
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	name := strings.TrimSpace(input.Name)
	if address, err := mail.ParseAddress(email); err != nil || address.Address != email || len(email) > 254 {
		httpx.Error(w, http.StatusBadRequest, "adresse e-mail invalide")
		return
	}
	if name == "" || len(name) > 160 || len(input.Password) < password.MinLength || len(input.Password) > password.MaxLength {
		httpx.Error(w, http.StatusBadRequest, "nom ou mot de passe invalide")
		return
	}
	hash, salt, err := password.Hash(input.Password)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de sécuriser le mot de passe")
		return
	}
	id := newID()
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer le compte")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO merchant_accounts
		(id, email, name, password_hash, password_salt, password_iterations, status)
		VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
		id, email, name, hash, salt, password.Iterations); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			httpx.Error(w, http.StatusConflict, "un compte marchand utilise déjà cette adresse e-mail")
			return
		}
		httpx.Error(w, http.StatusInternalServerError, "impossible de créer le compte")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO merchant_catalogs (merchant_id) VALUES ($1)`, id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de préparer le catalogue marchand")
		return
	}
	if err := userAudit(r.Context(), tx, "admin", session.Email, "merchant_account_created", id, nil); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de journaliser la création du compte")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la création du compte")
		return
	}
	httpx.JSON(w, http.StatusCreated, merchantAccountSummary{
		ID: id, Email: email, Name: name, Status: "active", CreatedAt: time.Now().UTC(),
	})
}

func (s *service) updateAccountHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPatch) || !s.requireAdmin(w, r) {
		return
	}
	session, ok, err := authz.Compte(r)
	if err != nil || !ok {
		httpx.Error(w, http.StatusUnauthorized, "session administrateur invalide")
		return
	}
	if !session.PeutGererLesComptes() {
		httpx.Error(w, http.StatusForbidden, "seul le propriétaire peut modifier un compte marchand")
		return
	}
	id := r.PathValue("id")
	if id == "" {
		httpx.Error(w, http.StatusBadRequest, "identifiant de compte invalide")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input struct {
		Status   *string `json:"status"`
		Password *string `json:"password"`
		Name     *string `json:"name"`
	}
	if err := decodeStrictJSON(r, &input); err != nil || (input.Status == nil && input.Password == nil && input.Name == nil) {
		httpx.Error(w, http.StatusBadRequest, "modification de compte invalide")
		return
	}
	if input.Status != nil && *input.Status != "active" && *input.Status != "suspended" {
		httpx.Error(w, http.StatusBadRequest, "statut de compte invalide")
		return
	}
	if input.Name != nil {
		*input.Name = strings.TrimSpace(*input.Name)
		if *input.Name == "" || len(*input.Name) > 160 {
			httpx.Error(w, http.StatusBadRequest, "nom invalide")
			return
		}
	}
	var hash, salt string
	if input.Password != nil {
		if len(*input.Password) < password.MinLength || len(*input.Password) > password.MaxLength {
			httpx.Error(w, http.StatusBadRequest, "mot de passe invalide")
			return
		}
		hash, salt, err = password.Hash(*input.Password)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de sécuriser le mot de passe")
			return
		}
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de modifier le compte")
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(r.Context(), `UPDATE merchant_accounts SET
		status = COALESCE($1, status), password_hash = COALESCE($2, password_hash),
		password_salt = COALESCE($3, password_salt), password_iterations = CASE WHEN $2 IS NULL THEN password_iterations ELSE $4 END,
		name = COALESCE($5, name) WHERE id = $6`,
		input.Status, nullableString(hash), nullableString(salt), password.Iterations, input.Name, id)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de modifier le compte")
		return
	}
	count, err := result.RowsAffected()
	if err != nil || count != 1 {
		httpx.Error(w, http.StatusNotFound, "compte marchand introuvable")
		return
	}
	if input.Password != nil || (input.Status != nil && *input.Status == "suspended") {
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM merchant_sessions WHERE merchant_id = $1`, id); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de révoquer les sessions du compte")
			return
		}
	}
	details, _ := json.Marshal(map[string]any{
		"statusChanged": input.Status != nil,
		"passwordReset": input.Password != nil,
		"nameChanged":   input.Name != nil,
	})
	if err := userAudit(r.Context(), tx, "admin", session.Email, "merchant_account_updated", id, details); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de journaliser la modification")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la modification")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"updated": true})
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}

type revisionListItem struct {
	revisionSummary
	MerchantID    string `json:"merchantId"`
	MerchantEmail string `json:"merchantEmail"`
	MerchantName  string `json:"merchantName"`
}

func (s *service) listRevisionsHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) || !s.requireAdmin(w, r) {
		return
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	validStatus := map[string]bool{
		"": true, "draft": true, "submitted": true, "in_review": true,
		"pending_approval": true, "approved": true, "rejected": true, "published": true,
	}
	if !validStatus[status] {
		httpx.Error(w, http.StatusBadRequest, "filtre de statut invalide")
		return
	}
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 100 {
			httpx.Error(w, http.StatusBadRequest, "limite invalide (1 à 100)")
			return
		}
		limit = value
	}
	rows, err := s.db.QueryContext(r.Context(), `SELECT r.id, r.version, r.status, r.review_note, r.created_at, r.updated_at,
		r.submitted_at, r.published_at, r.merchant_id, a.email, a.name
		FROM merchant_catalog_revisions r JOIN merchant_accounts a ON a.id = r.merchant_id
		WHERE ($1 = '' OR r.status = $1) ORDER BY r.updated_at DESC, r.id LIMIT $2`, status, limit)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger les révisions marchandes")
		return
	}
	defer rows.Close()
	items := make([]revisionListItem, 0)
	for rows.Next() {
		var item revisionListItem
		var submittedAt, publishedAt sql.NullTime
		if err := rows.Scan(&item.ID, &item.Version, &item.Status, &item.ReviewNote, &item.CreatedAt, &item.UpdatedAt,
			&submittedAt, &publishedAt, &item.MerchantID, &item.MerchantEmail, &item.MerchantName); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "impossible de lire les révisions marchandes")
			return
		}
		if submittedAt.Valid {
			item.SubmittedAt = &submittedAt.Time
		}
		if publishedAt.Valid {
			item.PublishedAt = &publishedAt.Time
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire les révisions marchandes")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *service) revisionHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodGet) || !s.requireAdmin(w, r) {
		return
	}
	id := r.PathValue("id")
	var revision revisionSummary
	var merchantID, merchantEmail, merchantName string
	var submittedAt, publishedAt sql.NullTime
	err := s.db.QueryRowContext(r.Context(), `SELECT r.id, r.version, r.status, r.review_note, r.created_at, r.updated_at,
		r.submitted_at, r.published_at, r.merchant_id, a.email, a.name
		FROM merchant_catalog_revisions r JOIN merchant_accounts a ON a.id = r.merchant_id WHERE r.id = $1`, id).
		Scan(&revision.ID, &revision.Version, &revision.Status, &revision.ReviewNote, &revision.CreatedAt, &revision.UpdatedAt,
			&submittedAt, &publishedAt, &merchantID, &merchantEmail, &merchantName)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "révision marchande introuvable")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de charger la révision")
		return
	}
	catalog, err := s.readCatalog(r.Context(), merchantID, revision)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de lire la révision")
		return
	}
	if submittedAt.Valid {
		revision.SubmittedAt = &submittedAt.Time
	}
	if publishedAt.Valid {
		revision.PublishedAt = &publishedAt.Time
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"revision": revision,
		"merchant": map[string]string{"id": merchantID, "email": merchantEmail, "name": merchantName},
		"items":    catalog.Items,
	})
}

func (s *service) transitionRevisionHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) || !s.requireAdmin(w, r) {
		return
	}
	session, ok, err := authz.Compte(r)
	if err != nil || !ok {
		httpx.Error(w, http.StatusUnauthorized, "session administrateur invalide")
		return
	}
	id := r.PathValue("id")
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := decodeStrictJSON(r, &input); err != nil || len(input.Note) > 4000 {
		httpx.Error(w, http.StatusBadRequest, "données de validation invalides")
		return
	}
	input.Note = strings.TrimSpace(input.Note)
	if input.Status == "rejected" && input.Note == "" {
		httpx.Error(w, http.StatusBadRequest, "une note est obligatoire pour un rejet")
		return
	}
	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de traiter la révision")
		return
	}
	defer tx.Rollback()
	var current, merchantID string
	var version int
	if err := tx.QueryRowContext(r.Context(), `SELECT status, merchant_id, version
		FROM merchant_catalog_revisions WHERE id = $1 FOR UPDATE`, id).Scan(&current, &merchantID, &version); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "révision marchande introuvable")
		} else {
			httpx.Error(w, http.StatusInternalServerError, "impossible de charger la révision")
		}
		return
	}
	if !allowedRevisionTransition(current, input.Status) {
		httpx.Error(w, http.StatusConflict, "transition de statut non autorisée")
		return
	}
	if _, err := tx.ExecContext(r.Context(), `UPDATE merchant_catalog_revisions SET status = $1, review_note = $2, updated_at = NOW()
		WHERE id = $3`, input.Status, input.Note, id); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de mettre à jour le statut")
		return
	}
	details, _ := json.Marshal(map[string]string{"from": current, "to": input.Status, "note": input.Note})
	if err := userAudit(r.Context(), tx, "admin", session.Email, "merchant_revision_transitioned", id, details); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de journaliser la validation")
		return
	}
	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "impossible de valider la transition")
		return
	}
	// Un refus est la seule transition qui demande quelque chose au marchand.
	// Les étapes intermédiaires — analyse lancée, approbation en attente — ne
	// lui donnent rien à faire : les lui écrire serait du bruit.
	if input.Status == "rejected" {
		email, nom, err := s.destinataireMarchand(r.Context(), merchantID)
		if err != nil {
			log.Printf("rejet %s: destinataire introuvable: %v", id, err)
		} else {
			s.previenirMarchand(r.Context(), decisionMarchandCourrier{
				Evenement: "refuse", RevisionID: id, Email: email, Nom: nom,
				Version: version, Motif: input.Note,
			})
		}
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"id": id, "status": input.Status})
}

func allowedRevisionTransition(from, to string) bool {
	switch from {
	case "submitted":
		return to == "in_review"
	case "in_review":
		return to == "pending_approval" || to == "rejected"
	case "pending_approval":
		return to == "approved" || to == "rejected"
	default:
		return false
	}
}

func (s *service) publishRevisionHandler(w http.ResponseWriter, r *http.Request) {
	if !httpx.Method(w, r, http.MethodPost) || !s.requireAdmin(w, r) {
		return
	}
	session, ok, err := authz.Compte(r)
	if err != nil || !ok {
		httpx.Error(w, http.StatusUnauthorized, "session administrateur invalide")
		return
	}
	if !session.PeutAccederAUneSection("produits", "seo") ||
		!session.PeutAccederAUneSection("contenu") {
		httpx.Error(w, http.StatusForbidden, "la publication exige aussi les accès produits et médias")
		return
	}
	if err := s.publishRevision(r, r.PathValue("id"), session.Email); err != nil {
		httpx.Error(w, http.StatusBadGateway, err.Error())
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "published"})
}
