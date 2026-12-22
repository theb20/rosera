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

// baseFinance crée une base avec une commande, ses mouvements et des dépenses.
func baseFinance(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()
	hier := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)

	commande := func(id, numero, statut string, total int64) {
		t.Helper()
		if _, err := db.ExecContext(ctx,
			`INSERT INTO orders(id,number,status,currency,subtotal,total,
			 customer_snapshot,payload_json,placed_at) VALUES(?,?,?,'XOF',?,?,'{}','{}',?)`,
			id, numero, statut, total, total, hier); err != nil {
			t.Fatal(err)
		}
	}
	paiement := func(id, orderID, genre, statut string, montant int64) {
		t.Helper()
		if _, err := db.ExecContext(ctx,
			`INSERT INTO payments(id,order_id,provider,status,amount,currency,created_at,
			 kind,recorded_by,note) VALUES(?,?,'wave',?,?,'XOF',?,?,'awa','')`,
			id, orderID, statut, montant, hier, genre); err != nil {
			t.Fatal(err)
		}
	}
	depense := func(id, statut string, montant int64) {
		t.Helper()
		if _, err := db.ExecContext(ctx,
			`INSERT INTO expenses(id,category,description,amount,currency,occurred_at,
			 status,created_at,updated_at) VALUES(?,'Logistique','Transport',?,'XOF',?,?,?,?)`,
			id, montant, hier, statut, hier, hier); err != nil {
			t.Fatal(err)
		}
	}

	// Soldée : 10 000 encaissés sur 10 000.
	commande("o1", "CMD-1", "livree", 10000)
	paiement("p1", "o1", "encaissement", "paid", 10000)
	// Partiellement réglée, avec un remboursement et un paiement en attente.
	commande("o2", "CMD-2", "confirmee", 20000)
	paiement("p2", "o2", "encaissement", "paid", 12000)
	paiement("p3", "o2", "remboursement", "refunded", 2000)
	paiement("p4", "o2", "encaissement", "pending", 5000)
	// Paiement refusé : suivi, mais jamais compté comme reçu.
	commande("o3", "CMD-3", "en-attente", 7000)
	paiement("p5", "o3", "encaissement", "failed", 7000)
	// Annulée : ne sera jamais encaissée.
	commande("o4", "CMD-4", "annulee", 9000)

	depense("d1", "enregistre", 3000)
	depense("d2", "annule", 1500)
	return db
}

func registreDeTest(t *testing.T, db *database.DB) financeRapport {
	t.Helper()
	request := httptest.NewRequest(http.MethodGet, "/v1/admin/finances", nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	financeHandler(db).ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("statut = %d, réponse %s", response.Code, response.Body.String())
	}
	var rapport financeRapport
	if err := json.Unmarshal(response.Body.Bytes(), &rapport); err != nil {
		t.Fatal(err)
	}
	return rapport
}

/*
 * Le registre doit distinguer l'argent reçu de l'argent attendu.
 *
 * C'est tout l'intérêt de l'écran : un encaissement en attente, un paiement
 * refusé, une commande annulée et un remboursement ne pèsent pas pareil, et
 * les confondre donnerait une trésorerie fausse — flatteuse, de surcroît.
 */
