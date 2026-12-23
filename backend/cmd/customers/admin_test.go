package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// bancAdmin monte le service avec un service d'authentification simulé qui
// rend aussi l'identité de l'administrateur: c'est elle qui doit se
// retrouver au journal et au bas des notes.
func bancAdmin(t *testing.T) (*database.DB, http.Handler) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer admin-test-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"email": "gerante@rosera.test", "name": "Gérante"})
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	limiter := newAccountLimiter()
	mux := http.NewServeMux()
	mux.HandleFunc(customersPath, customerCollection(db))
	mux.HandleFunc(accountsPath, accounts(db))
	mux.HandleFunc(sessionsPath, sessions(db, limiter))
	mux.HandleFunc(sessionsPath+"/", sessions(db, limiter))
	mux.HandleFunc(resetPath, motDePasse(db))
	mux.HandleFunc(resetPath+"/", motDePasse(db))
	mux.HandleFunc(customersPath+"/", customerByID(db))
	return db, turnstile.WithVerifier(mux, turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	}))
}

func appel(t *testing.T, mux http.Handler, methode, chemin, corps string) *httptest.ResponseRecorder {
	t.Helper()
	var lecteur *strings.Reader
	if corps == "" {
		lecteur = strings.NewReader("")
	} else {
		lecteur = strings.NewReader(corps)
	}
	requete := httptest.NewRequest(methode, chemin, lecteur)
	requete.Header.Set("Authorization", "Bearer admin-test-token")
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	return reponse
}

// cliente inscrit une cliente par la porte publique, comme en vrai, et rend
// son identifiant et son jeton de session.
func cliente(t *testing.T, mux http.Handler, email string) (string, string) {
	t.Helper()
	requete := httptest.NewRequest(http.MethodPost, accountsPath,
		strings.NewReader(fmt.Sprintf(
			`{"email":%q,"password":"motdepasse-long","firstName":"Awa","lastName":"Koné","phone":"0700000000"}`, email)))
	requete.Header.Set("Content-Type", "application/json")
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, requete)
	if reponse.Code != http.StatusCreated {
		t.Fatalf("inscription: %d %s", reponse.Code, reponse.Body.String())
	}
	var charge struct {
		Token    string `json:"token"`
		Customer struct {
			ID string `json:"id"`
		} `json:"customer"`
	}
	if err := json.Unmarshal(reponse.Body.Bytes(), &charge); err != nil {
		t.Fatal(err)
	}
	return charge.Customer.ID, charge.Token
}

func fiche(t *testing.T, reponse *httptest.ResponseRecorder) CustomerDetail {
	t.Helper()
	var detail CustomerDetail
	if err := json.Unmarshal(reponse.Body.Bytes(), &detail); err != nil {
		t.Fatalf("décodage de la fiche: %v (%s)", err, reponse.Body.String())
	}
	return detail
}

// Sans jeton d'administration, aucune de ces routes ne doit répondre: le
// fichier client est ce qu'une boutique a de plus sensible.
func TestEveryCustomerRouteRefusesAnAnonymousCaller(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")

	for _, essai := range []struct{ methode, chemin string }{
		{http.MethodGet, customersPath + "/" + id},
		{http.MethodPut, customersPath + "/" + id},
		{http.MethodDelete, customersPath + "/" + id},
		{http.MethodPost, customersPath + "/" + id + "/statut"},
		{http.MethodDelete, customersPath + "/" + id + "/sessions"},
		{http.MethodPost, customersPath + "/" + id + "/notes"},
		{http.MethodPut, customersPath + "/" + id + "/etiquettes"},
		{http.MethodDelete, customersPath + "/" + id + "/suppression"},
		{http.MethodGet, customersPath + "/" + id + "/donnees"},
	} {
		requete := httptest.NewRequest(essai.methode, essai.chemin, strings.NewReader("{}"))
		reponse := httptest.NewRecorder()
		mux.ServeHTTP(reponse, requete)
		if reponse.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s sans jeton = %d, attendu 401", essai.methode, essai.chemin, reponse.Code)
		}
	}
}

