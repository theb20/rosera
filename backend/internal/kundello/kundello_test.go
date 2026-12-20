package kundello

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
)

func baseAvis(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func invitationType() Invitation {
	return Invitation{
		Cle:      "avis:CMD-1",
		Email:    " Awa@Example.test ",
		Prenom:   "Awa",
		Nom:      "Diop",
		Commande: "CMD-1",
		Produits: []Produit{{SKU: "p1", Nom: "Sérum éclat"}},
	}
}

// Ce que Kundello reçoit est exactement ce que sa documentation attend : les
// champs du formulaire, le `products` encodé en JSON, et l'autorisation.
func TestTransmissionEnvoieLeFormulaireAttendu(t *testing.T) {
	db := baseAvis(t)
	var recu struct {
		methode       string
		autorisation  string
		typeDeContenu string
		champs        map[string]string
	}
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		recu.methode = r.Method
		recu.autorisation = r.Header.Get("Authorization")
		recu.typeDeContenu = r.Header.Get("Content-Type")
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("corps illisible: %v", err)
		}
		recu.champs = map[string]string{}
		for nom, valeurs := range r.MultipartForm.Value {
			recu.champs[nom] = valeurs[0]
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer serveur.Close()

	if _, err := Enqueue(context.Background(), db, invitationType()); err != nil {
		t.Fatal(err)
	}
	envoyeur := Nouveau(db.DB, Configuration{Autorisation: "Basic jeton-de-test", URL: serveur.URL})
	transmises, err := envoyeur.Tour(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if transmises != 1 {
		t.Fatalf("%d invitation(s) transmise(s), attendu 1", transmises)
	}

	if recu.methode != http.MethodPost {
		t.Errorf("méthode = %s, attendu POST", recu.methode)
	}
	if recu.autorisation != "Basic jeton-de-test" {
		t.Error("l’en-tête d’autorisation n’a pas été transmis tel quel")
	}
	if !strings.HasPrefix(recu.typeDeContenu, "multipart/form-data") {
		t.Errorf("content-type = %q, attendu multipart/form-data", recu.typeDeContenu)
	}
	// L'adresse est normalisée: Kundello ne doit pas recevoir deux fois la
	// même cliente sous deux casses différentes.
	if recu.champs["email"] != "awa@example.test" {
		t.Errorf("email = %q, attendu awa@example.test", recu.champs["email"])
	}
	if recu.champs["first_name"] != "Awa" || recu.champs["last_name"] != "Diop" {
		t.Errorf("nom transmis = %q %q", recu.champs["first_name"], recu.champs["last_name"])
	}
	if recu.champs["order_id"] != "CMD-1" {
		t.Errorf("order_id = %q, attendu CMD-1", recu.champs["order_id"])
	}
	var produits []Produit
	if err := json.Unmarshal([]byte(recu.champs["products"]), &produits); err != nil {
		t.Fatalf("products illisible: %v", err)
	}
	if len(produits) != 1 || produits[0].SKU != "p1" || produits[0].Nom != "Sérum éclat" {
		t.Errorf("products = %+v", produits)
	}
	// `nps` n'est pas demandé: la boutique veut des avis, pas un score.
	if _, present := recu.champs["nps"]; present {
		t.Error("nps a été envoyé alors qu’il n’est pas demandé")
	}

	var statut string
	if err := db.QueryRow(`SELECT status FROM review_invitations`).Scan(&statut); err != nil {
		t.Fatal(err)
	}
	if statut != StatutEnvoye {
		t.Errorf("statut = %q, attendu %q", statut, StatutEnvoye)
	}
}

// Une commande livrée deux fois, ou une transition rejouée, ne demande pas
// deux fois le même avis.
func TestMemeCommandeNeDemandeQuUnAvis(t *testing.T) {
	db := baseAvis(t)
	if _, err := Enqueue(context.Background(), db, invitationType()); err != nil {
		t.Fatal(err)
	}
	if _, err := Enqueue(context.Background(), db, invitationType()); err != ErrDejaEnFile {
		t.Fatalf("seconde mise en file = %v, attendu ErrDejaEnFile", err)
	}
	var nombre int
	if err := db.QueryRow(`SELECT count(*) FROM review_invitations`).Scan(&nombre); err != nil {
		t.Fatal(err)
	}
	if nombre != 1 {
		t.Errorf("%d invitation(s) en file, attendu 1", nombre)
	}
}

// Un désabonnement vaut pour la boutique entière: il ne doit pas suffire de
// confier l'adresse à un tiers pour continuer à écrire.
func TestAdresseDesabonneeNestPasRemiseAuTiers(t *testing.T) {
	db := baseAvis(t)
	if _, err := db.Exec(`INSERT INTO email_suppressions(email,reason) VALUES('awa@example.test','desabonnement')`); err != nil {
		t.Fatal(err)
	}
	appele := false
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appele = true
		w.WriteHeader(http.StatusOK)
	}))
	defer serveur.Close()

	if _, err := Enqueue(context.Background(), db, invitationType()); err != nil {
		t.Fatal(err)
	}
	if _, err := Nouveau(db.DB, Configuration{Autorisation: "Basic x", URL: serveur.URL}).
		Tour(context.Background()); err != nil {
		t.Fatal(err)
	}
	if appele {
		t.Error("l’adresse désabonnée a été transmise à Kundello")
	}
	var statut, erreur string
	if err := db.QueryRow(`SELECT status,last_error FROM review_invitations`).Scan(&statut, &erreur); err != nil {
		t.Fatal(err)
	}
	if statut != StatutAbandonne {
		t.Errorf("statut = %q, attendu %q", statut, StatutAbandonne)
	}
	if erreur == "" {
		t.Error("l’abandon ne dit pas pourquoi")
	}
}

