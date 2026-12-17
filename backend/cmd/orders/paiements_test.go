package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// commandeTarifee passe une commande et en arrête le prix.
func commandeTarifee(t *testing.T, mux http.Handler) (string, int64) {
	t.Helper()
	numero := commandeEnAttente(t, mux)
	reponse := tarifer(t, mux, numero, `{"shipping":2000}`, true)
	if reponse.Code != http.StatusOK {
		t.Fatalf("tarification: %d %s", reponse.Code, reponse.Body.String())
	}
	var order Order
	if err := json.Unmarshal(reponse.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	return numero, order.Totals.Total
}

func mouvement(t *testing.T, mux http.Handler, numero, route, corps string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/"+numero+"/"+route, strings.NewReader(corps))
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

func lireRegistre(t *testing.T, mux http.Handler, numero string) SoldeCommande {
	t.Helper()
	requete := httptest.NewRequest(http.MethodGet, "/v1/orders/"+numero+"/paiements", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("lecture du registre: %d %s", reponse.Code, reponse.Body.String())
	}
	var s SoldeCommande
	if err := json.Unmarshal(reponse.Body.Bytes(), &s); err != nil {
		t.Fatal(err)
	}
	return s
}

// Le registre est ce qui fera foi en comptabilité: personne d'autre que la
// boutique ne doit pouvoir y écrire, ni même le lire.
func TestThePaymentLedgerIsAdminOnly(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero, _ := commandeTarifee(t, mux)
	for _, essai := range []struct{ methode, chemin string }{
		{http.MethodGet, "/v1/orders/" + numero + "/paiements"},
		{http.MethodPost, "/v1/orders/" + numero + "/paiements"},
		{http.MethodPost, "/v1/orders/" + numero + "/remboursements"},
	} {
		requete := httptest.NewRequest(essai.methode, essai.chemin, strings.NewReader(`{"provider":"wave","amount":100}`))
		reponse := httptest.NewRecorder()
		mux.ServeHTTP(reponse, requete)
		if reponse.Code != http.StatusUnauthorized {
			t.Errorf("%s %s = %d, attendu 401", essai.methode, essai.chemin, reponse.Code)
		}
	}
}

// Un encaissement complet solde la commande, reçoit un numéro de reçu et
// déclenche le message qui vaut reçu.
func TestAFullPaymentSettlesTheOrderAndIssuesAReceipt(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)

	reponse := mouvement(t, mux, numero, "paiements",
		`{"provider":"wave","reference":"TX-99","amount":`+itoa(total)+`,"status":"paid"}`)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("encaissement: %d %s", reponse.Code, reponse.Body.String())
	}

	registre := lireRegistre(t, mux, numero)
	if registre.Etat != "paid" || registre.Encaisse != total || registre.Reste != 0 {
		t.Fatalf("registre: état=%s encaissé=%d reste=%d", registre.Etat, registre.Encaisse, registre.Reste)
	}
	if len(registre.Mouvements) != 1 || registre.Mouvements[0].Receipt == "" {
		t.Fatalf("aucun numéro de reçu attribué: %+v", registre.Mouvements)
	}
	// Le reçu est numéroté dans l'ordre, sans trou.
	if registre.Mouvements[0].Receipt != "RECU-000001" {
		t.Errorf("premier reçu = %q, attendu RECU-000001", registre.Mouvements[0].Receipt)
	}

	var corps string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE template='paiement-confirme'`).Scan(&corps); err != nil {
		t.Fatalf("aucun reçu en file: %v", err)
	}
	if !strings.Contains(corps, "RECU-000001") {
		t.Error("le message ne porte pas le numéro de reçu")
	}
}

// Un acompte laisse un solde, et le message doit le dire: sans cela la
// cliente croit avoir soldé sa commande.
func TestAPartialPaymentSaysWhatIsStillDue(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)
	acompte := total / 2

	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"especes","amount":`+itoa(acompte)+`,"status":"paid"}`); r.Code != http.StatusCreated {
		t.Fatalf("acompte: %d %s", r.Code, r.Body.String())
	}
	registre := lireRegistre(t, mux, numero)
	if registre.Etat != "partial" || registre.Reste != total-acompte {
		t.Fatalf("registre: état=%s reste=%d, attendu partial et %d", registre.Etat, registre.Reste, total-acompte)
	}

	var corps string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE template='paiement-confirme'`).Scan(&corps); err != nil {
		t.Fatalf("aucun message en file: %v", err)
	}
	if !strings.Contains(corps, "Reste à régler") {
		t.Error("le message d'acompte n'annonce pas le solde restant")
	}
}

// Un encaissement en attente n'est pas de l'argent reçu: il ne solde rien,
// ne consomme pas de numéro de reçu et ne fait partir aucun message.
func TestAPendingPaymentCollectsNothingAndAnnouncesNothing(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)

	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"orange-money","amount":`+itoa(total)+`,"status":"pending"}`); r.Code != http.StatusCreated {
		t.Fatalf("paiement en attente: %d %s", r.Code, r.Body.String())
	}
	registre := lireRegistre(t, mux, numero)
	if registre.Etat != "unpaid" || registre.Encaisse != 0 {
		t.Fatalf("un paiement en attente a été compté: état=%s encaissé=%d", registre.Etat, registre.Encaisse)
	}
	if registre.Mouvements[0].Receipt != "" {
		t.Error("un paiement en attente a consommé un numéro de reçu")
	}
	var compte int
	if err := db.QueryRow(`SELECT count(*) FROM email_outbox WHERE template LIKE 'paiement-%'`).Scan(&compte); err != nil {
		t.Fatal(err)
	}
	if compte != 0 {
		t.Errorf("%d message(s) partis pour un paiement en attente", compte)
	}
}

