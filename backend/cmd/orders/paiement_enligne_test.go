package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/geniuspay"
)

// Tests du paiement en ligne.
//
// Ils ne vérifient pas que « ça marche »: ils vérifient qu'aux trois
// endroits où de l'argent peut se perdre ou se dédoubler, il ne se passe
// rien. Ces trois endroits sont la création sans réponse, le rappel rejoué,
// et le rappel qui ment.

const secretRappelEssai = "whsec_essai_orders"

// faussePasserelle répond à la place de GeniusPay, et compte ses appels:
// « combien de fois a-t-on appelé Creer » est l'assertion centrale de
// plusieurs tests, puisque rejouer une création est l'accident à empêcher.
type faussePasserelle struct {
	creations  int
	lectures   int
	recherches int

	creer     func(geniuspay.Demande) (geniuspay.Paiement, error)
	lire      func(string) (geniuspay.Paiement, error)
	retrouver func(string) (geniuspay.Paiement, bool, error)
}

func (f *faussePasserelle) Creer(_ context.Context, demande geniuspay.Demande) (geniuspay.Paiement, error) {
	f.creations++
	if f.creer == nil {
		return geniuspay.Paiement{
			Reference: "MTX-ESSAI", Statut: geniuspay.StatutEnAttente,
			Montant: float64(demande.Montant), Devise: demande.Devise,
			URLCheckout: "https://geniuspay.ci/pay/MTX-ESSAI",
			Metadonnees: map[string]any{"intent_id": demande.Reference},
		}, nil
	}
	return f.creer(demande)
}

func (f *faussePasserelle) Lire(_ context.Context, reference string) (geniuspay.Paiement, error) {
	f.lectures++
	if f.lire == nil {
		return geniuspay.Paiement{Reference: reference, Statut: geniuspay.StatutEnAttente}, nil
	}
	return f.lire(reference)
}

func (f *faussePasserelle) Retrouver(_ context.Context, intentID string) (geniuspay.Paiement, bool, error) {
	f.recherches++
	if f.retrouver == nil {
		return geniuspay.Paiement{}, false, nil
	}
	return f.retrouver(intentID)
}

func (f *faussePasserelle) Verifier(corps []byte, signature, horodatage string, maintenant time.Time) error {
	return geniuspay.Verifier(secretRappelEssai, corps, signature, horodatage, maintenant)
}

func (f *faussePasserelle) Configuration() geniuspay.Configuration {
	return geniuspay.Configuration{
		URL:           geniuspay.URLParDefaut,
		ClePublique:   "pk_sandbox_essai",
		CleSecrete:    "sk_sandbox_essai",
		SecretWebhook: secretRappelEssai,
		Devise:        "XOF",
	}
}

// commandeAPayer passe une commande, en arrête le prix, et rend de quoi la
// payer: son numéro, son jeton d'accès et son total.
func commandeAPayer(t *testing.T, mux http.Handler) (numero, jeton string, total int64) {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(validOrderRequest()))
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("création de commande: %d %s", reponse.Code, reponse.Body.String())
	}
	var charge OrderResponse
	if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
		t.Fatal(err)
	}
	tarif := tarifer(t, mux, charge.Order.Number, `{"shipping":2000}`, true)
	if tarif.Code != http.StatusOK {
		t.Fatalf("tarification: %d %s", tarif.Code, tarif.Body.String())
	}
	var order Order
	if err := json.Unmarshal(tarif.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	return charge.Order.Number, charge.AccessToken, order.Totals.Total
}

