package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/theb20/rosera/backend/internal/authz"
	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/password"
)

/*
 * Comptes du back-office et attribution des rôles.
 *
 * Jusqu'ici un compte ne se créait qu'en ligne de commande (`cmd/adminuser`),
 * sur la machine qui porte la base. La boutique ne peut pas ouvrir un accès à
 * une employée sans qu'on ouvre un terminal, et tous les comptes avaient
 * exactement les mêmes pouvoirs.
 *
 * Trois rôles, et seulement trois, parce que ce sont les trois que le serveur
 * sait réellement faire respecter (voir internal/authz) :
 *
 *   - proprietaire  — tout, y compris les comptes et les rôles ;
 *   - gestionnaire  — tout le back-office, sauf les comptes et les rôles ;
 *   - lecteur       — consultation seule, partout.
 *
 * Un quatrième rôle « marketing » ou « magasinière » aurait l'air plus fin,
 * mais rien dans le code ne saurait l'appliquer : ce serait une étiquette qui
 * laisse croire à une restriction inexistante. Tant que les droits ne sont pas
 * découpés par domaine, ces trois-là sont les seuls honnêtes.
 *
 * Deux garde-fous valent d'être expliqués, car ils refusent des requêtes qui
 * paraissent légitimes :
 *
 *   - on ne modifie pas son propre rôle ni son propre statut. Sinon la seule
 *     propriétaire peut se rétrograder d'un clic et personne ne peut plus
 *     rendre un rôle à personne ;
 *   - il reste toujours au moins une propriétaire active. Même raison, prise
 *     par l'autre bout.
 */

type compteAdmin struct {
	ID                string `json:"id"`
	Email             string `json:"email"`
	Nom               string `json:"nom"`
	Role              string `json:"role"`
	Statut            string `json:"statut"`
	CreeLe            string `json:"creeLe"`
	CreePar           string `json:"creePar,omitempty"`
	DerniereConnexion string `json:"derniereConnexion,omitempty"`
	SessionsActives   int    `json:"sessionsActives"`
}

type compteMoi struct {
	Email      string `json:"email"`
	Role       string `json:"role"`
	PeutGerer  bool   `json:"peutGerer"`
	PeutEcrire bool   `json:"peutEcrire"`
}

type comptesReponse struct {
	Moi     compteMoi     `json:"moi"`
	Comptes []compteAdmin `json:"comptes"`
	Roles   []roleDecrit  `json:"roles"`
}

type roleDecrit struct {
	Cle         string `json:"cle"`
	Libelle     string `json:"libelle"`
	Description string `json:"description"`
}

// rolesDecrits : la même liste que celle appliquée par authz, avec de quoi
// l'afficher. Elle est servie par l'API pour que l'écran ne réinvente pas sa
// propre liste, qui finirait par diverger de ce que le serveur applique.
var rolesDecrits = []roleDecrit{
	{authz.RoleProprietaire, "Propriétaire", "Tous les droits, y compris la création de comptes et l’attribution des rôles."},
	{authz.RoleGestionnaire, "Gestionnaire", "Gère la boutique au quotidien : commandes, catalogue, clientes, e-mails. Ne touche pas aux comptes."},
	{authz.RoleLecteur, "Lecteur", "Consultation seule. Peut tout voir, ne peut rien modifier."},
}

func roleConnu(role string) bool {
	for _, decrit := range rolesDecrits {
		if decrit.Cle == role {
			return true
		}
	}
	return false
}

func comptesHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		session, ok := authz.Exiger(w, r)
		if !ok {
			return
		}
		comptes, err := listerComptesAdmin(r.Context(), db)
		if err != nil {
			log.Printf("list admin accounts: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "la liste des comptes n’a pas pu être lue")
			return
		}
		httpx.JSON(w, http.StatusOK, comptesReponse{
			Moi: compteMoi{
				Email:      session.Email,
				Role:       session.Role,
				PeutGerer:  session.PeutGererLesComptes(),
				PeutEcrire: session.PeutEcrire(),
			},
			Comptes: comptes,
			Roles:   rolesDecrits,
		})
	}
}