// Bloquer un compte doit mordre tout de suite: la session ouverte cesse de
// valoir, et la prochaine connexion est refusée. Sans cela, le blocage n'est
// qu'une étiquette dans la base.
func TestBlockingAnAccountEndsItsSessionsAndRefusesSignIn(t *testing.T) {
	_, mux := bancAdmin(t)
	id, jeton := cliente(t, mux, "awa@example.test")

	session := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	session.Header.Set("Authorization", "Bearer "+jeton)
	avant := httptest.NewRecorder()
	mux.ServeHTTP(avant, session)
	if avant.Code != http.StatusOK {
		t.Fatalf("la session devait valoir avant le blocage: %d", avant.Code)
	}

	blocage := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/statut",
		`{"statut":"bloque","raison":"impayés répétés"}`)
	if blocage.Code != http.StatusOK {
		t.Fatalf("blocage: %d %s", blocage.Code, blocage.Body.String())
	}
	if detail := fiche(t, blocage); detail.Status != statutBloque || detail.StatusReason != "impayés répétés" {
		t.Fatalf("statut mal enregistré: %+v", detail.AdminCustomer)
	}

	apres := httptest.NewRecorder()
	rejeu := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	rejeu.Header.Set("Authorization", "Bearer "+jeton)
	mux.ServeHTTP(apres, rejeu)
	if apres.Code != http.StatusUnauthorized {
		t.Fatalf("la session d'une cliente bloquée vaut encore: %d", apres.Code)
	}

	reconnexion := post(t, mux, sessionsPath,
		`{"email":"awa@example.test","password":"motdepasse-long"}`)
	if reconnexion.Code != http.StatusForbidden {
		t.Fatalf("connexion d'un compte bloqué = %d, attendu 403: %s",
			reconnexion.Code, reconnexion.Body.String())
	}

	// Et le déblocage rend l'accès.
	if r := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/statut",
		`{"statut":"actif"}`); r.Code != http.StatusOK {
		t.Fatalf("déblocage: %d %s", r.Code, r.Body.String())
	}
	reprise := post(t, mux, sessionsPath,
		`{"email":"awa@example.test","password":"motdepasse-long"}`)
	if reprise.Code != http.StatusOK {
		t.Fatalf("connexion après déblocage = %d: %s", reprise.Code, reprise.Body.String())
	}
}

// Une suspension sans motif ne se retrouve pas trois mois plus tard. Le
// motif est donc exigé.
func TestSuspensionRequiresAReason(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")

	if r := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/statut",
		`{"statut":"bloque"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("blocage sans motif = %d, attendu 400", r.Code)
	}
	if r := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/statut",
		`{"statut":"nimporte-quoi","raison":"x"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("statut inconnu = %d, attendu 400", r.Code)
	}
}

// La modification ne touche que les champs envoyés: un écran qui n'édite que
// le téléphone ne doit pas effacer le nom.
func TestUpdatingOneFieldLeavesTheOthersAlone(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")

	reponse := appel(t, mux, http.MethodPut, customersPath+"/"+id, `{"phone":"0101010101"}`)
	if reponse.Code != http.StatusOK {
		t.Fatalf("modification: %d %s", reponse.Code, reponse.Body.String())
	}
	detail := fiche(t, reponse)
	if detail.Phone != "0101010101" {
		t.Fatalf("téléphone non enregistré: %q", detail.Phone)
	}
	if detail.FirstName != "Awa" || detail.LastName != "Koné" || detail.Email != "awa@example.test" {
		t.Fatalf("un champ non envoyé a été écrasé: %+v", detail.AdminCustomer)
	}
	// Et l'acte est signé par la personne connectée, pas par « admin ».
	if len(detail.Audit) == 0 || detail.Audit[0].Actor != "gerante@rosera.test" {
		t.Fatalf("le journal ne porte pas l'auteur: %+v", detail.Audit)
	}
}

