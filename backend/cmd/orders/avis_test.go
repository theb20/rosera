package main

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/kundello"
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

// La demande d'avis part à la livraison, et seulement là: avant, la cliente
// n'a rien reçu dont elle puisse parler.
func TestLaDemandeDAvisNePartQuALaLivraison(t *testing.T) {
	db := baseAvis(t)
	catalogueEtCommande(t, db)
	configurationAvis = kundello.Configuration{Autorisation: "Basic x", URL: "https://exemple.invalide"}
	t.Cleanup(func() { configurationAvis = kundello.ConfigurationDepuisEnv() })

	for _, statut := range []string{"en-attente", "confirmee", "expediee", "annulee"} {
		tx, err := db.BeginTx(context.Background(), nil)
		if err != nil {
			t.Fatal(err)
		}
		mettreEnFileDemandeAvis(context.Background(), tx, commandeDessai(), statut)
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		var nombre int
		if err := db.QueryRow(`SELECT count(*) FROM review_invitations`).Scan(&nombre); err != nil {
			t.Fatal(err)
		}
		if nombre != 0 {
			t.Fatalf("statut %q a produit %d demande(s) d’avis", statut, nombre)
		}
	}

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	mettreEnFileDemandeAvis(context.Background(), tx, commandeDessai(), "livree")
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var commande, produitsJSON string
	if err := db.QueryRow(`SELECT order_number,products_json FROM review_invitations`).
		Scan(&commande, &produitsJSON); err != nil {
		t.Fatalf("aucune demande d’avis à la livraison: %v", err)
	}
	if commande != "ROS-1042" {
		t.Errorf("commande = %q, attendu ROS-1042", commande)
	}
	var produits []kundello.Produit
	if err := json.Unmarshal([]byte(produitsJSON), &produits); err != nil {
		t.Fatal(err)
	}
	if len(produits) != 2 {
		t.Fatalf("%d produit(s) transmis, attendu 2", len(produits))
	}
	if produits[0].SKU != "p1" || produits[0].Nom != "Eau de parfum Oud" {
		t.Errorf("premier produit = %+v", produits[0])
	}
}

// Une transaction annulée ne doit laisser aucune demande: sinon la boutique
// demanderait un avis sur une livraison qui n'a pas eu lieu.
func TestUneTransitionAnnuleeNeLaissePasDeDemande(t *testing.T) {
	db := baseAvis(t)
	configurationAvis = kundello.Configuration{Autorisation: "Basic x", URL: "https://exemple.invalide"}
	t.Cleanup(func() { configurationAvis = kundello.ConfigurationDepuisEnv() })

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	mettreEnFileDemandeAvis(context.Background(), tx, commandeDessai(), "livree")
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	var nombre int
	if err := db.QueryRow(`SELECT count(*) FROM review_invitations`).Scan(&nombre); err != nil {
		t.Fatal(err)
	}
	if nombre != 0 {
		t.Errorf("%d demande(s) survivent à une transition annulée", nombre)
	}
}

// Sans identifiant Kundello, rien n'est mis en file: une boutique qui n'a pas
// souscrit ne doit pas accumuler des demandes qui ne partiront jamais.
func TestSansConfigurationRienNestMisEnFile(t *testing.T) {
	db := baseAvis(t)
	configurationAvis = kundello.Configuration{}
	t.Cleanup(func() { configurationAvis = kundello.ConfigurationDepuisEnv() })

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	mettreEnFileDemandeAvis(context.Background(), tx, commandeDessai(), "livree")
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var nombre int
	if err := db.QueryRow(`SELECT count(*) FROM review_invitations`).Scan(&nombre); err != nil {
		t.Fatal(err)
	}
	if nombre != 0 {
		t.Errorf("%d demande(s) en file sans configuration", nombre)
	}
}

/*
 * catalogueEtCommande pose ce que la demande d'avis relit en base.
 *
 * Les produits ne viennent plus de la structure en mémoire mais de la
 * commande enregistrée et des fiches : sans ces lignes, la demande partirait
 * sans aucun produit, et le test ne vérifierait rien.
 */
func catalogueEtCommande(t *testing.T, db *database.DB) {
	t.Helper()
	for _, fiche := range []struct{ id, payload string }{
		{"p1", `{"images":["https://exemple.test/oud.jpg"]}`},
		{"p2", `{"images":["https://exemple.test/creme.jpg"]}`},
	} {
		if _, err := db.ExecContext(context.Background(),
			`INSERT INTO products(id,name,price,payload_json) VALUES(?,?,1000,?)`,
			fiche.id, "Produit "+fiche.id, fiche.payload); err != nil {
			t.Fatal(err)
		}
	}
	charge := `{"items":[{"productId":"p1","name":"Eau de parfum Oud","qty":2},
		{"productId":"p2","name":"Crème de jour","qty":1}]}`
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO orders(id,number,status,currency,subtotal,total,
		 customer_snapshot,payload_json,placed_at)
		 VALUES('o1','ROS-1042','livree','XOF',102000,104000,'{}',?,'2026-12-20T10:00:00Z')`,
		charge); err != nil {
		t.Fatal(err)
	}
}

// Une commande sans adresse e-mail ne produit rien, et surtout pas une erreur.
func TestUneCommandeSansAdresseNeDemandeRien(t *testing.T) {
	configurationAvis = kundello.Configuration{Autorisation: "Basic x"}
	t.Cleanup(func() { configurationAvis = kundello.ConfigurationDepuisEnv() })
	order := commandeDessai()
	order.Contact.Email = "  "
	// Sans transaction: si la fonction tentait d'écrire, elle paniquerait.
	mettreEnFileDemandeAvis(context.Background(), nil, order, "livree")
}