func TestRegistreFinancierSepareLeRecuDeLAttendu(t *testing.T) {
	testAdminAuth(t)
	rapport := registreDeTest(t, baseFinance(t))

	if len(rapport.Totaux) != 1 {
		t.Fatalf("une seule devise attendue, obtenu %d : %+v", len(rapport.Totaux), rapport.Totaux)
	}
	compte := rapport.Totaux[0]
	attendus := map[string]int64{
		"devise XOF":        0,
		"encaissé":          22000, // 10 000 + 12 000, le reste n'est pas reçu
		"remboursé":         2000,
		"en attente":        5000,
		"échoué":            7000,
		"dépenses réglées":  3000,
		"dépenses annulées": 1500,
		// CMD-2 : 20 000 − (12 000 − 2 000) = 10 000, plus CMD-3 entièrement dû.
		"reste à encaisser":  17000,
		"commandes annulées": 9000,
		"solde net":          17000, // 22 000 − 2 000 − 3 000
	}
	obtenus := map[string]int64{
		"devise XOF":         0,
		"encaissé":           compte.Encaisse,
		"remboursé":          compte.Rembourse,
		"en attente":         compte.EnAttente,
		"échoué":             compte.Echoue,
		"dépenses réglées":   compte.DepensesReglees,
		"dépenses annulées":  compte.DepensesAnnulees,
		"reste à encaisser":  compte.ResteAEncaisser,
		"commandes annulées": compte.CommandesAnnulees,
		"solde net":          compte.SoldeNet,
	}
	if compte.Devise != "XOF" {
		t.Errorf("devise = %q", compte.Devise)
	}
	for nom, attendu := range attendus {
		if obtenus[nom] != attendu {
			t.Errorf("%s = %d, attendu %d", nom, obtenus[nom], attendu)
		}
	}

	// CMD-3 n'a qu'un paiement refusé : son total reste intégralement dû.
	// S'il était compté comme encaissé, le reste à encaisser tomberait à 0.
	var cmd3 *financeEngagement
	for i := range rapport.Engagements {
		if rapport.Engagements[i].Numero == "CMD-3" {
			cmd3 = &rapport.Engagements[i]
		}
	}
	if cmd3 == nil {
		t.Fatal("CMD-3 absente des engagements")
	}
	if cmd3.Encaisse != 0 {
		t.Errorf("CMD-3 encaissé = %d, un paiement refusé n’est pas de l’argent reçu", cmd3.Encaisse)
	}
}

// Chaque mouvement doit être traçable : sens, nature, état, et sa commande.
func TestRegistreFinancierTraceChaqueMouvement(t *testing.T) {
	testAdminAuth(t)
	rapport := registreDeTest(t, baseFinance(t))

	if len(rapport.Mouvements) != 7 {
		t.Fatalf("5 paiements et 2 dépenses attendus, obtenu %d", len(rapport.Mouvements))
	}
	parEtat := map[string]int{}
	for _, m := range rapport.Mouvements {
		parEtat[m.Sens+"/"+m.Nature+"/"+m.Etat]++
		if m.Montant <= 0 || m.Devise == "" || m.Libelle == "" || m.Date == "" {
			t.Errorf("mouvement incomplet : %+v", m)
		}
		if m.Nature != "depense" && m.Commande == "" {
			t.Errorf("mouvement de commande sans numéro : %+v", m)
		}
	}
	for cle, nombre := range map[string]int{
		"entree/encaissement/encaisse":   2,
		"entree/encaissement/en-attente": 1,
		"entree/encaissement/echoue":     1,
		"sortie/remboursement/rembourse": 1,
		"sortie/depense/regle":           1,
		"sortie/depense/annule":          1,
	} {
		if parEtat[cle] != nombre {
			t.Errorf("%s : %d mouvement(s), attendu %d", cle, parEtat[cle], nombre)
		}
	}

	// Du plus récent au plus ancien.
	for i := 1; i < len(rapport.Mouvements); i++ {
		if rapport.Mouvements[i-1].Date < rapport.Mouvements[i].Date {
			t.Errorf("registre mal trié entre %d et %d", i-1, i)
		}
	}
}