// Deux clientes ne peuvent pas partager une adresse: c'est elle qui relie
// une personne à ses commandes.
func TestEmailStaysUniqueAcrossCustomers(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")
	cliente(t, mux, "binta@example.test")

	reponse := appel(t, mux, http.MethodPut, customersPath+"/"+id, `{"email":"binta@example.test"}`)
	if reponse.Code != http.StatusConflict {
		t.Fatalf("adresse déjà prise = %d, attendu 409: %s", reponse.Code, reponse.Body.String())
	}
	if r := appel(t, mux, http.MethodPut, customersPath+"/"+id, `{"email":"pas-une-adresse"}`); r.Code != http.StatusBadRequest {
		t.Fatalf("adresse invalide = %d, attendu 400", r.Code)
	}
}

// L'anonymisation doit effacer la personne sans effacer la comptabilité.
func TestAnonymisingKeepsTheOrdersAndErasesThePerson(t *testing.T) {
	db, mux := bancAdmin(t)
	id, jeton := cliente(t, mux, "awa@example.test")

	if _, err := db.Exec(`INSERT INTO orders
		(id,number,customer_id,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,pricing_status)
		VALUES('o1','CMD-1',?, 'livree','XOF',50000,50000,
		'{"email":"awa@example.test","firstName":"Awa","lastName":"Koné","phone":""}','{}','2026-01-05T10:00:00Z','confirmed')`,
		id); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO payments(id,order_id,provider,status,amount,currency)
		VALUES('p1','o1','test','paid',50000,'XOF')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO email_suppressions(email,reason) VALUES('awa@example.test','rebond')`); err != nil {
		t.Fatal(err)
	}

	// Un message qu'elle a ecrit a la boutique : seule l'adresse de reponse
	// la designe, le destinataire etant la maison.
	if _, err := db.Exec(`INSERT INTO email_outbox
		(id,idempotency_key,template,recipient,subject,html,text,next_attempt_at,reply_to)
		VALUES('r1','reception:r1','reception','maison@example.test','Question','<p>x</p>','x','2026-01-05T10:00:00Z','Awa@example.test')`); err != nil {
		t.Fatal(err)
	}

	avant := fiche(t, appel(t, mux, http.MethodGet, customersPath+"/"+id, ""))
	if avant.Orders != 1 || avant.Spent != 50000 {
		t.Fatalf("le résumé commercial est faux avant: %d commandes, %d dépensés", avant.Orders, avant.Spent)
	}
	if avant.Suppressed != "rebond" {
		t.Fatalf("le blocage de courrier n'est pas vu: %q", avant.Suppressed)
	}

	reponse := appel(t, mux, http.MethodDelete, customersPath+"/"+id+"?mode=anonymiser", "")
	if reponse.Code != http.StatusOK {
		t.Fatalf("anonymisation: %d %s", reponse.Code, reponse.Body.String())
	}

	// La commande est toujours là, avec son montant.
	var commandes, montant int
	if err := db.QueryRow(`SELECT count(*),COALESCE(sum(total),0) FROM orders WHERE customer_id=?`, id).
		Scan(&commandes, &montant); err != nil {
		t.Fatal(err)
	}
	if commandes != 1 || montant != 50000 {
		t.Fatalf("l'anonymisation a emporté la commande: %d commandes, %d", commandes, montant)
	}

	// Mais plus rien ne désigne la personne.
	var nom, prenom, tel, empreinte string
	if err := db.QueryRow(`SELECT first_name,last_name,phone,password_hash FROM customers WHERE id=?`, id).
		Scan(&prenom, &nom, &tel, &empreinte); err != nil {
		t.Fatal(err)
	}
	if prenom != "" || nom != "" || tel != "" || empreinte != "" {
		t.Fatalf("il reste des données personnelles: %q %q %q", prenom, nom, tel)
	}
	var restes int
	if err := db.QueryRow(`SELECT
		(SELECT count(*) FROM customer_sessions WHERE customer_id=?) +
		(SELECT count(*) FROM email_outbox WHERE reply_to='awa@example.test' COLLATE NOCASE) +
		(SELECT count(*) FROM email_suppressions WHERE email='awa@example.test')`, id).Scan(&restes); err != nil {
		t.Fatal(err)
	}
	if restes != 0 {
		t.Fatalf("la trace de l'adresse survit à l'anonymisation: %d lignes", restes)
	}

	// La fiche ne rend pas le marqueur interne en guise d'adresse.
	apres := fiche(t, appel(t, mux, http.MethodGet, customersPath+"/"+id, ""))
	if apres.Email != "" || apres.Status != statutAnonymise {
		t.Fatalf("la fiche anonymisée se présente mal: %+v", apres.AdminCustomer)
	}
	// Et la session d'avant ne vaut plus rien.
	rejeu := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	rejeu.Header.Set("Authorization", "Bearer "+jeton)
	fin := httptest.NewRecorder()
	mux.ServeHTTP(fin, rejeu)
	if fin.Code != http.StatusUnauthorized {
		t.Fatalf("la session survit à l'anonymisation: %d", fin.Code)
	}
	// Une fiche anonymisée ne se remplit pas à nouveau.
	if r := appel(t, mux, http.MethodPut, customersPath+"/"+id, `{"firstName":"Awa"}`); r.Code != http.StatusConflict {
		t.Fatalf("on a pu ré-identifier une fiche anonymisée: %d", r.Code)
	}
}

// Deux anonymisations de suite ne doivent pas se heurter sur l'unicité de
// l'adresse. C'est le piège de l'implémentation naïve.
func TestTwoCustomersCanBeAnonymisedInARow(t *testing.T) {
	_, mux := bancAdmin(t)
	premier, _ := cliente(t, mux, "awa@example.test")
	second, _ := cliente(t, mux, "binta@example.test")

	for _, id := range []string{premier, second} {
		if r := appel(t, mux, http.MethodDelete, customersPath+"/"+id+"?mode=anonymiser", ""); r.Code != http.StatusOK {
			t.Fatalf("anonymisation de %s = %d: %s", id, r.Code, r.Body.String())
		}
	}
}

// La suppression franche est refusée quand des commandes existent: elle
// promettrait un effacement qu'elle ne réalise pas.
func TestHardDeleteIsRefusedWhenOrdersExist(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")
	if _, err := db.Exec(`INSERT INTO orders
		(id,number,customer_id,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
		VALUES('o1','CMD-1',?, 'livree','XOF',50000,50000,'{"email":"awa@example.test"}','{}','2026-01-05T10:00:00Z')`,
		id); err != nil {
		t.Fatal(err)
	}
	if r := appel(t, mux, http.MethodDelete, customersPath+"/"+id+"?mode=supprimer", ""); r.Code != http.StatusConflict {
		t.Fatalf("suppression franche avec commandes = %d, attendu 409: %s", r.Code, r.Body.String())
	}

	// Sans commande, elle passe, et le journal garde l'adresse.
	autre, _ := cliente(t, mux, "binta@example.test")
	if r := appel(t, mux, http.MethodDelete, customersPath+"/"+autre+"?mode=supprimer", ""); r.Code != http.StatusOK {
		t.Fatalf("suppression franche sans commande = %d: %s", r.Code, r.Body.String())
	}
	var trace int
	if err := db.QueryRow(`SELECT count(*) FROM audit_events
		WHERE resource='customer' AND action='customer-deleted' AND instr(payload_json,'binta@example.test')>0`).
		Scan(&trace); err != nil {
		t.Fatal(err)
	}
	if trace != 1 {
		t.Fatalf("la suppression n'a pas laissé de trace nominative: %d", trace)
	}
}

// Notes et étiquettes: signature, limites, et remplacement intégral.
func TestNotesAndTagsAreSignedBoundedAndReplaced(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")

	avec := fiche(t, appel(t, mux, http.MethodPost, customersPath+"/"+id+"/notes",
		`{"body":"A rappelé au sujet du colis."}`))
	if len(avec.Notes) != 1 || avec.Notes[0].Author != "gerante@rosera.test" {
		t.Fatalf("la note n'est pas signée: %+v", avec.Notes)
	}
	if r := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/notes", `{"body":"  "}`); r.Code != http.StatusBadRequest {
		t.Fatalf("note vide acceptée: %d", r.Code)
	}
	longue := strings.Repeat("a", noteMax+1)
	if r := appel(t, mux, http.MethodPost, customersPath+"/"+id+"/notes",
		fmt.Sprintf(`{"body":%q}`, longue)); r.Code != http.StatusBadRequest {
		t.Fatalf("note démesurée acceptée: %d", r.Code)
	}
	sans := fiche(t, appel(t, mux, http.MethodDelete,
		customersPath+"/"+id+"/notes/"+avec.Notes[0].ID, ""))
	if len(sans.Notes) != 0 {
		t.Fatalf("la note n'a pas été retirée: %+v", sans.Notes)
	}

	posees := fiche(t, appel(t, mux, http.MethodPut, customersPath+"/"+id+"/etiquettes",
		`{"etiquettes":["VIP"," litige ","vip",""]}`))
	// Doublon à la casse près écarté, espaces rognés, vides ignorés.
	if len(posees.Tags) != 2 {
		t.Fatalf("étiquettes mal nettoyées: %+v", posees.Tags)
	}
	remplacees := fiche(t, appel(t, mux, http.MethodPut, customersPath+"/"+id+"/etiquettes",
		`{"etiquettes":["grossiste"]}`))
	if len(remplacees.Tags) != 1 || remplacees.Tags[0] != "grossiste" {
		t.Fatalf("les étiquettes ne sont pas remplacées: %+v", remplacees.Tags)
	}
	trop := make([]string, etiquettesMax+1)
	for i := range trop {
		trop[i] = fmt.Sprintf(`"t%d"`, i)
	}
	if r := appel(t, mux, http.MethodPut, customersPath+"/"+id+"/etiquettes",
		`{"etiquettes":[`+strings.Join(trop, ",")+`]}`); r.Code != http.StatusBadRequest {
		t.Fatalf("trop d'étiquettes acceptées: %d", r.Code)
	}
}

// Le filtre par statut et par étiquette, et le tri, doivent porter sur toute
// la base et non sur la page affichée.
func TestListFiltersAndSortsAcrossTheWholeBase(t *testing.T) {
	_, mux := bancAdmin(t)
	premiere, _ := cliente(t, mux, "awa@example.test")
	cliente(t, mux, "binta@example.test")

	appel(t, mux, http.MethodPut, customersPath+"/"+premiere+"/etiquettes", `{"etiquettes":["VIP"]}`)
	appel(t, mux, http.MethodPost, customersPath+"/"+premiere+"/statut", `{"statut":"bloque","raison":"test"}`)

	var liste struct {
		Items []AdminCustomer `json:"items"`
		Total int             `json:"total"`
		Tags  []string        `json:"tags"`
	}
	decoder := func(reponse *httptest.ResponseRecorder) {
		t.Helper()
		if reponse.Code != http.StatusOK {
			t.Fatalf("liste: %d %s", reponse.Code, reponse.Body.String())
		}
		if err := json.Unmarshal(reponse.Body.Bytes(), &liste); err != nil {
			t.Fatal(err)
		}
	}

	decoder(appel(t, mux, http.MethodGet, customersPath+"?statut=bloque", ""))
	if liste.Total != 1 || liste.Items[0].ID != premiere {
		t.Fatalf("filtre par statut: %d résultats", liste.Total)
	}
	decoder(appel(t, mux, http.MethodGet, customersPath+"?etiquette=vip", ""))
	if liste.Total != 1 || liste.Items[0].ID != premiere {
		t.Fatalf("filtre par étiquette insensible à la casse: %d résultats", liste.Total)
	}
	if len(liste.Tags) != 1 || liste.Tags[0] != "VIP" {
		t.Fatalf("les étiquettes connues ne remontent pas: %+v", liste.Tags)
	}
	decoder(appel(t, mux, http.MethodGet, customersPath+"?tri=nom", ""))
	if liste.Total != 2 {
		t.Fatalf("tri par nom: %d résultats", liste.Total)
	}
	if r := appel(t, mux, http.MethodGet, customersPath+"?tri=%3B+DROP+TABLE+customers", ""); r.Code != http.StatusBadRequest {
		t.Fatalf("une clé de tri inconnue a été acceptée: %d", r.Code)
	}
	if r := appel(t, mux, http.MethodGet, customersPath+"?statut=inconnu", ""); r.Code != http.StatusBadRequest {
		t.Fatalf("un statut inconnu a été accepté: %d", r.Code)
	}
}

func TestCustomerSegmentsAndPerCurrencySpending(t *testing.T) {
	db, mux := bancAdmin(t)
	newCustomer, _ := cliente(t, mux, "new@example.test")
	returningCustomer, _ := cliente(t, mux, "returning@example.test")
	vipCustomer, _ := cliente(t, mux, "vip@example.test")
	inactiveCustomer, _ := cliente(t, mux, "inactive@example.test")

	insertOrder := func(id, number, customerID, currency string, total int64, placedAt time.Time) {
		t.Helper()
		snapshot, err := json.Marshal(map[string]string{"email": customerEmail(t, db, customerID)})
		if err != nil {
			t.Fatal(err)
		}
		_, err = db.Exec(`INSERT INTO orders
			(id,number,customer_id,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,pricing_status)
			VALUES(?,?,?,'livree',?,?,?,?,'{}',?,'confirmed')`,
			id, number, customerID, currency, total, total, string(snapshot), placedAt.UTC().Format(time.RFC3339Nano))
		if err != nil {
			t.Fatal(err)
		}
		_, err = db.Exec(`INSERT INTO payments(id,order_id,provider,status,amount,currency,created_at)
			VALUES(?,?,'manual','paid',?,?,?)`,
			"payment-"+id, id, total, currency, placedAt.UTC().Format(time.RFC3339Nano))
		if err != nil {
			t.Fatal(err)
		}
	}

	now := time.Now().UTC()
	insertOrder("new-order", "RO-NEW", newCustomer, "XOF", 30000, now.AddDate(0, 0, -10))
	insertOrder("returning-xof", "RO-RETURN-XOF", returningCustomer, "XOF", 25000, now.AddDate(0, 0, -20))
	insertOrder("returning-eur", "RO-RETURN-EUR", returningCustomer, "EUR", 4200, now.AddDate(0, 0, -10))
	insertOrder("inactive-order", "RO-INACTIVE", inactiveCustomer, "XOF", 50000, now.AddDate(0, 0, -100))
	if _, err := db.Exec(`UPDATE customers SET created_at=? WHERE id=?`,
		now.AddDate(0, 0, -120).Format(time.RFC3339Nano), inactiveCustomer); err != nil {
		t.Fatal(err)
	}
	if result := appel(t, mux, http.MethodPut, customersPath+"/"+vipCustomer+"/etiquettes", `{"etiquettes":["VIP"]}`); result.Code != http.StatusOK {
		t.Fatalf("add VIP tag: %d %s", result.Code, result.Body.String())
	}

	for _, test := range []struct {
		segment string
		id      string
	}{
		{"nouveau", newCustomer},
		{"recurrent", returningCustomer},
		{"vip", vipCustomer},
		{"inactif", inactiveCustomer},
	} {
		response := appel(t, mux, http.MethodGet, customersPath+"?segment="+test.segment, "")
		if response.Code != http.StatusOK {
			t.Fatalf("segment %s: %d %s", test.segment, response.Code, response.Body.String())
		}
		var page struct {
			Items []AdminCustomer `json:"items"`
			Total int             `json:"total"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &page); err != nil {
			t.Fatal(err)
		}
		if page.Total != 1 || len(page.Items) != 1 || page.Items[0].ID != test.id {
			t.Errorf("segment %s returned %+v; want customer %s", test.segment, page, test.id)
		}
	}
	if response := appel(t, mux, http.MethodGet, customersPath+"?segment=unknown", ""); response.Code != http.StatusBadRequest {
		t.Fatalf("unknown segment status=%d, want %d", response.Code, http.StatusBadRequest)
	}

	detailResponse := appel(t, mux, http.MethodGet, customersPath+"/"+returningCustomer, "")
	if detailResponse.Code != http.StatusOK {
		t.Fatalf("customer detail: %d %s", detailResponse.Code, detailResponse.Body.String())
	}
	detail := fiche(t, detailResponse)
	if detail.NonCancelledOrders != 2 || len(detail.SpendingByCurrency) != 2 {
		t.Fatalf("customer commercial summary = %+v", detail.AdminCustomer)
	}
	spending := map[string]customerSpending{}
	for _, amount := range detail.SpendingByCurrency {
		spending[amount.Currency] = amount
	}
	if spending["XOF"].Spent != 25000 || spending["XOF"].PaidOrders != 1 ||
		spending["EUR"].Spent != 4200 || spending["EUR"].PaidOrders != 1 {
		t.Fatalf("per-currency totals = %+v", spending)
	}
}