func demanderPaiement(t *testing.T, mux http.Handler, numero, jeton, cle string) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost,
		"/v1/orders/"+numero+"/paiement-en-ligne", strings.NewReader(`{}`))
	if jeton != "" {
		requete.Header.Set("X-Order-Access-Token", jeton)
	}
	if cle != "" {
		requete.Header.Set("Idempotency-Key", cle)
	}
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// envoyerRappel signe un corps comme le ferait GeniusPay et le poste.
func envoyerRappel(t *testing.T, mux http.Handler, corps string) *httptest.ResponseRecorder {
	t.Helper()
	maintenant := time.Now()
	horodatage := strconv.FormatInt(maintenant.Unix(), 10)
	requete := httptest.NewRequest(http.MethodPost,
		"/v1/orders/paiements/geniuspay", strings.NewReader(corps))
	requete.Header.Set(geniuspay.EnteteSignature,
		geniuspay.Signer(secretRappelEssai, maintenant.Unix(), []byte(corps)))
	requete.Header.Set(geniuspay.EnteteHorodatage, horodatage)
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

func rappelSucces(reference, intentID string, montant int64) string {
	return `{"id":"evt-` + reference + `","event":"payment.success","data":{"object":"payment",
		"reference":"` + reference + `","amount":` + strconv.FormatInt(montant, 10) + `,
		"status":"completed","metadata":{"intent_id":"` + intentID + `"}}}`
}

func compterMouvements(t *testing.T, db *database.DB, numero string) (nombre int, somme int64) {
	t.Helper()
	err := db.QueryRow(`SELECT count(*),COALESCE(sum(amount),0) FROM payments
		WHERE order_id=(SELECT id FROM orders WHERE number=?) AND kind=? AND status='paid'`,
		numero, mouvementEncaissement).Scan(&nombre, &somme)
	if err != nil {
		t.Fatal(err)
	}
	return nombre, somme
}

func statutIntentionEnBase(t *testing.T, db *database.DB, id string) string {
	t.Helper()
	var statut string
	if err := db.QueryRow(`SELECT status FROM payment_intents WHERE id=?`, id).Scan(&statut); err != nil {
		t.Fatal(err)
	}
	return statut
}

func lireDemarrage(t *testing.T, reponse *httptest.ResponseRecorder) demarrageResponse {
	t.Helper()
	var charge demarrageResponse
	if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
		t.Fatalf("réponse illisible: %v (%s)", err, reponse.Body.String())
	}
	return charge
}

func TestLePaiementEnLigneExigeLeJetonDeLaCommande(t *testing.T) {
	_, mux := setupOrderAPI(t, &faussePasserelle{})
	numero, _, _ := commandeAPayer(t, mux)

	if reponse := demanderPaiement(t, mux, numero, "", ""); reponse.Code != http.StatusUnauthorized {
		t.Fatalf("sans jeton: %d %s", reponse.Code, reponse.Body.String())
	}
	if reponse := demanderPaiement(t, mux, numero, "jeton-invente", ""); reponse.Code != http.StatusUnauthorized {
		t.Fatalf("jeton inventé: %d %s", reponse.Code, reponse.Body.String())
	}
}

func TestUnDoubleClicNOuvreQuUnSeulPaiement(t *testing.T) {
	// Sans clé fournie, la clé dérivée de la commande et du montant doit
	// faire retomber la seconde demande sur la première intention. Deux
	// créations, ce serait deux liens de paiement pour une seule dette.
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, _ := commandeAPayer(t, mux)

	premiere := demanderPaiement(t, mux, numero, jeton, "")
	if premiere.Code != http.StatusCreated {
		t.Fatalf("première demande: %d %s", premiere.Code, premiere.Body.String())
	}
	seconde := demanderPaiement(t, mux, numero, jeton, "")
	if seconde.Code != http.StatusOK {
		t.Fatalf("seconde demande: %d %s", seconde.Code, seconde.Body.String())
	}

	if passerelle.creations != 1 {
		t.Errorf("créations = %d, attendu 1: un double clic a ouvert deux paiements",
			passerelle.creations)
	}
	avant, apres := lireDemarrage(t, premiere), lireDemarrage(t, seconde)
	if avant.CheckoutURL != apres.CheckoutURL || avant.IntentID != apres.IntentID {
		t.Errorf("le rejeu rend un autre paiement: %+v puis %+v", avant, apres)
	}
	if !apres.Rejoue {
		t.Error("la seconde réponse devrait se dire rejeu")
	}

	var intentions int
	if err := db.QueryRow(`SELECT count(*) FROM payment_intents`).Scan(&intentions); err != nil {
		t.Fatal(err)
	}
	if intentions != 1 {
		t.Errorf("intentions en base = %d, attendu 1", intentions)
	}
}