func listerComptesAdmin(ctx context.Context, db *database.DB) ([]compteAdmin, error) {
	rows, err := db.QueryContext(ctx, `SELECT u.id,u.email,u.name,u.role,u.status,u.created_at,
			COALESCE(u.created_by,''),COALESCE(u.last_login_at,''),
			(SELECT count(*) FROM admin_sessions s
				WHERE s.email=u.email COLLATE NOCASE AND s.expires_at>?)
		FROM admin_users u ORDER BY u.role='proprietaire' DESC,u.email`,
		time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	comptes := []compteAdmin{}
	for rows.Next() {
		var compte compteAdmin
		if err := rows.Scan(&compte.ID, &compte.Email, &compte.Nom, &compte.Role, &compte.Statut,
			&compte.CreeLe, &compte.CreePar, &compte.DerniereConnexion, &compte.SessionsActives); err != nil {
			return nil, err
		}
		comptes = append(comptes, compte)
	}
	return comptes, rows.Err()
}

type compteCreation struct {
	Email      string `json:"email"`
	Nom        string `json:"nom"`
	Role       string `json:"role"`
	MotDePasse string `json:"motDePasse"`
}

func compteCreerHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		session, ok := exigerProprietaire(w, r)
		if !ok {
			return
		}
		var demande compteCreation
		if err := lireCorps(r, &demande); err != nil {
			httpx.Error(w, http.StatusBadRequest, "requête illisible")
			return
		}
		adresse, err := adresseValide(demande.Email)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		role := strings.TrimSpace(demande.Role)
		if role == "" {
			role = authz.RoleGestionnaire
		}
		if !roleConnu(role) {
			httpx.Error(w, http.StatusBadRequest, "rôle inconnu")
			return
		}
		if err := motDePasseValide(demande.MotDePasse); err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		nom := strings.TrimSpace(demande.Nom)
		if nom == "" {
			nom = adresse
		}

		hash, sel, err := password.Hash(demande.MotDePasse)
		if err != nil {
			log.Printf("hash admin password: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			log.Printf("begin admin account creation: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}
		defer tx.Rollback()

		var existe int
		if err := tx.QueryRowContext(r.Context(),
			`SELECT count(*) FROM admin_users WHERE email=? COLLATE NOCASE`, adresse).Scan(&existe); err != nil {
			log.Printf("check existing admin account: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}
		if existe > 0 {
			httpx.Error(w, http.StatusConflict, "un compte existe déjà pour cette adresse")
			return
		}
		identifiant := uuid.NewString()
		horodatage := time.Now().UTC().Format(time.RFC3339)
		if _, err := tx.ExecContext(r.Context(), `INSERT INTO admin_users
			(id,email,name,password_hash,password_salt,password_iterations,status,role,created_by,created_at,updated_at)
			VALUES(?,?,?,?,?,?,'active',?,?,?,?)`,
			identifiant, adresse, nom, hash, sel, password.Iterations, role,
			session.Email, horodatage, horodatage); err != nil {
			log.Printf("insert admin account: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}
		// Le mot de passe n'est jamais journalisé, ni en clair ni haché.
		if err := journaliserCompte(r.Context(), tx, session.Email, "admin_account.create", identifiant,
			map[string]any{"email": adresse, "role": role}); err != nil {
			log.Printf("audit admin account creation: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit admin account creation: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être créé")
			return
		}
		httpx.JSON(w, http.StatusCreated, compteAdmin{
			ID: identifiant, Email: adresse, Nom: nom, Role: role,
			Statut: "active", CreeLe: horodatage, CreePar: session.Email,
		})
	}
}

type compteModification struct {
	Role   *string `json:"role"`
	Statut *string `json:"statut"`
}

func compteModifierHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPatch) {
			return
		}
		session, ok := exigerProprietaire(w, r)
		if !ok {
			return
		}
		var demande compteModification
		if err := lireCorps(r, &demande); err != nil {
			httpx.Error(w, http.StatusBadRequest, "requête illisible")
			return
		}
		if demande.Role == nil && demande.Statut == nil {
			httpx.Error(w, http.StatusBadRequest, "rien à modifier")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			log.Printf("begin admin account update: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
			return
		}
		defer tx.Rollback()

		identifiant := r.PathValue("id")
		var email, roleActuel, statutActuel string
		err = tx.QueryRowContext(r.Context(),
			`SELECT email,role,status FROM admin_users WHERE id=?`, identifiant).
			Scan(&email, &roleActuel, &statutActuel)
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "compte introuvable")
			return
		}
		if err != nil {
			log.Printf("read admin account: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
			return
		}
		if strings.EqualFold(email, session.Email) {
			httpx.Error(w, http.StatusForbidden,
				"vous ne pouvez pas modifier votre propre rôle ni votre propre accès : demandez-le à une autre propriétaire")
			return
		}

		role, statut := roleActuel, statutActuel
		if demande.Role != nil {
			role = strings.TrimSpace(*demande.Role)
			if !roleConnu(role) {
				httpx.Error(w, http.StatusBadRequest, "rôle inconnu")
				return
			}
		}
		if demande.Statut != nil {
			statut = strings.TrimSpace(*demande.Statut)
			if statut != "active" && statut != "suspended" {
				httpx.Error(w, http.StatusBadRequest, "statut inconnu")
				return
			}
		}
		if role == roleActuel && statut == statutActuel {
			httpx.Error(w, http.StatusBadRequest, "rien à modifier")
			return
		}

		// Retirer la dernière propriétaire active fermerait la porte à clé de
		// l'intérieur: plus personne ne pourrait attribuer de rôle ensuite.
		perdPouvoir := roleActuel == authz.RoleProprietaire && statutActuel == "active" &&
			(role != authz.RoleProprietaire || statut != "active")
		if perdPouvoir {
			var restantes int
			if err := tx.QueryRowContext(r.Context(),
				`SELECT count(*) FROM admin_users WHERE role=? AND status='active' AND id<>?`,
				authz.RoleProprietaire, identifiant).Scan(&restantes); err != nil {
				log.Printf("count remaining owners: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
				return
			}
			if restantes == 0 {
				httpx.Error(w, http.StatusConflict,
					"il doit rester au moins une propriétaire active : nommez-en une autre d’abord")
				return
			}
		}

		if _, err := tx.ExecContext(r.Context(),
			`UPDATE admin_users SET role=?,status=?,updated_at=? WHERE id=?`,
			role, statut, time.Now().UTC().Format(time.RFC3339), identifiant); err != nil {
			log.Printf("update admin account: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
			return
		}
		// Suspendre doit déconnecter tout de suite. La session est déjà
		// invalidée par la jointure côté authentification; on supprime aussi
		// les jetons pour ne pas garder de dormants.
		if statut == "suspended" {
			if _, err := tx.ExecContext(r.Context(),
				`DELETE FROM admin_sessions WHERE email=? COLLATE NOCASE`, email); err != nil {
				log.Printf("close sessions of suspended admin: %v", err)
				httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
				return
			}
		}
		if err := journaliserCompte(r.Context(), tx, session.Email, "admin_account.update", identifiant,
			map[string]any{
				"email":       email,
				"roleAvant":   roleActuel,
				"role":        role,
				"statutAvant": statutActuel,
				"statut":      statut,
			}); err != nil {
			log.Printf("audit admin account update: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit admin account update: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le compte n’a pas pu être modifié")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"id": identifiant, "role": role, "statut": statut})
	}
}

type compteMotDePasse struct {
	MotDePasse string `json:"motDePasse"`
}

func compteMotDePasseHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodPost) {
			return
		}
		session, ok := exigerProprietaire(w, r)
		if !ok {
			return
		}
		var demande compteMotDePasse
		if err := lireCorps(r, &demande); err != nil {
			httpx.Error(w, http.StatusBadRequest, "requête illisible")
			return
		}
		if err := motDePasseValide(demande.MotDePasse); err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		hash, sel, err := password.Hash(demande.MotDePasse)
		if err != nil {
			log.Printf("hash admin password: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			log.Printf("begin admin password reset: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		defer tx.Rollback()

		identifiant := r.PathValue("id")
		var email string
		err = tx.QueryRowContext(r.Context(), `SELECT email FROM admin_users WHERE id=?`, identifiant).Scan(&email)
		if errors.Is(err, sql.ErrNoRows) {
			httpx.Error(w, http.StatusNotFound, "compte introuvable")
			return
		}
		if err != nil {
			log.Printf("read admin account: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE admin_users
			SET password_hash=?,password_salt=?,password_iterations=?,updated_at=? WHERE id=?`,
			hash, sel, password.Iterations, time.Now().UTC().Format(time.RFC3339), identifiant); err != nil {
			log.Printf("update admin password: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		// Changer un mot de passe sans fermer les sessions ne protège de rien:
		// le navigateur qu'on voulait déconnecter garderait son jeton.
		resultat, err := tx.ExecContext(r.Context(),
			`DELETE FROM admin_sessions WHERE email=? COLLATE NOCASE`, email)
		if err != nil {
			log.Printf("close sessions after password reset: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		fermees, _ := resultat.RowsAffected()
		if err := journaliserCompte(r.Context(), tx, session.Email, "admin_account.password", identifiant,
			map[string]any{"email": email, "sessionsFermees": fermees}); err != nil {
			log.Printf("audit admin password reset: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		if err := tx.Commit(); err != nil {
			log.Printf("commit admin password reset: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "le mot de passe n’a pas pu être changé")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{"id": identifiant, "sessionsFermees": fermees})
	}
}

// exigerProprietaire ajoute la seconde règle centrale: seule une propriétaire
// touche aux comptes et aux rôles. Un gestionnaire qui pourrait se promouvoir
// rendrait la hiérarchie décorative.
func exigerProprietaire(w http.ResponseWriter, r *http.Request) (authz.Session, bool) {
	session, ok := authz.Exiger(w, r)
	if !ok {
		return session, false
	}
	if !session.PeutGererLesComptes() {
		httpx.Error(w, http.StatusForbidden, "seule une propriétaire peut gérer les comptes et les rôles")
		return session, false
	}
	return session, true
}

func lireCorps(r *http.Request, cible any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(cible)
}

func adresseValide(brut string) (string, error) {
	adresse := strings.ToLower(strings.TrimSpace(brut))
	if adresse == "" {
		return "", errors.New("l’adresse e-mail est obligatoire")
	}
	if !strings.Contains(adresse, "@") || strings.ContainsAny(adresse, " \t\r\n") {
		return "", errors.New("adresse e-mail invalide")
	}
	return adresse, nil
}

func motDePasseValide(motDePasse string) error {
	switch longueur := len([]rune(motDePasse)); {
	case longueur < password.MinLength:
		return errors.New("le mot de passe doit faire au moins 10 caractères")
	case longueur > password.MaxLength:
		return errors.New("le mot de passe est trop long")
	}
	return nil
}

func journaliserCompte(ctx context.Context, tx *sql.Tx, acteur, action, identifiant string, details map[string]any) error {
	if acteur == "" {
		acteur = "admin"
	}
	charge, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO audit_events(id,actor,action,resource,resource_id,payload_json)
		VALUES(?,?,?,'admin_account',?,?)`, uuid.NewString(), acteur, action, identifiant, string(charge))
	return err
}