func customerEmail(t *testing.T, db *database.DB, id string) string {
	t.Helper()
	var email string
	if err := db.QueryRow(`SELECT email FROM customers WHERE id=?`, id).Scan(&email); err != nil {
		t.Fatal(err)
	}
	return email
}

// L'export CSV porte sur la sélection, pas sur la page, et s'ouvre dans un
// tableur français.
func TestCSVExportCoversTheSelection(t *testing.T) {
	_, mux := bancAdmin(t)
	for i := 0; i < 3; i++ {
		cliente(t, mux, fmt.Sprintf("cliente%d@example.test", i))
	}
	reponse := appel(t, mux, http.MethodGet, customersPath+"?format=csv&limit=1", "")
	if reponse.Code != http.StatusOK {
		t.Fatalf("export: %d", reponse.Code)
	}
	if entete := reponse.Header().Get("Content-Type"); !strings.HasPrefix(entete, "text/csv") {
		t.Fatalf("type de contenu = %q", entete)
	}
	corps := reponse.Body.String()
	if !strings.HasPrefix(corps, "\ufeff") {
		t.Fatal("sans BOM, Excel ouvre les accents de travers")
	}
	lignes := strings.Split(strings.TrimSpace(corps), "\n")
	// Un en-tête et les trois clientes, malgré limit=1.
	if len(lignes) != 4 {
		t.Fatalf("l'export suit la pagination au lieu de la sélection: %d lignes", len(lignes))
	}
	if !strings.Contains(lignes[0], ";") {
		t.Fatalf("le séparateur n'est pas le point-virgule: %q", lignes[0])
	}
}

