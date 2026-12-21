package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
	"github.com/theb20/rosera/backend/internal/turnstile"
)

// setupOrderAPI monte l'API des commandes. La passerelle de paiement est
// facultative: les tests qui ne parlent pas d'argent en ligne n'en passent
// pas, et les routes correspondantes répondent alors « indisponible ».
func setupOrderAPI(t *testing.T, passerelles ...passerelle) (*database.DB, http.Handler) {
	t.Helper()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer admin-test-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"email":"admin","role":"proprietaire","permissions":null}`))
	}))
	t.Cleanup(auth.Close)
	t.Setenv("AUTH_URL", auth.URL)

	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(`INSERT INTO brands(id,name) VALUES('brand-id','Brand name')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO products(id,name,brand_id,price,stock,payload_json)
		VALUES('product-id','Product name','brand-id',10000,5,'{"engravable":true,"stock":5,"variants":[{"id":"50ml","label":"50 ml","price":6000,"stock":4}]}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO product_variants(id,product_id,label,price,stock,payload_json)
		VALUES('50ml','product-id','50 ml',6000,4,'{"id":"50ml","stock":4}')`); err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/orders", orderCollection(db))
	mux.Handle("/v1/orders/track", orderTracking(db, &orderLookupLimiter{requests: make(map[string]lookupWindow)}))
	var pass passerelle
	if len(passerelles) > 0 {
		pass = passerelles[0]
	}
	if pass != nil {
		mux.HandleFunc("/v1/orders/paiements/geniuspay", recevoirRappelGeniusPay(db, pass))
		mux.HandleFunc("/v1/orders/paiements/status", etatPaiementEnLigne(pass))
		mux.HandleFunc("/v1/orders/paiements/intentions", tentativesPaiement(db))
		mux.HandleFunc("/v1/orders/paiements/rappels", rappelsPaiement(db))
		mux.HandleFunc("/v1/orders/paiements/reconciliation", func(w http.ResponseWriter, r *http.Request) {
			if !httpx.Method(w, r, http.MethodPost) {
				return
			}
			if !requireAdmin(w, r) {
				return
			}
			reconcilierPaiements(db, pass, w, r)
		})
	}
	mux.HandleFunc("/v1/orders/", orderResource(db, pass))
	return db, turnstile.WithVerifier(mux, turnstile.VerifierFunc(func(context.Context, string, string, string) error {
		return nil
	}))
}

func validOrderRequest() string {
	return `{
		"cartId":"00000000-0000-4000-8000-000000000001",
		"contact":{"firstName":"Awa","lastName":"Kone","email":"awa@example.test","phone":"+2250700000000"},
		"shippingAddress":{"address":"Rue 1","city":"Abidjan"},
		"shippingMethod":{"id":"standard-abidjan","label":"Livraison standard"},
		"paymentMethod":{"id":"orange-money","label":"Orange Money"},
		"items":[{"productId":"product-id","qty":2,"variantId":"50ml","unitPrice":1}],
		"totals":{"subtotal":2,"total":2}
	}`
}

func TestGuestOrderLookupVerifiesContactAndRedactsPrivateData(t *testing.T) {
	_, mux := setupOrderAPI(t)
	create := httptest.NewRecorder()
	mux.ServeHTTP(create, httptest.NewRequest(http.MethodPost, ordersPath, strings.NewReader(validOrderRequest())))
	if create.Code != http.StatusCreated {
		t.Fatalf("create order status=%d body=%s", create.Code, create.Body.String())
	}
	var response OrderResponse
	if err := json.Unmarshal(create.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}

	lookup := func(contact string) *httptest.ResponseRecorder {
		t.Helper()
		body, err := json.Marshal(orderLookupRequest{Number: strings.ToLower(response.Order.Number), Contact: contact})
		if err != nil {
			t.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, ordersPath+"/track", strings.NewReader(string(body))))
		return recorder
	}
	if mismatch := lookup("other@example.test"); mismatch.Code != http.StatusNotFound {
		t.Fatalf("mismatched contact status=%d body=%s", mismatch.Code, mismatch.Body.String())
	}
	if byEmail := lookup("AWA@example.test"); byEmail.Code != http.StatusOK {
		t.Fatalf("email lookup status=%d body=%s", byEmail.Code, byEmail.Body.String())
	}
	byPhone := lookup("+225 07 00 00 00 00")
	if byPhone.Code != http.StatusOK {
		t.Fatalf("phone lookup status=%d body=%s", byPhone.Code, byPhone.Body.String())
	}
	var tracked Order
	if err := json.Unmarshal(byPhone.Body.Bytes(), &tracked); err != nil {
		t.Fatal(err)
	}
	if tracked.Number != response.Order.Number || len(tracked.Items) != 1 || tracked.Contact.Email != "" ||
		tracked.Contact.Phone != "" || tracked.ShippingAddress != nil || tracked.PaymentMethod != nil {
		t.Fatalf("tracking response contains incorrect or private data: %s", byPhone.Body.String())
	}
	if strings.Contains(byPhone.Body.String(), "awa@example.test") || strings.Contains(byPhone.Body.String(), "Rue 1") {
		t.Fatalf("tracking response leaked contact or address: %s", byPhone.Body.String())
	}
	if invalid := lookup("not an email or phone"); invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid contact status=%d body=%s", invalid.Code, invalid.Body.String())
	}
}

func TestOrderLookupLimiterBoundsAttemptsAndExpiresWindow(t *testing.T) {
	limiter := &orderLookupLimiter{requests: make(map[string]lookupWindow)}
	now := time.Date(2026, time.December, 15, 8, 0, 0, 0, time.UTC)
	for attempt := 0; attempt < maxOrderLookupCount; attempt++ {
		if !limiter.allow("192.0.2.1", now) {
			t.Fatalf("lookup attempt %d was unexpectedly blocked", attempt+1)
		}
	}
	if limiter.allow("192.0.2.1", now) {
		t.Fatal("lookup beyond the configured limit was allowed")
	}
	if !limiter.allow("192.0.2.1", now.Add(orderLookupWindow)) {
		t.Fatal("lookup was still blocked after the rate-limit window")
	}
}

func TestLookupClientIPTrustsForwardedAddressOnlyFromPrivateProxy(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, ordersPath+"/track", nil)
	request.RemoteAddr = "10.0.0.5:8083"
	request.Header.Set("X-Forwarded-For", "203.0.113.8, 10.0.0.1")
	if got := lookupClientIP(request); got != "203.0.113.8" {
		t.Fatalf("private proxy client IP = %q, want forwarded client IP", got)
	}

	request.RemoteAddr = "203.0.113.9:8083"
	if got := lookupClientIP(request); got != "203.0.113.9" {
		t.Fatalf("external peer client IP = %q, must ignore spoofed forwarded header", got)
	}
}

func TestCustomerCanRequestReturnWithOrderTokenAfterDelivery(t *testing.T) {
	db, mux := setupOrderAPI(t)
	for _, order := range []struct {
		id     string
		number string
		status string
		token  string
	}{
		{"delivered-order", "RO-20261215-ABCD", "livree", "delivered-secret"},
		{"pending-order", "RO-20261215-EFGH", "en-attente", "pending-secret"},
	} {
		_, err := db.Exec(`INSERT INTO orders
			(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at,lookup_token_hash)
			VALUES(?,?,?,'XOF',10000,10000,'{}','{}','2026-12-15T00:00:00Z',?)`,
			order.id, order.number, order.status, tokenHash(order.token))
		if err != nil {
			t.Fatal(err)
		}
	}

	request := func(number, token, body string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, ordersPath+"/"+number+"/returns", strings.NewReader(body))
		if token != "" {
			req.Header.Set("X-Order-Access-Token", token)
		}
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, req)
		return response
	}
	body := `{"reason":"produit-endommage","message":"Le flacon est arrivé cassé."}`
	if response := request("RO-20261215-ABCD", "", body); response.Code != http.StatusUnauthorized {
		t.Fatalf("return without order token status=%d, want %d", response.Code, http.StatusUnauthorized)
	}
	if response := request("RO-20261215-EFGH", "pending-secret", body); response.Code != http.StatusConflict {
		t.Fatalf("return before delivery status=%d, want %d", response.Code, http.StatusConflict)
	}
	if response := request("RO-20261215-ABCD", "delivered-secret", `{"reason":"invented"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("unsupported return reason status=%d, want %d", response.Code, http.StatusBadRequest)
	}

	created := request("RO-20261215-ABCD", "delivered-secret", body)
	if created.Code != http.StatusCreated {
		t.Fatalf("return request status=%d body=%s", created.Code, created.Body.String())
	}
	var result struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.ID == "" || result.Status != "nouveau" {
		t.Fatalf("unexpected return request response: %s", created.Body.String())
	}
	var records, audits, notifications int
	if err := db.QueryRow(`SELECT count(*) FROM operations_records WHERE resource='returns' AND id=? AND json_extract(data_json,'$.orderNumber')='RO-20261215-ABCD'`, result.ID).Scan(&records); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM audit_events WHERE action='return-requested' AND resource_id=?`, result.ID).Scan(&audits); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM notifications WHERE channel='interne' AND data_json LIKE '%RO-20261215-ABCD%'`).Scan(&notifications); err != nil {
		t.Fatal(err)
	}
	if records != 1 || audits != 1 || notifications != 1 {
		t.Fatalf("return side effects: records=%d audits=%d notifications=%d", records, audits, notifications)
	}
	if duplicate := request("RO-20261215-ABCD", "delivered-secret", body); duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate open return request status=%d, want %d", duplicate.Code, http.StatusConflict)
	}
}

