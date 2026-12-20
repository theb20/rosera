package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

// authAvecRole fait répondre le service d'authentification avec un rôle
// donné, ce que le serveur de test générique ne sait pas faire.
func authAvecRole(t *testing.T, email, role string) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer valid-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"email": email, "role": role})
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)
}

func baseComptes(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	horodatage := time.Now().UTC().Format(time.RFC3339)
	for _, compte := range []struct{ id, email, role, statut string }{
		{"u1", "patronne@rosera.test", "proprietaire", "active"},
		{"u2", "awa@rosera.test", "gestionnaire", "active"},
	} {
		if _, err := db.ExecContext(context.Background(), `INSERT INTO admin_users
			(id,email,name,password_hash,password_salt,password_iterations,status,role,created_at,updated_at)
			VALUES(?,?,?,'h','s',1,?,?,?,?)`,
			compte.id, compte.email, compte.email, compte.statut, compte.role, horodatage, horodatage); err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func requete(t *testing.T, handler http.HandlerFunc, methode, chemin, corps string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(methode, chemin, strings.NewReader(corps))
	r.Header.Set("Authorization", "Bearer valid-test-token")
	// Le mux renseigne {id} en production; hors mux, le test doit le poser.
	const prefixe = "/v1/admin/utilisateurs/"
	if reste, trouve := strings.CutPrefix(chemin, prefixe); trouve {
		r.SetPathValue("id", strings.SplitN(reste, "/", 2)[0])
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func TestProprietaireCreeUnCompteAvecSonRole(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	db := baseComptes(t)

	reponse := requete(t, compteCreerHandler(db), http.MethodPost, "/v1/admin/utilisateurs",
		`{"email":"Fatou@Rosera.test","nom":"Fatou","role":"lecteur","motDePasse":"motdepasse-long"}`)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("statut = %d (%s), attendu 201", reponse.Code, reponse.Body.String())
	}

	var role, statut, creePar, hash string
	if err := db.QueryRowContext(context.Background(),
		`SELECT role,status,created_by,password_hash FROM admin_users WHERE email='fatou@rosera.test'`).
		Scan(&role, &statut, &creePar, &hash); err != nil {
		t.Fatalf("compte créé introuvable: %v", err)
	}
	if role != "lecteur" || statut != "active" {
		t.Errorf("rôle/statut = %q/%q, attendu lecteur/active", role, statut)
	}
	if creePar != "patronne@rosera.test" {
		t.Errorf("créé par = %q, attendu l’adresse de la propriétaire", creePar)
	}
	if hash == "" || hash == "motdepasse-long" {
		t.Errorf("le mot de passe doit être haché, trouvé %q", hash)
	}

	// L'audit doit nommer l'acte et son auteur, sans jamais porter le mot de passe.
	var action, acteur, charge string
	if err := db.QueryRowContext(context.Background(),
		`SELECT action,actor,payload_json FROM audit_events WHERE resource='admin_account'`).
		Scan(&action, &acteur, &charge); err != nil {
		t.Fatalf("aucun événement d’audit: %v", err)
	}
	if action != "admin_account.create" || acteur != "patronne@rosera.test" {
		t.Errorf("audit = %q par %q", action, acteur)
	}
	if strings.Contains(charge, "motdepasse-long") {
		t.Error("le mot de passe apparaît dans le journal d’audit")
	}
}

func TestProprietaireAttribueLesSectionsAccessibles(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	db := baseComptes(t)

	creation := requete(t, compteCreerHandler(db), http.MethodPost, "/v1/admin/utilisateurs",
		`{"email":"Fatou@Rosera.test","role":"gestionnaire","motDePasse":"motdepasse-long","sections":["integrations","retours"]}`)
	if creation.Code != http.StatusCreated {
		t.Fatalf("création avec sections = %d (%s), attendu 201", creation.Code, creation.Body.String())
	}
	var permissions string
	if err := db.QueryRowContext(context.Background(),
		`SELECT permissions_json FROM admin_users WHERE email='fatou@rosera.test'`).Scan(&permissions); err != nil {
		t.Fatal(err)
	}
	if permissions != `["integrations","retours"]` {
		t.Fatalf("permissions stockées = %s", permissions)
	}

	modification := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u2",
		`{"sections":["stock"]}`)
	if modification.Code != http.StatusOK {
		t.Fatalf("modification des sections = %d (%s), attendu 200", modification.Code, modification.Body.String())
	}
	if err := db.QueryRowContext(context.Background(),
		`SELECT permissions_json FROM admin_users WHERE id='u2'`).Scan(&permissions); err != nil {
		t.Fatal(err)
	}
	if permissions != `["stock"]` {
		t.Fatalf("permissions mises à jour = %s", permissions)
	}

	invalid := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u2",
		`{"sections":["root"]}`)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("section inconnue = %d (%s), attendu 400", invalid.Code, invalid.Body.String())
	}
}

func TestSeuleUneProprietaireGereLesComptes(t *testing.T) {
	authAvecRole(t, "awa@rosera.test", "gestionnaire")
	db := baseComptes(t)

	creation := requete(t, compteCreerHandler(db), http.MethodPost, "/v1/admin/utilisateurs",
		`{"email":"x@rosera.test","motDePasse":"motdepasse-long"}`)
	if creation.Code != http.StatusForbidden {
		t.Errorf("création par un gestionnaire = %d, attendu 403", creation.Code)
	}
	promotion := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u2",
		`{"role":"proprietaire"}`)
	if promotion.Code != http.StatusForbidden {
		t.Errorf("auto-promotion = %d, attendu 403", promotion.Code)
	}
	var role string
	if err := db.QueryRowContext(context.Background(),
		`SELECT role FROM admin_users WHERE id='u2'`).Scan(&role); err != nil {
		t.Fatal(err)
	}
	if role != "gestionnaire" {
		t.Errorf("rôle après refus = %q, attendu gestionnaire", role)
	}
}