// Fermer les sessions déconnecte sans toucher au compte.
func TestClosingSessionsLeavesTheAccountUsable(t *testing.T) {
	_, mux := bancAdmin(t)
	id, jeton := cliente(t, mux, "awa@example.test")

	if r := appel(t, mux, http.MethodDelete, customersPath+"/"+id+"/sessions", ""); r.Code != http.StatusOK {
		t.Fatalf("fermeture: %d %s", r.Code, r.Body.String())
	}
	rejeu := httptest.NewRequest(http.MethodGet, sessionsPath+"/current", nil)
	rejeu.Header.Set("Authorization", "Bearer "+jeton)
	reponse := httptest.NewRecorder()
	mux.ServeHTTP(reponse, rejeu)
	if reponse.Code != http.StatusUnauthorized {
		t.Fatalf("la session tient encore: %d", reponse.Code)
	}
	// Le compte, lui, répond toujours.
	reprise := post(t, mux, sessionsPath,
		`{"email":"awa@example.test","password":"motdepasse-long"}`)
	if reprise.Code != http.StatusOK {
		t.Fatalf("le compte a été abîmé: %d %s", reprise.Code, reprise.Body.String())
	}
}

// Rouvrir l'envoi retire l'adresse de la liste de suppression, et seulement
// si elle y est.
func TestReopeningMailRequiresAnActualSuppression(t *testing.T) {
	db, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")

	if r := appel(t, mux, http.MethodDelete, customersPath+"/"+id+"/suppression", ""); r.Code != http.StatusConflict {
		t.Fatalf("rouvrir sans suppression = %d, attendu 409", r.Code)
	}
	if _, err := db.Exec(`INSERT INTO email_suppressions(email,reason) VALUES('awa@example.test','desabonnement')`); err != nil {
		t.Fatal(err)
	}
	detail := fiche(t, appel(t, mux, http.MethodDelete, customersPath+"/"+id+"/suppression", ""))
	if detail.Suppressed != "" {
		t.Fatalf("l'adresse est encore bloquée: %q", detail.Suppressed)
	}
}