func TestUneCreationSansReponseNEstJamaisRejouee(t *testing.T) {
	// Le cas qui justifie toute l'architecture: GeniusPay n'a aucune
	// idempotence, donc un POST dont la réponse s'est perdue ne doit pas
	// être réémis. On doit aller voir, pas réessayer.
	passerelle := &faussePasserelle{
		creer: func(geniuspay.Demande) (geniuspay.Paiement, error) {
			return geniuspay.Paiement{}, geniuspay.Erreur{
				CodeErreur: geniuspay.CodeDelai,
				Lisible:    "trop long",
				Technique:  "délai dépassé",
			}
		},
	}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, _ := commandeAPayer(t, mux)

	reponse := demanderPaiement(t, mux, numero, jeton, "cle-fixe")
	if reponse.Code != http.StatusBadGateway {
		t.Fatalf("code = %d, attendu 502 %s", reponse.Code, reponse.Body.String())
	}

	var id, statut string
	if err := db.QueryRow(`SELECT id,status FROM payment_intents WHERE idempotency_key='cle-fixe'`).
		Scan(&id, &statut); err != nil {
		t.Fatalf("l'intention n'a pas été inscrite avant l'appel: %v", err)
	}
	if statut != intentionIncertain {
		t.Fatalf("statut = %q, attendu %q", statut, intentionIncertain)
	}

	// Seconde tentative avec la même clé: on doit consulter le prestataire
	// avant toute chose, et ne surtout pas recréer.
	passerelle.retrouver = func(intentID string) (geniuspay.Paiement, bool, error) {
		return geniuspay.Paiement{
			Reference: "MTX-RETROUVE", Statut: geniuspay.StatutEnAttente,
			URLCheckout: "https://geniuspay.ci/pay/MTX-RETROUVE",
			Metadonnees: map[string]any{"intent_id": intentID},
		}, true, nil
	}
	creationsAvant := passerelle.creations
	seconde := demanderPaiement(t, mux, numero, jeton, "cle-fixe")
	if seconde.Code != http.StatusOK {
		t.Fatalf("reprise: %d %s", seconde.Code, seconde.Body.String())
	}
	if passerelle.creations != creationsAvant {
		t.Errorf("créations = %d, attendu %d: une création a été rejouée",
			passerelle.creations, creationsAvant)
	}
	if passerelle.recherches == 0 {
		t.Error("le prestataire n'a pas été consulté avant de conclure")
	}
	if charge := lireDemarrage(t, seconde); charge.Reference != "MTX-RETROUVE" {
		t.Errorf("référence = %q, attendu celle retrouvée", charge.Reference)
	}
}

func TestOnNeRouvrePasUneCommandeDejaReglee(t *testing.T) {
	passerelle := &faussePasserelle{}
	_, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)

	regle := mouvement(t, mux, numero, "paiements",
		`{"provider":"especes","amount":`+itoa(total)+`,"status":"paid"}`)
	if regle.Code != http.StatusCreated {
		t.Fatalf("encaissement: %d %s", regle.Code, regle.Body.String())
	}

	reponse := demanderPaiement(t, mux, numero, jeton, "")
	if reponse.Code != http.StatusConflict {
		t.Fatalf("code = %d, attendu 409 %s", reponse.Code, reponse.Body.String())
	}
	if passerelle.creations != 0 {
		t.Error("un paiement a été ouvert sur une commande déjà réglée")
	}
}

func TestUnRappelMalSigneNeTouchePasAuRegistre(t *testing.T) {
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, _ := commandeAPayer(t, mux)
	demanderPaiement(t, mux, numero, jeton, "")

	corps := rappelSucces("MTX-ESSAI", "peu-importe", 12000)
	requete := httptest.NewRequest(http.MethodPost,
		"/v1/orders/paiements/geniuspay", strings.NewReader(corps))
	requete.Header.Set(geniuspay.EnteteSignature, "deadbeef")
	requete.Header.Set(geniuspay.EnteteHorodatage, strconv.FormatInt(time.Now().Unix(), 10))
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)

	if reponse.Code != http.StatusUnauthorized {
		t.Fatalf("code = %d, attendu 401 %s", reponse.Code, reponse.Body.String())
	}
	if nombre, _ := compterMouvements(t, db, numero); nombre != 0 {
		t.Errorf("mouvements = %d: un rappel non signé a encaissé", nombre)
	}
	if passerelle.lectures != 0 {
		t.Error("un rappel non signé a provoqué un appel au prestataire")
	}
}

