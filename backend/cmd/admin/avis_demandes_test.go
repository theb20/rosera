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
	"github.com/theb20/rosera/backend/internal/kundello"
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
	commandeRelancable(t, db, "CMD-3")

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

// commandeRelancable pose la commande et la fiche que la relance relit.
func commandeRelancable(t *testing.T, db *database.DB, numero string) {
	t.Helper()
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO products(id,name,price,payload_json) VALUES('p1','Sérum',1000,?)`,
		`{"images":["https://exemple.test/serum.jpg"]}`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO orders(id,number,status,currency,subtotal,total,
		 customer_snapshot,payload_json,placed_at)
		 VALUES('o1',?,'livree','XOF',1000,1000,'{}',?,'2026-12-20T10:00:00Z')`,
		numero, `{"items":[{"productId":"p1","name":"Sérum éclat","qty":1}]}`); err != nil {
		t.Fatal(err)
	}
}

/*
 * La relance reconstruit la liste des produits, elle ne rejoue pas celle qui
 * avait été figée.
 *
 * C'est tout l'intérêt du geste: une demande mise en file avant un correctif
 * porte la charge utile fautive — ici, un produit sans photo, que Kundello
 * refuse — et la rejouer à l'identique échouerait exactement de la même
 * façon.
 */
func TestLaRelanceReconstruitLesProduitsDepuisLeCatalogue(t *testing.T) {
	testAdminAuth(t)
	db := baseFileAvis(t)
	commandeRelancable(t, db, "CMD-3")
	// La demande figée porte un produit sans photo, comme avant le correctif.
	if _, err := db.ExecContext(context.Background(),
		`UPDATE review_invitations SET products_json=? WHERE id='i3'`,
		`[{"sku":"p1","name":"Sérum éclat"}]`); err != nil {
		t.Fatal(err)
	}

	r := httptest.NewRequest(http.MethodPost, "/v1/admin/avis-demandes/i3/reessayer", nil)
	r.SetPathValue("id", "i3")
	r.Header.Set("Authorization", "Bearer valid-test-token")
	w := httptest.NewRecorder()
	avisRelancerHandler(db).ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("statut = %d (%s)", w.Code, w.Body.String())
	}

	var charge string
	if err := db.QueryRow(`SELECT products_json FROM review_invitations WHERE id='i3'`).
		Scan(&charge); err != nil {
		t.Fatal(err)
	}
	var produits []kundello.Produit
	if err := json.Unmarshal([]byte(charge), &produits); err != nil {
		t.Fatal(err)
	}
	if len(produits) != 1 {
		t.Fatalf("%d produit(s) après relance, attendu 1", len(produits))
	}
	if produits[0].Photo != "https://exemple.test/serum.jpg" {
		t.Errorf("photo après relance = %q: la liste n’a pas été reconstruite", produits[0].Photo)
	}
}