func TestOrderConversionMarksCartInSameTransaction(t *testing.T) {
	db, mux := setupOrderAPI(t)
	cartID := "00000000-0000-4000-8000-000000000001"
	if _, err := db.Exec(`INSERT INTO carts(cart_id,items_json,status,created_at,updated_at)
		VALUES(?,'[{"productId":"product-id","qty":2}]','active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, cartID); err != nil {
		t.Fatal(err)
	}

	failedRequest := strings.Replace(validOrderRequest(), `"qty":2`, `"qty":5`, 1)
	failed := httptest.NewRecorder()
	mux.ServeHTTP(failed, httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(failedRequest)))
	if failed.Code != http.StatusConflict {
		t.Fatalf("insufficient-stock order status=%d body=%s", failed.Code, failed.Body.String())
	}
	var status string
	if err := db.QueryRow(`SELECT status FROM carts WHERE cart_id=?`, cartID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "active" {
		t.Fatalf("failed order changed cart status to %q", status)
	}

	created := httptest.NewRecorder()
	mux.ServeHTTP(created, httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(validOrderRequest())))
	if created.Code != http.StatusCreated {
		t.Fatalf("order creation status=%d body=%s", created.Code, created.Body.String())
	}
	var orderID string
	if err := db.QueryRow(`SELECT status,converted_order_id FROM carts WHERE cart_id=?`, cartID).Scan(&status, &orderID); err != nil {
		t.Fatal(err)
	}
	if status != "converted" || orderID == "" {
		t.Fatalf("order did not atomically convert cart: status=%q orderID=%q", status, orderID)
	}
}

func TestOrderCreationUsesDatabasePricesAndRequiresAdminToList(t *testing.T) {
	db, mux := setupOrderAPI(t)

	create := httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(validOrderRequest()))
	created := httptest.NewRecorder()
	mux.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", created.Code, created.Body.String())
	}

	var response OrderResponse
	if err := json.Unmarshal(created.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	order := response.Order
	if order.Number == "" || response.AccessToken == "" {
		t.Fatalf("order credentials missing: %s", created.Body.String())
	}
	if order.Status != "en-attente" || order.PricingStatus != "awaiting_confirmation" {
		t.Fatalf("unexpected order status: %+v", order)
	}
	if order.PaymentStatus != "not_configured" {
		t.Fatalf("unconfigured payment status was not explicit: %q", order.PaymentStatus)
	}
	if len(order.StatusHistory) != 1 || order.StatusHistory[0].To != "en-attente" {
		t.Fatalf("initial status history missing: %+v", order.StatusHistory)
	}
	if order.Totals.Subtotal != 12000 || order.Totals.Total != 12000 {
		t.Fatalf("server did not use the variant price: %+v", order.Totals)
	}
	if order.Items[0].UnitPrice != 6000 || order.Items[0].Brand != "Brand name" {
		t.Fatalf("server did not resolve catalog item: %+v", order.Items[0])
	}
	if len(order.Samples) != 0 {
		t.Fatalf("expected a non-nil empty sample list, got %#v", order.Samples)
	}

	var customerCount, orderCount, paymentCount, notificationCount int
	if err := db.QueryRow(`SELECT count(*) FROM customers WHERE email='awa@example.test'`).Scan(&customerCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM orders`).Scan(&orderCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM payments`).Scan(&paymentCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM notifications WHERE channel='interne'`).Scan(&notificationCount); err != nil {
		t.Fatal(err)
	}
	if customerCount != 1 || orderCount != 1 || paymentCount != 0 || notificationCount != 1 {
		t.Fatalf("expected shared customer, order, internal notification and no fabricated payment, got customers=%d orders=%d payments=%d notifications=%d",
			customerCount, orderCount, paymentCount, notificationCount)
	}

	unauthorizedList := httptest.NewRecorder()
	mux.ServeHTTP(unauthorizedList, httptest.NewRequest(http.MethodGet, "/v1/orders", nil))
	if unauthorizedList.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized list status = %d, want %d", unauthorizedList.Code, http.StatusUnauthorized)
	}
	adminList := httptest.NewRequest(http.MethodGet, "/v1/orders", nil)
	adminList.Header.Set("Authorization", "Bearer admin-test-token")
	adminResponse := httptest.NewRecorder()
	mux.ServeHTTP(adminResponse, adminList)
	if adminResponse.Code != http.StatusOK || !strings.Contains(adminResponse.Body.String(), order.Number) {
		t.Fatalf("admin order list failed: status=%d body=%s", adminResponse.Code, adminResponse.Body.String())
	}
	var listed struct {
		Items []Order `json:"items"`
	}
	if err := json.Unmarshal(adminResponse.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Items) != 1 || listed.Items[0].PaymentStatus != "not_configured" ||
		len(listed.Items[0].StatusHistory) != 1 {
		t.Fatalf("admin list omitted payment or status history: %+v", listed.Items)
	}

	unauthorizedRead := httptest.NewRecorder()
	mux.ServeHTTP(unauthorizedRead, httptest.NewRequest(http.MethodGet, "/v1/orders/"+order.Number, nil))
	if unauthorizedRead.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized order read status = %d, want %d", unauthorizedRead.Code, http.StatusUnauthorized)
	}
	customerRead := httptest.NewRequest(http.MethodGet, "/v1/orders/"+order.Number, nil)
	customerRead.Header.Set("X-Order-Access-Token", response.AccessToken)
	customerResponse := httptest.NewRecorder()
	mux.ServeHTTP(customerResponse, customerRead)
	if customerResponse.Code != http.StatusOK || !strings.Contains(customerResponse.Body.String(), order.Number) {
		t.Fatalf("customer order access failed: status=%d body=%s", customerResponse.Code, customerResponse.Body.String())
	}
	var customerOrder Order
	if err := json.Unmarshal(customerResponse.Body.Bytes(), &customerOrder); err != nil {
		t.Fatal(err)
	}
	if len(customerOrder.StatusHistory) != 1 || customerOrder.StatusHistory[0].Actor != "client" {
		t.Fatalf("customer order response omitted status history: %+v", customerOrder.StatusHistory)
	}
}