func TestUnRappelNEstPasUnePreuveDePaiement(t *testing.T) {
	// Le test le plus important du fichier. Le rappel annonce un succès,
	// signé correctement; la relecture par l'API dit que le paiement a
	// échoué. C'est l'API qui décide, et rien ne doit entrer au registre.
	passerelle := &faussePasserelle{
		lire: func(reference string) (geniuspay.Paiement, error) {
			return geniuspay.Paiement{
				Reference: reference, Statut: geniuspay.StatutEchoue, Montant: 12000,
			}, nil
		},
	}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))

	reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total))
	if reponse.Code != http.StatusOK {
		t.Fatalf("code = %d %s", reponse.Code, reponse.Body.String())
	}
	if passerelle.lectures == 0 {
		t.Fatal("le rappel a été cru sans relecture")
	}
	if nombre, _ := compterMouvements(t, db, numero); nombre != 0 {
		t.Errorf("mouvements = %d: un paiement échoué a été encaissé", nombre)
	}
	if statut := statutIntentionEnBase(t, db, demande.IntentID); statut != intentionEchoue {
		t.Errorf("intention = %q, attendu %q", statut, intentionEchoue)
	}
	if registre := lireRegistre(t, mux, numero); registre.Etat != "unpaid" {
		t.Errorf("état = %q, attendu unpaid", registre.Etat)
	}
}

func TestUnPaiementAboutiEntreAuRegistreAvecUnRecu(t *testing.T) {
	var montantAttendu int64
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montantAttendu = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montantAttendu), Devise: "XOF", Methode: "wave",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))

	reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total))
	if reponse.Code != http.StatusOK {
		t.Fatalf("code = %d %s", reponse.Code, reponse.Body.String())
	}

	registre := lireRegistre(t, mux, numero)
	if registre.Etat != "paid" {
		t.Errorf("état = %q, attendu paid", registre.Etat)
	}
	if registre.Encaisse != total {
		t.Errorf("encaissé = %d, attendu %d", registre.Encaisse, total)
	}
	if registre.Reste != 0 {
		t.Errorf("reste = %d, attendu 0", registre.Reste)
	}
	if len(registre.Mouvements) != 1 {
		t.Fatalf("mouvements = %d, attendu 1", len(registre.Mouvements))
	}
	mouvement := registre.Mouvements[0]
	if mouvement.Provider != fournisseurGeniusPay {
		t.Errorf("fournisseur = %q", mouvement.Provider)
	}
	if mouvement.Reference != "MTX-ESSAI" {
		t.Errorf("référence = %q", mouvement.Reference)
	}
	if mouvement.Receipt == "" {
		t.Error("aucun reçu n'a été attribué à un encaissement constaté")
	}
	if statut := statutIntentionEnBase(t, db, demande.IntentID); statut != intentionAbouti {
		t.Errorf("intention = %q, attendu %q", statut, intentionAbouti)
	}
}

func TestUnRappelRejoueNEncaisseQuUneFois(t *testing.T) {
	// Un webhook se réémet: la signature prouve l'origine, pas l'unicité.
	var montantAttendu int64
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montantAttendu = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montantAttendu), Devise: "XOF",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	corps := rappelSucces("MTX-ESSAI", demande.IntentID, total)

	for essai := 0; essai < 3; essai++ {
		if reponse := envoyerRappel(t, mux, corps); reponse.Code != http.StatusOK {
			t.Fatalf("rappel %d: %d %s", essai, reponse.Code, reponse.Body.String())
		}
	}

	nombre, somme := compterMouvements(t, db, numero)
	if nombre != 1 {
		t.Errorf("mouvements = %d, attendu 1: un rappel rejoué a encaissé plusieurs fois", nombre)
	}
	if somme != total {
		t.Errorf("total encaissé = %d, attendu %d", somme, total)
	}
}

func TestDeuxEvenementsPourLeMemePaiementNEncaissentQuUneFois(t *testing.T) {
	// Deux identifiants d'événement différents pour une même référence:
	// cela arrive quand le prestataire réémet après un changement d'état.
	// La déduplication par événement ne suffit pas; celle par référence si.
	var montantAttendu int64
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montantAttendu = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montantAttendu), Devise: "XOF",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))

	premier := `{"id":"evt-un","event":"payment.success","data":{"reference":"MTX-ESSAI",
		"status":"completed","metadata":{"intent_id":"` + demande.IntentID + `"}}}`
	second := `{"id":"evt-deux","event":"payment.success","data":{"reference":"MTX-ESSAI",
		"status":"completed","metadata":{"intent_id":"` + demande.IntentID + `"}}}`

	if reponse := envoyerRappel(t, mux, premier); reponse.Code != http.StatusOK {
		t.Fatalf("premier rappel: %d %s", reponse.Code, reponse.Body.String())
	}
	if reponse := envoyerRappel(t, mux, second); reponse.Code != http.StatusOK {
		t.Fatalf("second rappel: %d %s", reponse.Code, reponse.Body.String())
	}

	if nombre, _ := compterMouvements(t, db, numero); nombre != 1 {
		t.Errorf("mouvements = %d, attendu 1", nombre)
	}
}

