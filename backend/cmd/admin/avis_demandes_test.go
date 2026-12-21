package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func baseFileAvis(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	maintenant := time.Now().UTC().Format(time.RFC3339)
	insertion := func(id, commande, statut, erreur string, tentatives int) {
		t.Helper()
		if _, err := db.ExecContext(context.Background(), `INSERT INTO review_invitations
			(id,idempotency_key,email,first_name,last_name,order_number,products_json,
			 status,attempts,next_attempt_at,last_error,created_at,updated_at)
			VALUES(?,?,'awa@example.test','Awa','Diop',?,'[{"sku":"p1","name":"Sérum"}]',?,?,?,?,?,?)`,
			id, "avis:"+commande, commande, statut, tentatives, maintenant, erreur,
			maintenant, maintenant); err != nil {
			t.Fatal(err)
		}
	}
	insertion("i1", "CMD-1", "envoye", "", 1)
	insertion("i2", "CMD-2", "en-attente", "kundello a répondu 401: refusé", 2)
	insertion("i3", "CMD-3", "abandonne", "adresse en liste de suppression (desabonnement)", 1)
	return db
}

func lireFile(t *testing.T, db *database.DB, requete string) fileAvisReponse {
	t.Helper()
	r := httptest.NewRequest(http.MethodGet, "/v1/admin/avis-demandes"+requete, nil)
	r.Header.Set("Authorization", "Bearer valid-test-token")
	w := httptest.NewRecorder()
	fileAvisHandler(db).ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var reponse fileAvisReponse
	if err := json.Unmarshal(w.Body.Bytes(), &reponse); err != nil {
		t.Fatal(err)
	}
	return reponse
}

func TestLaFileCompteEtDetailleChaqueDemande(t *testing.T) {
	testAdminAuth(t)
	reponse := lireFile(t, baseFileAvis(t), "")

	if reponse.Compteurs["envoye"] != 1 || reponse.Compteurs["en-attente"] != 1 ||
		reponse.Compteurs["abandonne"] != 1 {
		t.Errorf("compteurs = %+v", reponse.Compteurs)
	}
	if len(reponse.Demandes) != 3 {
		t.Fatalf("%d demande(s), attendu 3", len(reponse.Demandes))
	}
	for _, demande := range reponse.Demandes {
		if demande.Produits != 1 {
			t.Errorf("%s: %d produit(s), attendu 1", demande.Commande, demande.Produits)
		}
		if demande.Nom != "Awa Diop" {
			t.Errorf("nom = %q", demande.Nom)
		}
	}
	// Le motif d'échec doit remonter tel quel: c'est la seule chose qui dise
	// quoi corriger.
	var enAttente demandeAvis
	for _, demande := range reponse.Demandes {
		if demande.Commande == "CMD-2" {
			enAttente = demande
		}
	}
	if enAttente.DerniereErr == "" || enAttente.Tentatives != 2 {
		t.Errorf("demande en attente = %+v", enAttente)
	}
	if enAttente.ProchainEcc == "" {
		t.Error("une demande en attente doit annoncer son prochain essai")
	}
}

// Une demande conclue n'a plus d'essai à venir: afficher une date laisserait
// croire qu'il se passera encore quelque chose.
func TestUneDemandeConclueNAnnoncePasDEssai(t *testing.T) {
	testAdminAuth(t)
	reponse := lireFile(t, baseFileAvis(t), "?statut=envoye")
	if len(reponse.Demandes) != 1 {
		t.Fatalf("%d demande(s), attendu 1", len(reponse.Demandes))
	}
	if reponse.Demandes[0].ProchainEcc != "" {
		t.Errorf("prochain essai = %q sur une demande envoyée", reponse.Demandes[0].ProchainEcc)
	}
	// Les compteurs restent ceux de la file entière: filtrer l'affichage ne
	// doit pas faire croire que le reste a disparu.
	if reponse.Compteurs["abandonne"] != 1 {
		t.Errorf("compteurs après filtre = %+v", reponse.Compteurs)
	}
}

// Sans KUNDELLO_AUTH, l'écran doit le dire: c'est la première explication
// d'une file qui ne bouge pas.
func TestLaFileSignaleLAbsenceDeConfiguration(t *testing.T) {
	testAdminAuth(t)
	t.Setenv("KUNDELLO_AUTH", "")
	if lireFile(t, baseFileAvis(t), "").Configure {
		t.Error("la file se déclare configurée sans identifiant")
	}
	t.Setenv("KUNDELLO_AUTH", "Basic jeton-de-test")
	if !lireFile(t, baseFileAvis(t), "").Configure {
		t.Error("la file se déclare non configurée alors que l’identifiant est posé")
	}
}

func TestLaFileExigeUnAdministrateur(t *testing.T) {
	testAdminAuth(t)
	w := httptest.NewRecorder()
	fileAvisHandler(baseFileAvis(t)).ServeHTTP(w,
		httptest.NewRequest(http.MethodGet, "/v1/admin/avis-demandes", nil))
	if w.Code != http.StatusUnauthorized {
		t.Errorf("statut sans jeton = %d, attendu 401", w.Code)
	}
}

// Relancer une demande abandonnée la remet en file avec un compteur neuf:
// sans remise à zéro, elle serait réabandonnée au premier échec suivant.
func TestRelancerRemetLaDemandeEnFileAvecUnCompteurNeuf(t *testing.T) {
	testAdminAuth(t)
	db := baseFileAvis(t)

	r := httptest.NewRequest(http.MethodPost, "/v1/admin/avis-demandes/i3/reessayer", nil)
	r.SetPathValue("id", "i3")
	r.Header.Set("Authorization", "Bearer valid-test-token")
	w := httptest.NewRecorder()
	avisRelancerHandler(db).ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}
	var statut, erreur string
	var tentatives int
	if err := db.QueryRow(`SELECT status,attempts,last_error FROM review_invitations WHERE id='i3'`).
		Scan(&statut, &tentatives, &erreur); err != nil {
		t.Fatal(err)
	}
	if statut != "en-attente" || tentatives != 0 || erreur != "" {
		t.Errorf("après relance: statut=%q tentatives=%d erreur=%q", statut, tentatives, erreur)
	}
}

// Une demande déjà transmise ne se relance pas: ce serait demander deux fois
// le même avis à la même cliente.
func TestOnNeRelancePasUneDemandeDejaTransmise(t *testing.T) {
	testAdminAuth(t)
	db := baseFileAvis(t)

	r := httptest.NewRequest(http.MethodPost, "/v1/admin/avis-demandes/i1/reessayer", nil)
	r.SetPathValue("id", "i1")
	r.Header.Set("Authorization", "Bearer valid-test-token")
	w := httptest.NewRecorder()
	avisRelancerHandler(db).ServeHTTP(w, r)
	if w.Code != http.StatusNotFound {
		t.Errorf("statut = %d, attendu 404", w.Code)
	}
}