func TestOrderConfirmationReservesStockAndCancellationRestoresIt(t *testing.T) {
	db, mux := setupOrderAPI(t)
	create := httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(validOrderRequest()))
	created := httptest.NewRecorder()
	mux.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		t.Fatalf("create status = %d, response %s", created.Code, created.Body.String())
	}
	var response OrderResponse
	if err := json.Unmarshal(created.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}

	update := func(status string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodPatch, "/v1/orders/"+response.Order.Number,
			strings.NewReader(`{"status":"`+status+`"}`))
		req.Header.Set("Authorization", "Bearer admin-test-token")
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, req)
		return recorder
	}

	// Une commande se confirme en arrêtant son prix: c'est le même geste,
	// et une confirmation sans montant n'aurait rien à annoncer.
	if refus := update("confirmee"); refus.Code != http.StatusConflict {
		t.Fatalf("confirmer sans prix arrêté = %d, attendu 409 (%s)", refus.Code, refus.Body.String())
	}
	tarifer := httptest.NewRequest(http.MethodPost, "/v1/orders/"+response.Order.Number+"/tarification",
		strings.NewReader(`{"shipping":2000}`))
	tarifer.Header.Set("Authorization", "Bearer admin-test-token")
	tarife := httptest.NewRecorder()
	mux.ServeHTTP(tarife, tarifer)
	if tarife.Code != http.StatusOK {
		t.Fatalf("tarification = %d, response %s", tarife.Code, tarife.Body.String())
	}
	var productStock, variantStock int
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='product-id'`).Scan(&productStock); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT stock FROM product_variants WHERE product_id='product-id' AND id='50ml'`).Scan(&variantStock); err != nil {
		t.Fatal(err)
	}
	if productStock != 3 || variantStock != 2 {
		t.Fatalf("confirmed order did not reserve stock: product=%d variant=%d", productStock, variantStock)
	}

	cancelled := update("annulee")
	if cancelled.Code != http.StatusOK {
		t.Fatalf("cancel status = %d, response %s", cancelled.Code, cancelled.Body.String())
	}
	var cancelledOrder Order
	if err := json.Unmarshal(cancelled.Body.Bytes(), &cancelledOrder); err != nil {
		t.Fatal(err)
	}
	if cancelledOrder.Status != "annulee" || len(cancelledOrder.StatusHistory) != 3 {
		t.Fatalf("updated order response lacks status history: %+v", cancelledOrder)
	}
	if err := db.QueryRow(`SELECT stock FROM products WHERE id='product-id'`).Scan(&productStock); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT stock FROM product_variants WHERE product_id='product-id' AND id='50ml'`).Scan(&variantStock); err != nil {
		t.Fatal(err)
	}
	if productStock != 5 || variantStock != 4 {
		t.Fatalf("cancelled order did not restore stock: product=%d variant=%d", productStock, variantStock)
	}
	var historyCount int
	if err := db.QueryRow(`SELECT count(*) FROM order_status_history WHERE order_id=?`, response.Order.ID).Scan(&historyCount); err != nil {
		t.Fatal(err)
	}
	if historyCount != 3 {
		t.Fatalf("expected creation, confirmation and cancellation in history; got %d events", historyCount)
	}
	var notificationCount int
	if err := db.QueryRow(`SELECT count(*) FROM notifications WHERE channel='interne'`).Scan(&notificationCount); err != nil {
		t.Fatal(err)
	}
	if notificationCount != 3 {
		t.Fatalf("expected order-created and two status notifications; got %d", notificationCount)
	}
}

func TestOrderCreationRejectsUnconfiguredPromotionsAndInsufficientStock(t *testing.T) {
	_, mux := setupOrderAPI(t)
	promoRequest := strings.Replace(validOrderRequest(), `"totals":{"subtotal":2,"total":2}`, `"promo":"WELCOME"`, 1)
	promo := httptest.NewRecorder()
	mux.ServeHTTP(promo, httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(promoRequest)))
	if promo.Code != http.StatusUnprocessableEntity {
		t.Fatalf("unconfigured promotion status = %d, response %s", promo.Code, promo.Body.String())
	}

	stockRequest := strings.Replace(validOrderRequest(), `"qty":2`, `"qty":5`, 1)
	stock := httptest.NewRecorder()
	mux.ServeHTTP(stock, httptest.NewRequest(http.MethodPost, "/v1/orders", strings.NewReader(stockRequest)))
	if stock.Code != http.StatusConflict {
		t.Fatalf("insufficient variant stock status = %d, response %s", stock.Code, stock.Body.String())
	}
}