// Un refus de Kundello est reporté, pas perdu, et son motif est conservé.
func TestUnRefusEstReporteAvecSonMotif(t *testing.T) {
	db := baseAvis(t)
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, "autorisation refusée")
	}))
	defer serveur.Close()

	if _, err := Enqueue(context.Background(), db, invitationType()); err != nil {
		t.Fatal(err)
	}
	transmises, err := Nouveau(db.DB, Configuration{Autorisation: "Basic x", URL: serveur.URL}).
		Tour(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if transmises != 0 {
		t.Errorf("%d transmise(s), attendu 0", transmises)
	}
	var statut, erreur string
	var tentatives int
	if err := db.QueryRow(`SELECT status,attempts,last_error FROM review_invitations`).
		Scan(&statut, &tentatives, &erreur); err != nil {
		t.Fatal(err)
	}
	if statut != StatutEnAttente {
		t.Errorf("statut = %q, attendu %q: un refus passager ne doit pas perdre la demande", statut, StatutEnAttente)
	}
	if tentatives != 1 {
		t.Errorf("tentatives = %d, attendu 1", tentatives)
	}
	if !strings.Contains(erreur, "401") || !strings.Contains(erreur, "autorisation refusée") {
		t.Errorf("motif conservé = %q, il doit porter le code et la réponse", erreur)
	}
}

// Sans identifiant, rien n'est appelé: une boutique qui n'a pas souscrit ne
// doit pas voir partir des requêtes vers un service tiers.
func TestSansIdentifiantRienNestAppele(t *testing.T) {
	db := baseAvis(t)
	appele := false
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appele = true
	}))
	defer serveur.Close()

	if _, err := Enqueue(context.Background(), db, invitationType()); err != nil {
		t.Fatal(err)
	}
	if _, err := Nouveau(db.DB, Configuration{URL: serveur.URL}).Tour(context.Background()); err != nil {
		t.Fatal(err)
	}
	if appele {
		t.Error("une requête est partie sans identifiant configuré")
	}
}

// Sans produit, `products` est absent du formulaire: un tableau vide laisserait
// le service décider de son sens.
func TestSansProduitLeChampProductsEstAbsent(t *testing.T) {
	db := baseAvis(t)
	var champs map[string][]string
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("corps illisible: %v", err)
		}
		champs = r.MultipartForm.Value
		w.WriteHeader(http.StatusOK)
	}))
	defer serveur.Close()

	invitation := invitationType()
	invitation.Produits = nil
	if _, err := Enqueue(context.Background(), db, invitation); err != nil {
		t.Fatal(err)
	}
	if _, err := Nouveau(db.DB, Configuration{Autorisation: "Basic x", URL: serveur.URL}).
		Tour(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, present := champs["products"]; present {
		t.Error("products a été envoyé alors qu’aucun produit n’est connu")
	}
	if champs["email"][0] != "awa@example.test" {
		t.Error("la demande d’avis sur la boutique doit tout de même partir")
	}
}