// Un paiement refusé prévient la cliente sans rien encaisser.
func TestAFailedPaymentWarnsTheCustomer(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)

	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"carte","amount":`+itoa(total)+`,"status":"failed"}`); r.Code != http.StatusCreated {
		t.Fatalf("paiement refusé: %d %s", r.Code, r.Body.String())
	}
	if registre := lireRegistre(t, mux, numero); registre.Encaisse != 0 {
		t.Fatalf("un paiement refusé a été encaissé: %d", registre.Encaisse)
	}
	var corps string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE template='paiement-echoue'`).Scan(&corps); err != nil {
		t.Fatalf("aucun avis d'échec en file: %v", err)
	}
	if !strings.Contains(corps, "rien ne vous a été débité") && !strings.Contains(corps, "Paiement refusé") {
		t.Error("l'avis d'échec ne rassure pas sur le débit")
	}
}

// On n'encaisse jamais plus que le total, et on ne rembourse jamais plus
// que ce qu'on a encaissé.
func TestTheLedgerRefusesImpossibleAmounts(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)

	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"wave","amount":`+itoa(total+1)+`,"status":"paid"}`); r.Code != http.StatusConflict {
		t.Errorf("trop-perçu = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
	if r := mouvement(t, mux, numero, "remboursements", `{"provider":"wave","amount":1}`); r.Code != http.StatusConflict {
		t.Errorf("rembourser sans encaissement = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
	for _, corps := range []string{`{"provider":"","amount":100}`, `{"provider":"wave","amount":0}`,
		`{"provider":"wave","amount":-5}`, `{"provider":"wave","amount":100,"status":"inconnu"}`} {
		if r := mouvement(t, mux, numero, "paiements", corps); r.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, attendu 400 (%s)", corps, r.Code, r.Body.String())
		}
	}
}

// Rembourser la totalité émet l'avis de remboursement; une part seulement
// émet l'avis partiel, qui doit dire ce qui est rendu.
func TestRefundsAnnounceWhatIsGivenBack(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero, total := commandeTarifee(t, mux)
	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"wave","amount":`+itoa(total)+`,"status":"paid"}`); r.Code != http.StatusCreated {
		t.Fatalf("encaissement: %d %s", r.Code, r.Body.String())
	}

	if r := mouvement(t, mux, numero, "remboursements",
		`{"provider":"wave","amount":`+itoa(total/4)+`}`); r.Code != http.StatusCreated {
		t.Fatalf("remboursement partiel: %d %s", r.Code, r.Body.String())
	}
	if registre := lireRegistre(t, mux, numero); registre.Etat != "partial" {
		t.Errorf("après remboursement partiel, état=%s", registre.Etat)
	}
	var partiel string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE template='remboursement-partiel'`).Scan(&partiel); err != nil {
		t.Fatalf("aucun avis de remboursement partiel: %v", err)
	}

	// Le reste: la commande devient entièrement remboursée.
	if r := mouvement(t, mux, numero, "remboursements",
		`{"provider":"wave","amount":`+itoa(total-total/4)+`}`); r.Code != http.StatusCreated {
		t.Fatalf("remboursement du reste: %d %s", r.Code, r.Body.String())
	}
	registre := lireRegistre(t, mux, numero)
	if registre.Etat != "refunded" || registre.Rembourse != total {
		t.Fatalf("registre: état=%s remboursé=%d, attendu refunded et %d", registre.Etat, registre.Rembourse, total)
	}
	var total2 string
	if err := db.QueryRow(`SELECT html FROM email_outbox WHERE template='remboursement-emis'`).Scan(&total2); err != nil {
		t.Fatalf("aucun avis de remboursement total: %v", err)
	}
}

// Encaisser une commande dont le prix n'est pas arrêté, c'est encaisser un
// montant que personne n'a confirmé.
func TestNoPaymentBeforeThePriceIsSettled(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero := commandeEnAttente(t, mux)
	if r := mouvement(t, mux, numero, "paiements",
		`{"provider":"wave","amount":1000,"status":"paid"}`); r.Code != http.StatusConflict {
		t.Fatalf("encaissement sans prix = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
}

// Les numéros de reçu se suivent sans trou, et aucun n'est réattribué.
func TestReceiptNumbersRunInOrderWithoutGaps(t *testing.T) {
	_, mux := setupOrderAPI(t)
	vus := map[string]bool{}
	for i := 0; i < 2; i++ {
		numero, total := commandeTarifee(t, mux)
		if r := mouvement(t, mux, numero, "paiements",
			`{"provider":"especes","amount":`+itoa(total)+`,"status":"paid"}`); r.Code != http.StatusCreated {
			t.Fatalf("encaissement %d: %d %s", i, r.Code, r.Body.String())
		}
		recu := lireRegistre(t, mux, numero).Mouvements[0].Receipt
		if recu == "" || vus[recu] {
			t.Fatalf("numéro de reçu absent ou répété: %q", recu)
		}
		vus[recu] = true
	}
	for _, attendu := range []string{"RECU-000001", "RECU-000002"} {
		if !vus[attendu] {
			t.Errorf("le reçu %s manque à la suite", attendu)
		}
	}
}

func itoa(v int64) string { return strconv.FormatInt(v, 10) }
