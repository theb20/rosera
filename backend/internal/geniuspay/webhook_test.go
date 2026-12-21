package geniuspay

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"testing"
	"time"
)

const secretEssai = "whsec_un_secret_de_test"

func signatureBase64(secret string, horodatage int64, corps []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(horodatage, 10)))
	mac.Write([]byte("."))
	mac.Write(corps)
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func TestUnRappelAuthentiqueEstAccepte(t *testing.T) {
	corps := []byte(`{"id":"evt-1","event":"payment.success","data":{"reference":"MTX-AAA"}}`)
	maintenant := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, maintenant.Unix(), corps)

	if err := Verifier(secretEssai, corps, signature, strconv.FormatInt(maintenant.Unix(), 10), maintenant); err != nil {
		t.Fatalf("un rappel authentique est refusé: %v", err)
	}
}

func TestUnOctetModifieInvalideLaSignature(t *testing.T) {
	// Le cœur du sujet: la signature doit porter sur le corps BRUT, octet
	// pour octet. Si l'on signait une structure re-sérialisée, ce test
	// passerait alors que le contenu a changé.
	corps := []byte(`{"id":"evt-1","event":"payment.success","data":{"amount":1000}}`)
	maintenant := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, maintenant.Unix(), corps)

	falsifie := []byte(`{"id":"evt-1","event":"payment.success","data":{"amount":9000}}`)
	err := Verifier(secretEssai, falsifie, signature, strconv.FormatInt(maintenant.Unix(), 10), maintenant)
	if err != ErrSignatureFausse {
		t.Fatalf("erreur = %v, attendu %v: un corps modifié passe", err, ErrSignatureFausse)
	}
}

func TestUneReserialisationNeDoitPasSuffire(t *testing.T) {
	// Même JSON, clés dans un autre ordre et espaces différents: c'est ce
	// que produirait un json_encode() de la charge décodée, comme dans
	// l'exemple PHP de la documentation. La signature ne doit pas suivre.
	corps := []byte(`{"id":"evt-1","event":"payment.success"}`)
	reserialise := []byte(`{"event":"payment.success", "id":"evt-1"}`)
	maintenant := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, maintenant.Unix(), corps)

	if err := Verifier(secretEssai, reserialise, signature,
		strconv.FormatInt(maintenant.Unix(), 10), maintenant); err == nil {
		t.Fatal("une charge re-sérialisée est acceptée: la signature ne porte " +
			"pas sur le corps brut")
	}
}

func TestLaSignatureEnBase64EstAcceptee(t *testing.T) {
	// La documentation ne dit pas l'encodage. On accepte les deux.
	corps := []byte(`{"id":"evt-2","event":"payment.failed"}`)
	maintenant := time.Unix(1_700_000_000, 0)
	signature := signatureBase64(secretEssai, maintenant.Unix(), corps)

	if err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(maintenant.Unix(), 10), maintenant); err != nil {
		t.Fatalf("une signature base64 valide est refusée: %v", err)
	}
}

func TestUnMauvaisSecretEstRefuse(t *testing.T) {
	corps := []byte(`{"id":"evt-3"}`)
	maintenant := time.Unix(1_700_000_000, 0)
	signature := Signer("whsec_un_autre_secret", maintenant.Unix(), corps)

	if err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(maintenant.Unix(), 10), maintenant); err != ErrSignatureFausse {
		t.Fatalf("erreur = %v, attendu %v", err, ErrSignatureFausse)
	}
}

func TestSansSecretRienNEstAccepte(t *testing.T) {
	// Le pire défaut possible serait d'accepter faute de mieux: l'adresse
	// du webhook deviendrait une porte ouverte sur le registre.
	corps := []byte(`{"id":"evt-4"}`)
	maintenant := time.Unix(1_700_000_000, 0)
	if err := Verifier("", corps, Signer("", maintenant.Unix(), corps),
		strconv.FormatInt(maintenant.Unix(), 10), maintenant); err != ErrSecretAbsent {
		t.Fatalf("erreur = %v, attendu %v", err, ErrSecretAbsent)
	}
}

