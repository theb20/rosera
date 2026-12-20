package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
)

func TestDashboardHandlerAggregatesPeriodMetricsAndOperationalAlerts(t *testing.T) {
	testAdminAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	today := time.Now().UTC().Truncate(24 * time.Hour)
	currentFrom := today.AddDate(0, 0, -2)
	currentTo := today.AddDate(0, 0, 1)
	previousFrom := currentFrom.AddDate(0, 0, -3)

	insertOrder := func(id, number, status, currency, email string, total int64, placedAt time.Time) {
		t.Helper()
		snapshot, err := json.Marshal(map[string]string{"email": email})
		if err != nil {
			t.Fatal(err)
		}
		_, err = db.Exec(`INSERT INTO orders
			(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
			VALUES(?,?,?,?,?,?,?,'{}',?)`,
			id, number, status, currency, total, total, string(snapshot), placedAt.UTC().Format(time.RFC3339Nano))
		if err != nil {
			t.Fatal(err)
		}
	}

	insertOrder("old-pending", "RO-OLD", "en-attente", "XOF", "alice@example.test", 30000, currentFrom.Add(time.Hour))
	insertOrder("ordered", "RO-ORDERED", "livree", "XOF", "alice@example.test", 60000, today.Add(-12*time.Hour))
	insertOrder("eur", "RO-EUR", "confirmee", "EUR", "bob@example.test", 5000, today.Add(time.Hour))
	insertOrder("recent-pending", "RO-RECENT", "en-attente", "XOF", "eve@example.test", 10000, time.Now().UTC().Add(-23*time.Hour))
	insertOrder("cancelled", "RO-CANCELLED", "annulee", "XOF", "cancel@example.test", 80000, today)
	insertOrder("previous", "RO-PREVIOUS", "livree", "XOF", "alice@example.test", 20000, previousFrom.Add(24*time.Hour))

	for _, payment := range []struct {
		id, orderID, kind, status, currency string
		amount                              int64
		createdAt                           time.Time
	}{
		{"paid-xof", "ordered", "encaissement", "paid", "XOF", 15000, today.Add(-12 * time.Hour)},
		{"refund-xof", "ordered", "remboursement", "refunded", "XOF", 3000, today.Add(-11 * time.Hour)},
		{"pending-xof", "ordered", "encaissement", "pending", "XOF", 20000, today.Add(-10 * time.Hour)},
		{"paid-eur", "eur", "encaissement", "paid", "EUR", 5000, today.Add(time.Hour)},
		{"previous-paid", "previous", "encaissement", "paid", "XOF", 4000, previousFrom.Add(24 * time.Hour)},
	} {
		_, err := db.Exec(`INSERT INTO payments
			(id,order_id,provider,status,amount,currency,payload_json,created_at,kind)
			VALUES(?,?,'manual',?,?,?,'{}',?,?)`,
			payment.id, payment.orderID, payment.status, payment.amount, payment.currency,
			payment.createdAt.UTC().Format(time.RFC3339Nano), payment.kind)
		if err != nil {
			t.Fatal(err)
		}
	}

	for _, product := range []struct {
		id, name string
		stock    any
		active   int
	}{
		{"out", "Rupture", 0, 1},
		{"low", "Stock bas", 5, 1},
		{"ok", "Stock normal", 20, 1},
		{"unknown", "Stock inconnu", nil, 1},
		{"inactive", "Inactif", 0, 0},
		{"variants", "Variantes", nil, 1},
	} {
		_, err := db.Exec(`INSERT INTO products(id,name,price,stock,active,payload_json)
			VALUES(?,?,100,?,?, '{}')`, product.id, product.name, product.stock, product.active)
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, variant := range []struct {
		id, label string
		stock     any
	}{
		{"variant-1", "Petit", 2},
		{"variant-2", "Grand", 3},
	} {
		_, err := db.Exec(`INSERT INTO product_variants(id,product_id,label,price,stock,payload_json)
			VALUES(?,?,?,100,?,'{}')`, variant.id, "variants", variant.label, variant.stock)
		if err != nil {
			t.Fatal(err)
		}
	}

	old := time.Now().UTC().Add(-30 * time.Hour).Format(time.RFC3339Nano)
	if _, err := db.Exec(`INSERT INTO carts(cart_id,items_json,status,created_at,updated_at)
		VALUES('abandoned','[{"productId":"out","qty":1}]','active',?,?)`, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO carts(cart_id,items_json,status,created_at,updated_at)
		VALUES('empty','[]','active',?,?)`, old, old); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO product_reviews
		(id,product_id,order_id,customer_email,author_name,rating,title,body,status,created_at,updated_at)
		VALUES('review-1','out','ordered','alice@example.test','Alice',5,'Très bien','Un avis vérifié et utile.','pending',?,?)`,
		time.Now().UTC().Format(time.RFC3339Nano), time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}

	query := fmt.Sprintf(
		"/v1/admin/dashboard?from=%s&to=%s&previousFrom=%s&previousTo=%s",
		currentFrom.Format("2006-01-02"), currentTo.Format("2006-01-02"),
		previousFrom.Format("2006-01-02"), currentFrom.Format("2006-01-02"),
	)
	handler := dashboardHandler(db)

	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, query, nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized status=%d, want %d", unauthorized.Code, http.StatusUnauthorized)
	}

	request := httptest.NewRequest(http.MethodGet, query, nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("dashboard status=%d body=%s", response.Code, response.Body.String())
	}

	var result dashboardResponse
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Current.OrderCount != 4 || result.Current.NewCustomers != 2 || result.Current.ReturningCustomers != 1 {
		t.Errorf("current counts = orders:%d new:%d returning:%d; want 4, 2, 1",
			result.Current.OrderCount, result.Current.NewCustomers, result.Current.ReturningCustomers)
	}
	assertDashboardMoney(t, result.Current.AmountOrdered, "XOF", 100000)
	assertDashboardMoney(t, result.Current.AmountOrdered, "EUR", 5000)
	assertDashboardMoney(t, result.Current.AverageOrder, "XOF", 33333)
	assertDashboardMoney(t, result.Current.PaidNet, "XOF", 12000)
	assertDashboardMoney(t, result.Current.PaidNet, "EUR", 5000)
	if result.Previous.OrderCount != 1 || result.Previous.NewCustomers != 1 {
		t.Errorf("previous metrics = %+v; want one new customer and one order", result.Previous)
	}
	assertDashboardMoney(t, result.Previous.PaidNet, "XOF", 4000)

	if result.TrackedProducts != 4 || result.OutOfStockCount != 1 || result.LowStockCount != 2 {
		t.Errorf("stock counters = tracked:%d out:%d low:%d; want 4, 1, 2",
			result.TrackedProducts, result.OutOfStockCount, result.LowStockCount)
	}
	if result.AbandonedCartCount != 1 || result.OldPendingCount != 1 {
		t.Errorf("alert counts = carts:%d old orders:%d; want 1 and 1",
			result.AbandonedCartCount, result.OldPendingCount)
	}
	if len(result.RecentReviews) != 1 || result.RecentReviews[0].ID != "review-1" {
		t.Errorf("recent reviews = %+v; want review-1", result.RecentReviews)
	}
	if len(result.Series) != 3 || result.Series[0].OrderCount != 1 {
		t.Errorf("series = %+v; want three days and one order on the first day", result.Series)
	}
}