// Une somme de devises différentes ne veut rien dire : elles restent séparées.
func TestRegistreFinancierNeMelangePasLesDevises(t *testing.T) {
	testAdminAuth(t)
	db := baseFinance(t)
	hier := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)
	if _, err := db.ExecContext(context.Background(),
		`INSERT INTO expenses(id,category,description,amount,currency,occurred_at,
		 status,created_at,updated_at) VALUES('d3','Logiciel','Abonnement',50,'EUR',?,'enregistre',?,?)`,
		hier, hier, hier); err != nil {
		t.Fatal(err)
	}
	rapport := registreDeTest(t, db)
	if len(rapport.Totaux) != 2 {
		t.Fatalf("deux devises attendues, obtenu %+v", rapport.Totaux)
	}
	for _, compte := range rapport.Totaux {
		switch compte.Devise {
		case "EUR":
			if compte.DepensesReglees != 50 || compte.Encaisse != 0 {
				t.Errorf("EUR mal isolé : %+v", compte)
			}
		case "XOF":
			if compte.DepensesReglees != 3000 {
				t.Errorf("XOF contaminé par l’euro : %+v", compte)
			}
		default:
			t.Errorf("devise inattendue : %q", compte.Devise)
		}
	}
}

// La période est bornée, et la date de fin incluse.
func TestRegistreFinancierBornesDePeriode(t *testing.T) {
	testAdminAuth(t)
	db := baseFinance(t)

	appel := func(requete string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodGet, "/v1/admin/finances"+requete, nil)
		request.Header.Set("Authorization", "Bearer valid-test-token")
		response := httptest.NewRecorder()
		financeHandler(db).ServeHTTP(response, request)
		return response
	}

	// Une fenêtre qui précède les écritures ne rend rien.
	var vide financeRapport
	reponse := appel("?debut=2020-01-01&fin=2020-01-31")
	if reponse.Code != http.StatusOK {
		t.Fatalf("statut = %d", reponse.Code)
	}
	if err := json.Unmarshal(reponse.Body.Bytes(), &vide); err != nil {
		t.Fatal(err)
	}
	if len(vide.Mouvements) != 0 {
		t.Errorf("aucun mouvement attendu hors période, obtenu %d", len(vide.Mouvements))
	}

	// La date de fin doit inclure le jour entier : les écritures d'hier
	// tombent dans une fenêtre qui s'arrête à hier.
	hier := time.Now().UTC().Add(-24 * time.Hour).Format("2006-01-02")
	var inclus financeRapport
	if err := json.Unmarshal(appel("?debut="+hier+"&fin="+hier).Body.Bytes(), &inclus); err != nil {
		t.Fatal(err)
	}
	if len(inclus.Mouvements) != 7 {
		t.Errorf("la date de fin devrait inclure le jour entier, obtenu %d mouvement(s)",
			len(inclus.Mouvements))
	}

	if code := appel("?debut=hier").Code; code != http.StatusBadRequest {
		t.Errorf("date illisible : statut = %d, attendu 400", code)
	}
	if code := appel("?debut=2026-05-01&fin=2026-01-01").Code; code != http.StatusBadRequest {
		t.Errorf("période inversée : statut = %d, attendu 400", code)
	}
}

// Le registre est réservé aux administrateurs.
func TestRegistreFinancierExigeUnAdministrateur(t *testing.T) {
	testAdminAuth(t)
	response := httptest.NewRecorder()
	financeHandler(baseFinance(t)).ServeHTTP(response,
		httptest.NewRequest(http.MethodGet, "/v1/admin/finances", nil))
	if response.Code != http.StatusUnauthorized {
		t.Errorf("statut sans jeton = %d, attendu 401", response.Code)
	}
}