// L'export de données rend aussi les notes internes: elles portent sur la
// personne, elles lui sont donc communicables.
func TestPersonalDataExportIncludesInternalNotes(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "awa@example.test")
	appel(t, mux, http.MethodPost, customersPath+"/"+id+"/notes", `{"body":"Cliente fidèle."}`)

	reponse := appel(t, mux, http.MethodGet, customersPath+"/"+id+"/donnees", "")
	if reponse.Code != http.StatusOK {
		t.Fatalf("export: %d %s", reponse.Code, reponse.Body.String())
	}
	if !strings.Contains(reponse.Header().Get("Content-Disposition"), "donnees-awa-at-example.test.json") {
		t.Fatalf("nom de fichier: %q", reponse.Header().Get("Content-Disposition"))
	}
	if !strings.Contains(reponse.Body.String(), "Cliente fidèle.") {
		t.Fatal("les notes internes manquent à l'export")
	}
}

// Une fiche inconnue répond 404, et une route inventée aussi: le préfixe ne
// doit pas tout avaler.
func TestUnknownCustomerAndUnknownRouteAreNotFound(t *testing.T) {
	_, mux := bancAdmin(t)
	if r := appel(t, mux, http.MethodGet, customersPath+"/nexiste-pas", ""); r.Code != http.StatusNotFound {
		t.Fatalf("fiche inconnue = %d", r.Code)
	}
	id, _ := cliente(t, mux, "awa@example.test")
	if r := appel(t, mux, http.MethodGet, customersPath+"/"+id+"/inventee", ""); r.Code != http.StatusNotFound {
		t.Fatalf("route inventée = %d", r.Code)
	}
}