func TestUnRappelRejoueTropTardEstRefuse(t *testing.T) {
	corps := []byte(`{"id":"evt-5"}`)
	emission := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, emission.Unix(), corps)

	// Six minutes plus tard: hors de la fenêtre de cinq minutes.
	tard := emission.Add(6 * time.Minute)
	if err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(emission.Unix(), 10), tard); err != ErrTropVieux {
		t.Fatalf("erreur = %v, attendu %v", err, ErrTropVieux)
	}

	// Quatre minutes: encore dans la fenêtre.
	tot := emission.Add(4 * time.Minute)
	if err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(emission.Unix(), 10), tot); err != nil {
		t.Fatalf("un rappel de 4 minutes est refusé: %v", err)
	}
}

func TestUnHorodatageDansLeFuturEstAussiRefuse(t *testing.T) {
	// Une horloge en avance est tout aussi suspecte qu'une horloge en
	// retard, et l'écart doit être pris en valeur absolue.
	corps := []byte(`{"id":"evt-6"}`)
	futur := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, futur.Unix(), corps)

	maintenant := futur.Add(-10 * time.Minute)
	if err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(futur.Unix(), 10), maintenant); err != ErrTropVieux {
		t.Fatalf("erreur = %v, attendu %v", err, ErrTropVieux)
	}
}

func TestLHorodatageSigneEstCeluiDeLEntete(t *testing.T) {
	// Un attaquant qui rejoue un vieux corps en changeant seulement
	// l'en-tête d'horodatage pour rester dans la fenêtre doit échouer:
	// l'horodatage fait partie de la chaîne signée.
	corps := []byte(`{"id":"evt-7","event":"payment.success"}`)
	origine := time.Unix(1_700_000_000, 0)
	signature := Signer(secretEssai, origine.Unix(), corps)

	rafraichi := origine.Add(10 * time.Minute)
	err := Verifier(secretEssai, corps, signature,
		strconv.FormatInt(rafraichi.Unix(), 10), rafraichi)
	if err != ErrSignatureFausse {
		t.Fatalf("erreur = %v, attendu %v: l'horodatage n'est pas couvert "+
			"par la signature", err, ErrSignatureFausse)
	}
}

func TestLesEntetesManquantsSontDistingues(t *testing.T) {
	corps := []byte(`{"id":"evt-8"}`)
	maintenant := time.Unix(1_700_000_000, 0)
	horodatage := strconv.FormatInt(maintenant.Unix(), 10)

	if err := Verifier(secretEssai, corps, "", horodatage, maintenant); err != ErrSignatureAbsente {
		t.Errorf("signature absente: erreur = %v", err)
	}
	if err := Verifier(secretEssai, corps, "peu-importe", "", maintenant); err != ErrHorodatageAbsent {
		t.Errorf("horodatage absent: erreur = %v", err)
	}
	if err := Verifier(secretEssai, corps, "peu-importe", "hier", maintenant); err != ErrHorodatageInvalide {
		t.Errorf("horodatage illisible: erreur = %v", err)
	}
}

func TestUnRappelSeLitEtRendSonIntention(t *testing.T) {
	corps := []byte(`{
		"id":"3f1a-uuid","event":"payment.success","timestamp":1700000000,
		"data":{"object":"payment","reference":"MTX-A1B2C3D4E5","amount":15000,
		        "status":"completed","metadata":{"intent_id":"pi_42","order_id":"RO-1"}},
		"environment":"sandbox","api_version":"2024-01-01"}`)

	rappel, err := LireRappel(corps)
	if err != nil {
		t.Fatalf("lecture: %v", err)
	}
	if rappel.ID != "3f1a-uuid" {
		t.Errorf("id = %q", rappel.ID)
	}
	if rappel.Donnees.Reference != "MTX-A1B2C3D4E5" {
		t.Errorf("reference = %q", rappel.Donnees.Reference)
	}
	if rappel.IntentID() != "pi_42" {
		t.Errorf("intent = %q, attendu pi_42", rappel.IntentID())
	}
	if !rappel.Interessant() {
		t.Error("un paiement abouti devrait être intéressant")
	}
}

func TestUnEvenementDEssaiNEstPasTraite(t *testing.T) {
	rappel, err := LireRappel([]byte(`{"id":"evt","event":"webhook.test","data":{"reference":"MTX-X"}}`))
	if err != nil {
		t.Fatalf("lecture: %v", err)
	}
	if rappel.Interessant() {
		t.Error("un webhook.test ne doit pas déclencher de relecture de paiement")
	}
}