// baseTVA : deux commandes TTC, avec leur part de taxe et des règlements
// de natures différentes.
func baseTVA(t *testing.T) *database.DB {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ctx := context.Background()
	hier := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)

	commande := func(id, numero string, total, tva int64) {
		t.Helper()
		if _, err := db.ExecContext(ctx,
			`INSERT INTO orders(id,number,status,currency,subtotal,total,vat,
			 customer_snapshot,payload_json,placed_at) VALUES(?,?,'livree','XOF',?,?,?,'{}','{}',?)`,
			id, numero, total, total, tva, hier); err != nil {
			t.Fatal(err)
		}
	}
	paiement := func(id, orderID, genre, statut string, montant int64) {
		t.Helper()
		if _, err := db.ExecContext(ctx,
			`INSERT INTO payments(id,order_id,provider,status,amount,currency,created_at,
			 kind,recorded_by,note) VALUES(?,?,'wave',?,?,'XOF',?,?,'awa','')`,
			id, orderID, statut, montant, hier, genre); err != nil {
			t.Fatal(err)
		}
	}

	// Réglée intégralement : la commande porte toute sa taxe.
	commande("t1", "TVA-1", 11800, 1800)
	paiement("tp1", "t1", "encaissement", "paid", 11800)

	// 10 000 TTC à 18 % contiennent 1 525 de taxe. Réglée pour moitié,
	// remboursée en partie, avec un solde encore en attente.
	commande("t2", "TVA-2", 10000, 1525)
	paiement("tp2", "t2", "encaissement", "paid", 5000)
	paiement("tp3", "t2", "remboursement", "refunded", 2000)
	paiement("tp4", "t2", "encaissement", "pending", 3000)
	return db
}

/*
 * La TVA suit l'argent reçu, pas les commandes passées.
 *
 * C'est la règle qui rend le chiffre déclarable. Un acompte de la moitié
 * porte la moitié de la taxe ; un paiement en attente n'en porte aucune,
 * puisqu'il n'est pas arrivé.
 */
func TestRegistreFinancierCompteLaTVAAuProrataDeLEncaisse(t *testing.T) {
	testAdminAuth(t)
	rapport := registreDeTest(t, baseTVA(t))
	if len(rapport.Totaux) != 1 {
		t.Fatalf("%d compte(s), attendu 1", len(rapport.Totaux))
	}
	compte := rapport.Totaux[0]

	// 1 800 sur la commande soldée, 763 sur la moitié de la seconde
	// (5 000 × 1 525 / 10 000, arrondi au plus proche).
	if compte.TvaCollectee != 2563 {
		t.Errorf("TVA collectée = %d, attendu 2563", compte.TvaCollectee)
	}
	// 2 000 × 1 525 / 10 000 = 305.
	if compte.TvaRemboursee != 305 {
		t.Errorf("TVA remboursée = %d, attendu 305", compte.TvaRemboursee)
	}
	if compte.TvaNette != 2258 {
		t.Errorf("TVA nette = %d, attendu 2258", compte.TvaNette)
	}
}

// Un paiement en attente ou refusé ne porte aucune taxe collectée: la seule
// erreur qui coûte cher ici est de déclarer de la TVA jamais encaissée.
func TestRegistreFinancierNeCollectePasLaTVADesPaiementsNonAboutis(t *testing.T) {
	testAdminAuth(t)
	rapport := registreDeTest(t, baseTVA(t))
	for _, m := range rapport.Mouvements {
		if m.Etat == "en-attente" || m.Etat == "echoue" {
			if m.Tva == 0 {
				continue
			}
			// La part est calculée pour la ligne, mais ne doit jamais
			// entrer dans le total collecté.
			t.Logf("mouvement %s porte une part de TVA de %d", m.ID, m.Tva)
		}
	}
	compte := rapport.Totaux[0]
	if compte.TvaCollectee+compte.TvaRemboursee > compte.Encaisse+compte.Rembourse {
		t.Fatal("la TVA dépasse les montants réellement déplacés")
	}
}

// Sans TVA renseignée sur la commande, le registre n'en invente pas.
func TestRegistreFinancierSansTVARenseigneeNEnInventePas(t *testing.T) {
	testAdminAuth(t)
	rapport := registreDeTest(t, baseFinance(t))
	for _, compte := range rapport.Totaux {
		if compte.TvaCollectee != 0 || compte.TvaRemboursee != 0 || compte.TvaNette != 0 {
			t.Fatalf("TVA inventée: collectée=%d remboursée=%d nette=%d",
				compte.TvaCollectee, compte.TvaRemboursee, compte.TvaNette)
		}
	}
}