// TestAnonymisedCustomersRefuseNewPersonalData vérifie que l'anonymisation
// tient: une fiche vidée ne doit plus accepter ni note ni étiquette, sans
// quoi on reconstituerait une donnée sur quelqu'un qui a demandé
// l'effacement. L'écran masque ces gestes, mais la route reste appelable.
func TestAnonymisedCustomersRefuseNewPersonalData(t *testing.T) {
	_, mux := bancAdmin(t)
	id, _ := cliente(t, mux, "partie@rosera.test")

	if r := appel(t, mux, http.MethodDelete, "/v1/customers/"+id+"?mode=anonymiser", ""); r.Code != http.StatusOK {
		t.Fatalf("anonymisation refusée: %d %s", r.Code, r.Body.String())
	}

	cas := []struct {
		nom     string
		methode string
		chemin  string
		corps   string
	}{
		{"note", http.MethodPost, "/v1/customers/" + id + "/notes", `{"body":"rappeler"}`},
		{"etiquettes", http.MethodPut, "/v1/customers/" + id + "/etiquettes", `{"etiquettes":["VIP"]}`},
		{"sessions", http.MethodDelete, "/v1/customers/" + id + "/sessions", ""},
	}
	for _, c := range cas {
		r := appel(t, mux, c.methode, c.chemin, c.corps)
		if r.Code != http.StatusConflict {
			t.Errorf("%s sur une fiche anonymisée: %d, attendu 409 (%s)", c.nom, r.Code, r.Body.String())
		}
	}

	// Et la fiche n'a rien gagné au passage.
	detail := fiche(t, appel(t, mux, http.MethodGet, "/v1/customers/"+id, ""))
	if len(detail.Notes) != 0 || len(detail.Tags) != 0 {
		t.Fatalf("la fiche anonymisée porte %d note(s) et %d étiquette(s)", len(detail.Notes), len(detail.Tags))
	}
}
