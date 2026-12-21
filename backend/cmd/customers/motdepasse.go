package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// Réinitialisation de mot de passe.
//
// Trois règles gouvernent ce fichier, et chacune répare une faute courante.
//
// 1. La demande répond toujours la même chose, compte connu ou non. Une
//    réponse qui distingue les deux transforme le formulaire en annuaire :
//    on y teste des adresses jusqu'à savoir qui est cliente.
//
// 2. Le jeton n'est jamais rangé en clair. La base garde son empreinte,
//    comme pour les sessions : une fuite ne doit pas livrer de quoi prendre
//    la main sur des comptes.
//
// 3. Réinitialiser ferme toutes les sessions. Quelqu'un qui change son mot
//    de passe parce qu'il se croit compromis doit effectivement mettre
//    l'intrus dehors — sinon le geste ne sert à rien.

const (
	resetPath = "/v1/customers/mot-de-passe"

	// Une heure: assez pour aller chercher son courrier, trop peu pour
	// qu'un lien oublié dans une boîte reste une clé ouverte.
	dureeReset = time.Hour

	// Au-delà, on ne crée plus de jeton et on répond quand même la phrase
	// habituelle: inonder la boîte de quelqu'un ne doit pas être possible,
	// et le lui faire savoir non plus.
	demandesResetMax = 5
	fenetreReset     = time.Hour
)

type demandeResetRequest struct {
	Email          string `json:"email"`
	TurnstileToken string `json:"turnstileToken"`
}

type appliquerResetRequest struct {
	Token          string `json:"token"`
	Password       string `json:"password"`
	TurnstileToken string `json:"turnstileToken"`
}

// motDePasse aiguille les deux temps de la réinitialisation.
func motDePasse(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reste := strings.Trim(strings.TrimPrefix(r.URL.Path, resetPath), "/")
		switch {
		case reste == "" && r.Method == http.MethodPost:
			demanderReset(db, w, r)
		case reste == "nouveau" && r.Method == http.MethodPost:
			appliquerReset(db, w, r)
		default:
			httpx.Error(w, http.StatusNotFound, "route not found")
		}
	}
}

// reponseNeutre est ce que voit toujours celui qui demande une
// réinitialisation, que l'adresse soit connue ou non.
func reponseNeutre(w http.ResponseWriter) {
	httpx.JSON(w, http.StatusAccepted, map[string]string{
		"message": "Si un compte existe pour cette adresse, un lien de réinitialisation lui sera envoyé.",
	})
}

func demanderReset(db *database.DB, w http.ResponseWriter, r *http.Request) {
	var saisie demandeResetRequest
	if !decodeAccountBody(w, r, &saisie) {
		return
	}
	if !turnstile.Enforce(w, r, saisie.TurnstileToken, turnstile.ClientIP(r), "password_reset") {
		return
	}
	email := strings.ToLower(strings.TrimSpace(saisie.Email))
	if email == "" {
		reponseNeutre(w)
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start password transaction")
		return
	}
	defer tx.Rollback()

	var id, prenom, statut string
	var empreinte string
	err = tx.QueryRowContext(r.Context(),
		`SELECT id,first_name,status,password_hash FROM customers WHERE email=? COLLATE NOCASE`, email).
		Scan(&id, &prenom, &statut, &empreinte)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		reponseNeutre(w)
		return
	case err != nil:
		httpx.Error(w, http.StatusInternalServerError, "could not read the account")
		return
	}
	// Un compte bloqué ou anonymisé ne se réinitialise pas, et on ne le dit
	// pas davantage: la réponse reste la même.
	if statut != statutActif || empreinte == "" {
		reponseNeutre(w)
		return
	}

	var recentes int
	if err := tx.QueryRowContext(r.Context(),
		`SELECT count(*) FROM password_resets WHERE customer_id=? AND created_at>?`,
		id, time.Now().UTC().Add(-fenetreReset).Format(time.RFC3339Nano)).Scan(&recentes); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read reset history")
		return
	}
	if recentes >= demandesResetMax {
		reponseNeutre(w)
		return
	}

	jeton, err := jetonReset()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create the reset token")
		return
	}
	resetID, err := randomID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create the reset token")
		return
	}
	maintenant := time.Now().UTC()
	if _, err := tx.ExecContext(r.Context(), `INSERT INTO password_resets
		(id,customer_id,token_hash,requested_ip,created_at,expires_at)
		VALUES(?,?,?,?,?,?)`,
		resetID, id, hashSessionToken(jeton), adresseAppelante(r),
		maintenant.Format(time.RFC3339Nano), maintenant.Add(dureeReset).Format(time.RFC3339Nano)); err != nil {
		log.Printf("insert password reset: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "could not create the reset token")
		return
	}

	if err := mettreEnFileMotDePasseOublie(r.Context(), tx, resetID, email, prenom, jeton); err != nil {
		log.Printf("lien de réinitialisation non mis en file: %v", err)
		reponseNeutre(w)
		return
	}

	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not create the reset token")
		return
	}
	reponseNeutre(w)
}

