package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// commandeEnAttente passe une commande et rend son numéro.
func commandeEnAttente(t *testing.T, mux http.Handler) string {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(validOrderRequest()))
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("création: %d %s", reponse.Code, reponse.Body.String())
	}
	var charge OrderResponse
	if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
		t.Fatal(err)
	}
	return charge.Order.Number
}

func tarifer(t *testing.T, mux http.Handler, numero, corps string, admin bool) *httptest.ResponseRecorder {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, "/v1/orders/"+numero+"/tarification", strings.NewReader(corps))
	if admin {
		requete.Header.Set("Authorization", "Bearer admin-test-token")
	}
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// Le prix d'une commande est ce que la boutique arrête: personne d'autre ne
// doit pouvoir y toucher.
func TestPricingAnOrderRequiresAnAdmin(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero := commandeEnAttente(t, mux)
	if r := tarifer(t, mux, numero, `{"shipping":2000}`, false); r.Code != http.StatusUnauthorized {
		t.Fatalf("tarification anonyme = %d, attendu 401 (%s)", r.Code, r.Body.String())
	}
}

func TestTVAIncludedAmountUsesStableCFArounding(t *testing.T) {
	total, vat := montantAvecTVA(20030)
	if total != 20030 || vat != 3055 {
		t.Fatalf("TVA incluse = %d / %d, attendu 20030 / 3055", total, vat)
	}
}

// Arrêter le prix confirme la commande: c'est un seul geste, et le total
// doit être exactement sous-total − remise + livraison + frais.
func TestPricingSettlesTheTotalAndConfirmsTheOrder(t *testing.T) {
	db, mux := setupOrderAPI(t)
	numero := commandeEnAttente(t, mux)

	var sousTotal int64
	if err := db.QueryRow(`SELECT subtotal FROM orders WHERE number=?`, numero).Scan(&sousTotal); err != nil {
		t.Fatal(err)
	}

	reponse := tarifer(t, mux, numero, `{"shipping":2000,"discount":500,"fee":100}`, true)
	if reponse.Code != http.StatusOK {
		t.Fatalf("tarification: %d %s", reponse.Code, reponse.Body.String())
	}
	var order Order
	if err := json.Unmarshal(reponse.Body.Bytes(), &order); err != nil {
		t.Fatal(err)
	}
	attendu := sousTotal - 500 + 2000 + 100
	if order.Totals.Total != attendu {
		t.Fatalf("total = %d, attendu %d", order.Totals.Total, attendu)
	}
	_, expectedVAT := montantAvecTVA(attendu)
	if order.Totals.Vat != expectedVAT {
		t.Fatalf("vat = %d, attendu %d", order.Totals.Vat, expectedVAT)
	}
	if order.PricingStatus != "confirmed" || order.Status != "confirmee" {
		t.Fatalf("la commande n'est pas confirmée: %s / %s", order.PricingStatus, order.Status)
	}

	// Et la base porte les mêmes chiffres que la réponse: c'est elle qui
	// alimentera la comptabilité.
	var statut, tarification string
	var total, livraison, remise, frais int64
	if err := db.QueryRow(`SELECT status,pricing_status,total,shipping,discount,fee FROM orders WHERE number=?`, numero).
		Scan(&statut, &tarification, &total, &livraison, &remise, &frais); err != nil {
		t.Fatal(err)
	}
	if statut != "confirmee" || tarification != "confirmed" || total != attendu ||
		livraison != 2000 || remise != 500 || frais != 100 {
		t.Fatalf("base incohérente: %s %s total=%d livraison=%d remise=%d frais=%d",
			statut, tarification, total, livraison, remise, frais)
	}

	// La confirmation chiffrée est partie en file, avec son total.
	var objet, corps string
	if err := db.QueryRow(`SELECT subject,html FROM email_outbox WHERE template='commande-confirmee'`).
		Scan(&objet, &corps); err != nil {
		t.Fatalf("aucune confirmation en file: %v", err)
	}
	if !strings.Contains(objet, numero) {
		t.Errorf("l'objet ne porte pas le numéro: %q", objet)
	}
	if !strings.Contains(corps, "FCFA") {
		t.Error("la confirmation ne porte aucun montant")
	}
}

// Une seconde tarification changerait un montant déjà annoncé par écrit.
func TestAnOrderIsPricedOnlyOnce(t *testing.T) {
	_, mux := setupOrderAPI(t)
	numero := commandeEnAttente(t, mux)
	if r := tarifer(t, mux, numero, `{"shipping":2000}`, true); r.Code != http.StatusOK {
		t.Fatalf("première tarification: %d %s", r.Code, r.Body.String())
	}
	if r := tarifer(t, mux, numero, `{"shipping":9000}`, true); r.Code != http.StatusConflict {
		t.Fatalf("seconde tarification = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
}

// Les montants refusés: négatifs, et remise supérieure au sous-total — un
// total négatif n'est pas une commande.
func TestPricingRefusesAmountsThatMakeNoSense(t *testing.T) {
	_, mux := setupOrderAPI(t)
	for _, corps := range []string{
		`{"shipping":-1}`,
		`{"discount":-5}`,
		`{"fee":-10}`,
		`{"discount":99999999}`,
	} {
		numero := commandeEnAttente(t, mux)
		if r := tarifer(t, mux, numero, corps, true); r.Code != http.StatusBadRequest {
			t.Errorf("tarification %s = %d, attendu 400 (%s)", corps, r.Code, r.Body.String())
		}
	}
}

// Une commande inconnue, et une commande qui n'est plus en attente.
func TestPricingRefusesOrdersItCannotPrice(t *testing.T) {
	_, mux := setupOrderAPI(t)
	if r := tarifer(t, mux, "ROS-INCONNUE", `{"shipping":0}`, true); r.Code != http.StatusNotFound {
		t.Errorf("commande inconnue = %d, attendu 404", r.Code)
	}
	numero := commandeEnAttente(t, mux)
	if r := tarifer(t, mux, numero, `{"shipping":0}`, true); r.Code != http.StatusOK {
		t.Fatalf("tarification: %d %s", r.Code, r.Body.String())
	}
	annuler := httptest.NewRequest(http.MethodPatch, "/v1/orders/"+numero, strings.NewReader(`{"status":"annulee"}`))
	annuler.Header.Set("Authorization", "Bearer admin-test-token")
	annulee := httptest.NewRecorder()
	mux.ServeHTTP(annulee, annuler)
	if annulee.Code != http.StatusOK {
		t.Fatalf("annulation: %d %s", annulee.Code, annulee.Body.String())
	}
	if r := tarifer(t, mux, numero, `{"shipping":0}`, true); r.Code != http.StatusConflict {
		t.Errorf("tarifer une commande annulée = %d, attendu 409 (%s)", r.Code, r.Body.String())
	}
}