func TestUnMontantDivergentNEstPasEncaisse(t *testing.T) {
	// La passerelle annonce un montant différent de celui demandé. Inscrire
	// ce qu'elle dit ferait un registre faux; inscrire ce qu'on attendait
	// ferait un registre menteur. On n'inscrit rien et on appelle un humain.
	passerelle := &faussePasserelle{
		lire: func(reference string) (geniuspay.Paiement, error) {
			return geniuspay.Paiement{
				Reference: reference, Statut: geniuspay.StatutAbouti,
				Montant: 100, Devise: "XOF",
			}, nil
		},
	}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))

	reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total))
	if reponse.Code != http.StatusOK {
		t.Fatalf("code = %d %s", reponse.Code, reponse.Body.String())
	}
	if nombre, _ := compterMouvements(t, db, numero); nombre != 0 {
		t.Errorf("mouvements = %d: un montant divergent a été encaissé", nombre)
	}

	var alertes int
	if err := db.QueryRow(`SELECT count(*) FROM notifications
		WHERE json_extract(data_json,'$.event')='paiement-montant-divergent'`).Scan(&alertes); err != nil {
		t.Fatal(err)
	}
	if alertes != 1 {
		t.Errorf("alertes = %d, attendu 1: personne n'a été prévenu", alertes)
	}
}

func TestLaReconciliationRattrapeUnWebhookPerdu(t *testing.T) {
	// Ni le client ni le webhook ne reviennent. Sans ce filet, le client
	// aurait payé et la boutique le relancerait.
	var montantAttendu int64
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montantAttendu = total
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montantAttendu), Devise: "XOF",
		}, nil
	}

	// Une intention jeune n'est pas en retard: on vieillit celle-ci pour
	// qu'elle entre dans le lot.
	vieille := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)
	if _, err := db.Exec(`UPDATE payment_intents SET created_at=? WHERE id=?`,
		vieille, demande.IntentID); err != nil {
		t.Fatal(err)
	}

	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/paiements/reconciliation", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("réconciliation: %d %s", reponse.Code, reponse.Body.String())
	}

	var rapport rapportReconciliation
	if err := json.Unmarshal(reponse.Body.Bytes(), &rapport); err != nil {
		t.Fatal(err)
	}
	if rapport.Encaissees != 1 {
		t.Errorf("encaissées = %d, attendu 1 (%s)", rapport.Encaissees, reponse.Body.String())
	}
	if registre := lireRegistre(t, mux, numero); registre.Etat != "paid" {
		t.Errorf("état = %q, attendu paid", registre.Etat)
	}
}

func TestLaReconciliationNEncaissePasDeuxFoisApresUnWebhook(t *testing.T) {
	var montantAttendu int64
	passerelle := &faussePasserelle{}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, total := commandeAPayer(t, mux)
	montantAttendu = total
	passerelle.lire = func(reference string) (geniuspay.Paiement, error) {
		return geniuspay.Paiement{
			Reference: reference, Statut: geniuspay.StatutAbouti,
			Montant: float64(montantAttendu), Devise: "XOF",
		}, nil
	}
	demande := lireDemarrage(t, demanderPaiement(t, mux, numero, jeton, ""))
	if reponse := envoyerRappel(t, mux, rappelSucces("MTX-ESSAI", demande.IntentID, total)); reponse.Code != http.StatusOK {
		t.Fatalf("rappel: %d %s", reponse.Code, reponse.Body.String())
	}

	vieille := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)
	if _, err := db.Exec(`UPDATE payment_intents SET created_at=? WHERE id=?`,
		vieille, demande.IntentID); err != nil {
		t.Fatal(err)
	}
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/paiements/reconciliation", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("réconciliation: %d %s", reponse.Code, reponse.Body.String())
	}

	if nombre, somme := compterMouvements(t, db, numero); nombre != 1 || somme != total {
		t.Errorf("mouvements = %d (%d F), attendu 1 (%d F)", nombre, somme, total)
	}
}