func appliquerReset(db *database.DB, w http.ResponseWriter, r *http.Request) {
	var saisie appliquerResetRequest
	if !decodeAccountBody(w, r, &saisie) {
		return
	}
	if !turnstile.Enforce(w, r, saisie.TurnstileToken, turnstile.ClientIP(r), "password_reset") {
		return
	}
	jeton := strings.TrimSpace(saisie.Token)
	if jeton == "" {
		httpx.Error(w, http.StatusBadRequest, "a reset token is required")
		return
	}
	if !validPassword(saisie.Password) {
		httpx.Error(w, http.StatusBadRequest, "the password must be between 10 and 200 characters")
		return
	}
	if len(jeton) != hex.EncodedLen(32) {
		httpx.Error(w, http.StatusNotFound, "this reset link is not valid")
		return
	}
	if _, err := hex.DecodeString(jeton); err != nil {
		httpx.Error(w, http.StatusNotFound, "this reset link is not valid")
		return
	}

	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		httpx.Error(w, http.StatusServiceUnavailable, "could not start password transaction")
		return
	}
	defer tx.Rollback()

	var resetID, clientID, expireA string
	var utiliseA sql.NullString
	err = tx.QueryRowContext(r.Context(),
		`SELECT id,customer_id,expires_at,used_at FROM password_resets WHERE token_hash=?`,
		hashSessionToken(jeton)).Scan(&resetID, &clientID, &expireA, &utiliseA)
	if errors.Is(err, sql.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "this reset link is not valid")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the reset token")
		return
	}
	// Un jeton déjà consommé et un jeton expiré se distinguent: celui qui
	// reclique sur son propre lien n'a pas le même problème que celui dont
	// le lien a vieilli.
	if utiliseA.Valid && utiliseA.String != "" {
		httpx.Error(w, http.StatusConflict, "this reset link has already been used")
		return
	}
	limite, err := time.Parse(time.RFC3339Nano, expireA)
	if err != nil || !time.Now().UTC().Before(limite) {
		httpx.Error(w, http.StatusGone, "this reset link has expired")
		return
	}

	var email, prenom, statut string
	if err := tx.QueryRowContext(r.Context(),
		`SELECT email,first_name,status FROM customers WHERE id=?`, clientID).
		Scan(&email, &prenom, &statut); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not read the account")
		return
	}
	if statut != statutActif {
		httpx.Error(w, http.StatusForbidden, "this account is suspended")
		return
	}

	empreinte, sel, err := hashPassword(saisie.Password)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not store the password")
		return
	}
	maintenant := time.Now().UTC()
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE customers SET password_hash=?,password_salt=?,password_iterations=?,updated_at=? WHERE id=?`,
		empreinte, sel, pbkdf2Iterations, maintenant.Format(time.RFC3339), clientID); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not store the password")
		return
	}
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE password_resets SET used_at=? WHERE id=?`, maintenant.Format(time.RFC3339Nano), resetID); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close the reset token")
		return
	}
	// Les autres jetons en cours tombent avec: en demander trois et n'en
	// consommer qu'un laisserait deux clés valides derrière soi.
	if _, err := tx.ExecContext(r.Context(),
		`UPDATE password_resets SET used_at=? WHERE customer_id=? AND used_at IS NULL`,
		maintenant.Format(time.RFC3339Nano), clientID); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close the reset tokens")
		return
	}
	// Et toutes les sessions: c'est tout l'intérêt du geste.
	fermees, err := tx.ExecContext(r.Context(), `DELETE FROM customer_sessions WHERE customer_id=?`, clientID)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not close the sessions")
		return
	}
	nombre, _ := fermees.RowsAffected()

	mettreEnFileMotDePasseModifie(r.Context(), tx, clientID, email, prenom, nombre)

	if err := tx.Commit(); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "could not store the password")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"message":        "Votre mot de passe a été modifié. Vous pouvez vous connecter.",
		"sessionsClosed": nombre,
	})
}

// jetonReset tire un jeton de 32 octets.
func jetonReset() (string, error) {
	brut := make([]byte, 32)
	if _, err := rand.Read(brut); err != nil {
		return "", err
	}
	return hex.EncodeToString(brut), nil
}

// adresseAppelante rend l'adresse d'origine de la demande, sans le port.
func adresseAppelante(r *http.Request) string {
	adresse := r.RemoteAddr
	if i := strings.LastIndex(adresse, ":"); i > 0 {
		adresse = adresse[:i]
	}
	return strings.Trim(adresse, "[]")
}