// Le rôle « lecteur » ne vaut que s'il bloque réellement les écritures, et il
// doit les bloquer partout, pas seulement sur les comptes.
func TestLecteurNePeutRienEcrire(t *testing.T) {
	authAvecRole(t, "stagiaire@rosera.test", "lecteur")
	db := baseComptes(t)

	lecture := requete(t, comptesHandler(db), http.MethodGet, "/v1/admin/utilisateurs", "")
	if lecture.Code != http.StatusOK {
		t.Errorf("lecture = %d, attendu 200", lecture.Code)
	}
	ecriture := requete(t, compteCreerHandler(db), http.MethodPost, "/v1/admin/utilisateurs",
		`{"email":"x@rosera.test","motDePasse":"motdepasse-long"}`)
	if ecriture.Code != http.StatusForbidden {
		t.Errorf("écriture = %d, attendu 403", ecriture.Code)
	}
	// Une route sans rapport avec les comptes: la règle est bien centrale.
	autre := requete(t, emailTemplateCreateHandler(db), http.MethodPost, "/v1/admin/email-templates",
		`{"name":"essai"}`)
	if autre.Code != http.StatusForbidden {
		t.Errorf("écriture hors comptes = %d, attendu 403", autre.Code)
	}
}

func TestOnNeRetirePasLaDerniereProprietaire(t *testing.T) {
	authAvecRole(t, "awa@rosera.test", "proprietaire")
	db := baseComptes(t)

	reponse := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u1",
		`{"role":"lecteur"}`)
	if reponse.Code != http.StatusConflict {
		t.Fatalf("statut = %d (%s), attendu 409", reponse.Code, reponse.Body.String())
	}
	var role string
	if err := db.QueryRowContext(context.Background(),
		`SELECT role FROM admin_users WHERE id='u1'`).Scan(&role); err != nil {
		t.Fatal(err)
	}
	if role != "proprietaire" {
		t.Errorf("rôle = %q, la dernière propriétaire a été rétrogradée", role)
	}
}

func TestOnNeModifiePasSonPropreAcces(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	db := baseComptes(t)

	reponse := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u1",
		`{"statut":"suspended"}`)
	if reponse.Code != http.StatusForbidden {
		t.Fatalf("statut = %d (%s), attendu 403", reponse.Code, reponse.Body.String())
	}
}

func TestSuspendreFermeLesSessionsOuvertes(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	db := baseComptes(t)
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO admin_sessions(token_hash,email,name,created_at,expires_at) VALUES('abc','awa@rosera.test','Awa',?,?)`,
		time.Now().UTC().Format(time.RFC3339),
		time.Now().UTC().Add(time.Hour).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}

	reponse := requete(t, compteModifierHandler(db), http.MethodPatch, "/v1/admin/utilisateurs/u2",
		`{"statut":"suspended"}`)
	if reponse.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s), attendu 200", reponse.Code, reponse.Body.String())
	}
	var restantes int
	if err := db.QueryRowContext(context.Background(),
		`SELECT count(*) FROM admin_sessions WHERE email='awa@rosera.test'`).Scan(&restantes); err != nil {
		t.Fatal(err)
	}
	if restantes != 0 {
		t.Errorf("%d session(s) survivent à la suspension", restantes)
	}
}

func TestMotDePasseTropCourtRefuseEtSessionsFermees(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	db := baseComptes(t)
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO admin_sessions(token_hash,email,name,created_at,expires_at) VALUES('abc','awa@rosera.test','Awa',?,?)`,
		time.Now().UTC().Format(time.RFC3339),
		time.Now().UTC().Add(time.Hour).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}

	court := requete(t, compteMotDePasseHandler(db), http.MethodPost,
		"/v1/admin/utilisateurs/u2/mot-de-passe", `{"motDePasse":"court"}`)
	if court.Code != http.StatusBadRequest {
		t.Errorf("mot de passe court = %d, attendu 400", court.Code)
	}

	bon := requete(t, compteMotDePasseHandler(db), http.MethodPost,
		"/v1/admin/utilisateurs/u2/mot-de-passe", `{"motDePasse":"motdepasse-long"}`)
	if bon.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s), attendu 200", bon.Code, bon.Body.String())
	}
	var restantes int
	if err := db.QueryRowContext(context.Background(),
		`SELECT count(*) FROM admin_sessions WHERE email='awa@rosera.test'`).Scan(&restantes); err != nil {
		t.Fatal(err)
	}
	if restantes != 0 {
		t.Errorf("%d session(s) survivent au changement de mot de passe", restantes)
	}
}

func TestComptesExigeUnAdministrateur(t *testing.T) {
	authAvecRole(t, "patronne@rosera.test", "proprietaire")
	reponse := httptest.NewRecorder()
	comptesHandler(baseComptes(t)).ServeHTTP(reponse,
		httptest.NewRequest(http.MethodGet, "/v1/admin/utilisateurs", nil))
	if reponse.Code != http.StatusUnauthorized {
		t.Errorf("statut sans jeton = %d, attendu 401", reponse.Code)
	}
}