func TestDashboardHandlerRejectsInvalidPeriodAndNonGetMethods(t *testing.T) {
	testAdminAuth(t)
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	handler := dashboardHandler(db)

	request := httptest.NewRequest(http.MethodGet,
		"/v1/admin/dashboard?from=2026-01-02&to=2026-01-03&previousFrom=2025-12-31&previousTo=2026-01-03",
		nil)
	request.Header.Set("Authorization", "Bearer valid-test-token")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("overlapping comparison status=%d, want %d", response.Code, http.StatusBadRequest)
	}

	monthRequest := httptest.NewRequest(http.MethodGet,
		"/v1/admin/dashboard?from=2026-03-01&to=2026-03-21&previousFrom=2026-02-01&previousTo=2026-02-21",
		nil)
	monthRequest.Header.Set("Authorization", "Bearer valid-test-token")
	monthResponse := httptest.NewRecorder()
	handler.ServeHTTP(monthResponse, monthRequest)
	if monthResponse.Code != http.StatusOK {
		t.Fatalf("month-to-date comparison status=%d body=%s, want %d",
			monthResponse.Code, monthResponse.Body.String(), http.StatusOK)
	}

	methodRequest := httptest.NewRequest(http.MethodPost, "/v1/admin/dashboard", nil)
	methodRequest.Header.Set("Authorization", "Bearer valid-test-token")
	methodResponse := httptest.NewRecorder()
	handler.ServeHTTP(methodResponse, methodRequest)
	if methodResponse.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST status=%d, want %d", methodResponse.Code, http.StatusMethodNotAllowed)
	}
}

func TestDashboardRequiresAdminSession(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/auth/me" || r.Method != http.MethodGet {
			t.Errorf("auth request = %s %s, want GET /v1/auth/me", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer non-admin-token" {
			t.Errorf("auth token = %q, want non-admin token", r.Header.Get("Authorization"))
		}
		w.WriteHeader(http.StatusForbidden)
	}))
	defer auth.Close()
	t.Setenv("AUTH_URL", auth.URL)

	handler := dashboardHandler(db)
	path := "/v1/admin/dashboard?from=2026-03-01&to=2026-03-02&previousFrom=2026-02-28&previousTo=2026-03-01"

	unauthenticated := httptest.NewRecorder()
	handler.ServeHTTP(unauthenticated, httptest.NewRequest(http.MethodGet, path, nil))
	if unauthenticated.Code != http.StatusUnauthorized {
		t.Fatalf("no-token status=%d, want %d", unauthenticated.Code, http.StatusUnauthorized)
	}

	forbidden := httptest.NewRequest(http.MethodGet, path, nil)
	forbidden.Header.Set("Authorization", "Bearer non-admin-token")
	forbiddenResponse := httptest.NewRecorder()
	handler.ServeHTTP(forbiddenResponse, forbidden)
	if forbiddenResponse.Code != http.StatusUnauthorized {
		t.Fatalf("non-admin status=%d, want %d", forbiddenResponse.Code, http.StatusUnauthorized)
	}
}

func assertDashboardMoney(t *testing.T, amounts []dashboardMoney, currency string, expected int64) {
	t.Helper()
	for _, amount := range amounts {
		if amount.Currency == currency {
			if amount.Amount != expected {
				t.Errorf("%s amount=%d, want %d", currency, amount.Amount, expected)
			}
			return
		}
	}
	t.Errorf("currency %s missing from %+v", currency, amounts)
}