func TestLaReconciliationCloseUneIntentionSansTrace(t *testing.T) {
	// Une création restée « incertaine » dont le prestataire ne connaît
	// rien n'a jamais eu lieu: on peut la clore, et le client peut
	// recommencer sans craindre d'être débité deux fois.
	passerelle := &faussePasserelle{
		creer: func(geniuspay.Demande) (geniuspay.Paiement, error) {
			return geniuspay.Paiement{}, geniuspay.Erreur{
				CodeErreur: geniuspay.CodeInjoignable, Lisible: "injoignable",
			}
		},
	}
	db, mux := setupOrderAPI(t, passerelle)
	numero, jeton, _ := commandeAPayer(t, mux)
	if reponse := demanderPaiement(t, mux, numero, jeton, "cle-perdue"); reponse.Code != http.StatusBadGateway {
		t.Fatalf("code = %d %s", reponse.Code, reponse.Body.String())
	}

	var id string
	if err := db.QueryRow(`SELECT id FROM payment_intents WHERE idempotency_key='cle-perdue'`).
		Scan(&id); err != nil {
		t.Fatal(err)
	}
	vieille := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)
	if _, err := db.Exec(`UPDATE payment_intents SET created_at=? WHERE id=?`, vieille, id); err != nil {
		t.Fatal(err)
	}

	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/paiements/reconciliation", nil)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("réconciliation: %d %s", reponse.Code, reponse.Body.String())
	}

	if statut := statutIntentionEnBase(t, db, id); statut != intentionEchoue {
		t.Errorf("statut = %q, attendu %q", statut, intentionEchoue)
	}
	if nombre, _ := compterMouvements(t, db, numero); nombre != 0 {
		t.Errorf("mouvements = %d, attendu 0", nombre)
	}
}

func TestLaReconciliationEstReserveeALAdministration(t *testing.T) {
	_, mux := setupOrderAPI(t, &faussePasserelle{})
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/paiements/reconciliation", nil)
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusUnauthorized {
		t.Fatalf("code = %d, attendu 401 %s", reponse.Code, reponse.Body.String())
	}
}

// lireCommande relit une commande avec le jeton remis à la cliente.
func lireCommande(t *testing.T, mux http.Handler, numero, jeton string) Order {
	t.Helper()
	requete := httptest.NewRequest(http.MethodGet, "/v1/orders/"+numero, nil)
	requete.Header.Set("X-Order-Access-Token", jeton)
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusOK {
		t.Fatalf("lecture de commande: %d %s", reponse.Code, reponse.Body.String())
	}
	var order Order
	if err := json.Unmarshal(reponse.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	return order
}

// Sans clé GeniusPay, la commande dit à la boutique de ne rien proposer.
//
// C'est la règle qui tient tout le reste: le back-office annonce « la
// boutique n'affiche pas de bouton Payer », et cette annonce doit être
// vraie. Si ce champ remontait à true sans passerelle, la cliente
// cliquerait sur un bouton qui échoue à tous les coups.
func TestSansPasserelleLaCommandeNAnnoncePasLePaiementEnLigne(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero, jeton, _ := commandeAPayer(t, mux)
	if order := lireCommande(t, mux, numero, jeton); order.PaiementEnLigneDisponible {
		t.Fatal("la commande annonce le paiement en ligne sans passerelle configurée")
	}
}

// Avec une passerelle active, le champ remonte et la boutique peut proposer.
func TestAvecPasserelleLaCommandeAnnonceLePaiementEnLigne(t *testing.T) {
	_, mux := setupOrderAPI(t, &faussePasserelle{})
	numero, jeton, _ := commandeAPayer(t, mux)
	if order := lireCommande(t, mux, numero, jeton); !order.PaiementEnLigneDisponible {
		t.Fatal("la commande n’annonce pas le paiement en ligne malgré une passerelle active")
	}
}

// Le champ n'est jamais écrit dans la commande rangée en base: il dépend de
// la configuration du jour, pas de la commande. Le jour où l'on retire les
// clés, les commandes déjà passées doivent cesser d'annoncer le paiement.
func TestLaDisponibiliteNEstPasFigeeDansLaCommande(t *testing.T) {
	db, mux := setupOrderAPI(t, &faussePasserelle{})
	numero, jeton, _ := commandeAPayer(t, mux)
	lireCommande(t, mux, numero, jeton)

	var payload string
	if err := db.QueryRow(`SELECT payload_json FROM orders WHERE number=?`, numero).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(payload, "onlinePaymentAvailable") {
		t.Fatalf("la disponibilité a été rangée en base: %s", payload)
	}
}
