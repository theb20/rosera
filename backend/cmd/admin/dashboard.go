package main

import (
	"fmt"
	"log"
	"net/http"
	"net/url"
	"sort"
	"time"

	"github.com/theb20/rosera/backend/internal/database"
	"github.com/theb20/rosera/backend/internal/httpx"
)

const dashboardStockThreshold = 5

type dashboardDateRange struct {
	from time.Time
	to   time.Time
}

type dashboardMoney struct {
	Currency string `json:"currency"`
	Amount   int64  `json:"amount"`
}

type dashboardMetrics struct {
	OrderCount         int64            `json:"orderCount"`
	AmountOrdered      []dashboardMoney `json:"amountOrdered"`
	AverageOrder       []dashboardMoney `json:"averageOrder"`
	PaidNet            []dashboardMoney `json:"paidNet"`
	NewCustomers       int64            `json:"newCustomers"`
	ReturningCustomers int64            `json:"returningCustomers"`
}

type dashboardDay struct {
	Date       string           `json:"date"`
	OrderCount int64            `json:"orderCount"`
	Amounts    []dashboardMoney `json:"amounts"`
}

type dashboardStockItem struct {
	ProductID string `json:"productId"`
	Name      string `json:"name"`
	Stock     int64  `json:"stock"`
}

type dashboardReview struct {
	ID          string `json:"id"`
	ProductID   string `json:"productId"`
	ProductName string `json:"productName"`
	Author      string `json:"author"`
	Rating      int    `json:"rating"`
	Title       string `json:"title"`
	Status      string `json:"status"`
	CreatedAt   string `json:"createdAt"`
}

type dashboardPendingOrder struct {
	Number   string `json:"number"`
	PlacedAt string `json:"placedAt"`
	Total    int64  `json:"total"`
	Currency string `json:"currency"`
}

type dashboardOrder struct {
	Number    string `json:"number"`
	FirstName string `json:"firstName"`
	LastName  string `json:"lastName"`
	PlacedAt  string `json:"placedAt"`
	Total     int64  `json:"total"`
	Currency  string `json:"currency"`
	Status    string `json:"status"`
}

type dashboardBestSeller struct {
	ProductID string `json:"productId"`
	Name      string `json:"name"`
	Quantity  int64  `json:"quantity"`
	Revenue   int64  `json:"revenue"`
	Currency  string `json:"currency"`
}

type dashboardResponse struct {
	Current            dashboardMetrics        `json:"current"`
	Previous           dashboardMetrics        `json:"previous"`
	Series             []dashboardDay          `json:"series"`
	StatusCounts       map[string]int64        `json:"statusCounts"`
	RecentOrders       []dashboardOrder        `json:"recentOrders"`
	BestSellers        []dashboardBestSeller   `json:"bestSellers"`
	TrackedProducts    int64                   `json:"trackedProducts"`
	OutOfStockCount    int64                   `json:"outOfStockCount"`
	LowStockCount      int64                   `json:"lowStockCount"`
	LowStock           []dashboardStockItem    `json:"lowStock"`
	AbandonedCartCount int64                   `json:"abandonedCartCount"`
	RecentReviews      []dashboardReview       `json:"recentReviews"`
	OldPendingCount    int64                   `json:"oldPendingCount"`
	OldPendingOrders   []dashboardPendingOrder `json:"oldPendingOrders"`
}

func dashboardHandler(db *database.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !httpx.Method(w, r, http.MethodGet) {
			return
		}
		if !requireAdmin(w, r) {
			return
		}

		current, previous, err := dashboardRanges(r.URL.Query())
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}

		result := dashboardResponse{
			Current:          emptyDashboardMetrics(),
			Previous:         emptyDashboardMetrics(),
			Series:           []dashboardDay{},
			StatusCounts:     make(map[string]int64),
			RecentOrders:     []dashboardOrder{},
			BestSellers:      []dashboardBestSeller{},
			LowStock:         []dashboardStockItem{},
			RecentReviews:    []dashboardReview{},
			OldPendingOrders: []dashboardPendingOrder{},
		}
		if err := fillDashboardMetrics(r, db, current, &result.Current); err != nil {
			log.Printf("load current dashboard metrics: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load dashboard metrics")
			return
		}
		if err := fillDashboardMetrics(r, db, previous, &result.Previous); err != nil {
			log.Printf("load previous dashboard metrics: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load dashboard comparison")
			return
		}
		if err := fillDashboardSeries(r, db, current, &result.Series); err != nil {
			log.Printf("load dashboard series: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load dashboard series")
			return
		}
		if err := fillDashboardOrders(r, db, &result); err != nil {
			log.Printf("load dashboard orders: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load dashboard orders")
			return
		}
		if err := fillDashboardStock(r, db, &result); err != nil {
			log.Printf("load dashboard stock alerts: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load stock alerts")
			return
		}
		if err := fillDashboardCarts(r, db, &result); err != nil {
			log.Printf("count dashboard abandoned carts: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load abandoned carts")
			return
		}
		if err := fillDashboardReviews(r, db, &result); err != nil {
			log.Printf("load dashboard recent reviews: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load recent reviews")
			return
		}
		if err := fillDashboardOldOrders(r, db, &result); err != nil {
			log.Printf("load dashboard pending orders: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "could not load pending order alerts")
			return
		}
		httpx.JSON(w, http.StatusOK, result)
	}
}

func dashboardRanges(query url.Values) (dashboardDateRange, dashboardDateRange, error) {
	current, err := dashboardDateRangeFromQuery(query.Get("from"), query.Get("to"))
	if err != nil {
		return dashboardDateRange{}, dashboardDateRange{}, fmt.Errorf("from and to must be valid ISO dates")
	}
	previous, err := dashboardDateRangeFromQuery(query.Get("previousFrom"), query.Get("previousTo"))
	if err != nil {
		return dashboardDateRange{}, dashboardDateRange{}, fmt.Errorf("previousFrom and previousTo must be valid ISO dates")
	}
	if previous.to.After(current.from) {
		return dashboardDateRange{}, dashboardDateRange{}, fmt.Errorf("comparison period must not overlap the selected period")
	}
	return current, previous, nil
}

func dashboardDateRangeFromQuery(fromValue, toValue string) (dashboardDateRange, error) {
	from, err := parseDashboardDate(fromValue)
	if err != nil {
		return dashboardDateRange{}, err
	}
	to, err := parseDashboardDate(toValue)
	if err != nil || !to.After(from) || to.Sub(from) > 366*24*time.Hour {
		return dashboardDateRange{}, fmt.Errorf("date range must be between 1 and 366 days")
	}
	return dashboardDateRange{from: from, to: to}, nil
}

func parseDashboardDate(value string) (time.Time, error) {
	parsed, err := time.Parse("2006-01-02", value)
	if err != nil || parsed.Format("2006-01-02") != value {
		return time.Time{}, fmt.Errorf("invalid dashboard date")
	}
	return parsed.UTC(), nil
}

func emptyDashboardMetrics() dashboardMetrics {
	return dashboardMetrics{
		AmountOrdered: []dashboardMoney{},
		AverageOrder:  []dashboardMoney{},
		PaidNet:       []dashboardMoney{},
	}
}

func fillDashboardMetrics(r *http.Request, db *database.DB, period dashboardDateRange, metrics *dashboardMetrics) error {
	rows, err := db.QueryContext(r.Context(), `SELECT currency,count(*),COALESCE(sum(total),0)
		FROM orders
		WHERE status<>'annulee' AND substr(placed_at,1,10)>=? AND substr(placed_at,1,10)<?
		GROUP BY currency ORDER BY currency`, dateKey(period.from), dateKey(period.to))
	if err != nil {
		return err
	}
	for rows.Next() {
		var currency string
		var count, amount int64
		if err := rows.Scan(&currency, &count, &amount); err != nil {
			rows.Close()
			return err
		}
		metrics.OrderCount += count
		metrics.AmountOrdered = append(metrics.AmountOrdered, dashboardMoney{Currency: currency, Amount: amount})
		if count > 0 {
			average := amount / count
			if amount%count >= (count+1)/2 {
				average++
			}
			metrics.AverageOrder = append(metrics.AverageOrder, dashboardMoney{
				Currency: currency,
				Amount:   average,
			})
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}

	rows, err = db.QueryContext(r.Context(), `SELECT currency,
		COALESCE(sum(CASE
			WHEN kind='encaissement' AND status='paid' THEN amount
			WHEN kind='remboursement' THEN -amount
			ELSE 0
		END),0)
		FROM payments
		WHERE substr(created_at,1,10)>=? AND substr(created_at,1,10)<?
		GROUP BY currency ORDER BY currency`, dateKey(period.from), dateKey(period.to))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var amount dashboardMoney
		if err := rows.Scan(&amount.Currency, &amount.Amount); err != nil {
			return err
		}
		metrics.PaidNet = append(metrics.PaidNet, amount)
	}
	if err := rows.Err(); err != nil {
		return err
	}

	query := `WITH eligible AS (
		SELECT id,customer_id,customer_snapshot,placed_at,
			CASE
				WHEN trim(COALESCE(json_extract(customer_snapshot,'$.email'),''))<>''
					THEN 'email:'||lower(trim(json_extract(customer_snapshot,'$.email')))
				WHEN COALESCE(customer_id,'')<>'' THEN 'id:'||customer_id
				ELSE 'order:'||id
			END AS customer_key
		FROM orders WHERE status<>'annulee'
	), active AS (
		SELECT DISTINCT customer_key FROM eligible
		WHERE substr(placed_at,1,10)>=? AND substr(placed_at,1,10)<?
	)
	SELECT count(*),
		COALESCE(sum(CASE WHEN EXISTS (
			SELECT 1 FROM eligible prior
			WHERE prior.customer_key=active.customer_key AND substr(prior.placed_at,1,10)<?
		) THEN 1 ELSE 0 END),0)
	FROM active`
	var activeCustomers, returningCustomers int64
	if err := db.QueryRowContext(r.Context(), query,
		dateKey(period.from), dateKey(period.to), dateKey(period.from),
	).Scan(&activeCustomers, &returningCustomers); err != nil {
		return err
	}
	metrics.ReturningCustomers = returningCustomers
	metrics.NewCustomers = activeCustomers - returningCustomers
	return nil
}

func fillDashboardSeries(r *http.Request, db *database.DB, period dashboardDateRange, series *[]dashboardDay) error {
	type dailyAmounts struct {
		count   int64
		amounts map[string]int64
	}
	byDay := make(map[string]*dailyAmounts)
	rows, err := db.QueryContext(r.Context(), `SELECT substr(placed_at,1,10),currency,count(*),COALESCE(sum(total),0)
		FROM orders
		WHERE status<>'annulee' AND substr(placed_at,1,10)>=? AND substr(placed_at,1,10)<?
		GROUP BY substr(placed_at,1,10),currency`, dateKey(period.from), dateKey(period.to))
	if err != nil {
		return err
	}
	for rows.Next() {
		var day, currency string
		var count, amount int64
		if err := rows.Scan(&day, &currency, &count, &amount); err != nil {
			rows.Close()
			return err
		}
		if byDay[day] == nil {
			byDay[day] = &dailyAmounts{amounts: make(map[string]int64)}
		}
		byDay[day].count += count
		byDay[day].amounts[currency] += amount
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	if err := rows.Close(); err != nil {
		return err
	}

	for day := period.from; day.Before(period.to); day = day.AddDate(0, 0, 1) {
		key := dateKey(day)
		point := dashboardDay{Date: key, Amounts: []dashboardMoney{}}
		if totals := byDay[key]; totals != nil {
			point.OrderCount = totals.count
			for currency, amount := range totals.amounts {
				point.Amounts = append(point.Amounts, dashboardMoney{Currency: currency, Amount: amount})
			}
			sort.Slice(point.Amounts, func(i, j int) bool {
				return point.Amounts[i].Currency < point.Amounts[j].Currency
			})
		}
		*series = append(*series, point)
	}
	return nil
}

func fillDashboardOrders(r *http.Request, db *database.DB, result *dashboardResponse) error {
	statusRows, err := db.QueryContext(r.Context(), `SELECT status,count(*) FROM orders GROUP BY status`)
	if err != nil {
		return err
	}
	for statusRows.Next() {
		var status string
		var count int64
		if err := statusRows.Scan(&status, &count); err != nil {
			statusRows.Close()
			return err
		}
		result.StatusCounts[status] = count
	}
	if err := statusRows.Err(); err != nil {
		statusRows.Close()
		return err
	}
	if err := statusRows.Close(); err != nil {
		return err
	}

	recentRows, err := db.QueryContext(r.Context(), `SELECT number,
		COALESCE(json_extract(customer_snapshot,'$.firstName'),''),
		COALESCE(json_extract(customer_snapshot,'$.lastName'),''),
		placed_at,total,currency,status
		FROM orders ORDER BY placed_at DESC,number DESC LIMIT 6`)
	if err != nil {
		return err
	}
	for recentRows.Next() {
		var order dashboardOrder
		if err := recentRows.Scan(&order.Number, &order.FirstName, &order.LastName,
			&order.PlacedAt, &order.Total, &order.Currency, &order.Status); err != nil {
			recentRows.Close()
			return err
		}
		result.RecentOrders = append(result.RecentOrders, order)
	}
	if err := recentRows.Err(); err != nil {
		recentRows.Close()
		return err
	}
	if err := recentRows.Close(); err != nil {
		return err
	}

	bestSellerRows, err := db.QueryContext(r.Context(), `SELECT i.product_id,i.product_name,
		sum(i.quantity),sum(i.quantity*i.unit_price),o.currency
		FROM order_items i JOIN orders o ON o.id=i.order_id
		WHERE o.status<>'annulee' AND o.pricing_status='confirmed'
			AND json_extract(o.payload_json,'$.paymentStatus')='paid'
		GROUP BY i.product_id,i.product_name,o.currency
		ORDER BY sum(i.quantity) DESC,i.product_name,i.product_id LIMIT 5`)
	if err != nil {
		return err
	}
	defer bestSellerRows.Close()
	for bestSellerRows.Next() {
		var product dashboardBestSeller
		if err := bestSellerRows.Scan(&product.ProductID, &product.Name,
			&product.Quantity, &product.Revenue, &product.Currency); err != nil {
			return err
		}
		result.BestSellers = append(result.BestSellers, product)
	}
	return bestSellerRows.Err()
}

func fillDashboardStock(r *http.Request, db *database.DB, result *dashboardResponse) error {
	const knownStock = `WITH variants AS (
		SELECT product_id,count(*) AS variant_count,count(stock) AS known_count,sum(stock) AS variant_stock
		FROM product_variants GROUP BY product_id
	), stock AS (
		SELECT p.id,p.name,
			CASE
				WHEN p.stock IS NOT NULL THEN p.stock
				WHEN variants.variant_count>0 AND variants.known_count=variants.variant_count THEN variants.variant_stock
				ELSE NULL
			END AS quantity
		FROM products p LEFT JOIN variants ON variants.product_id=p.id
		WHERE p.active=1
	)`
	if err := db.QueryRowContext(r.Context(), knownStock+`
		SELECT count(*),
			COALESCE(sum(CASE WHEN quantity=0 THEN 1 ELSE 0 END),0),
			COALESCE(sum(CASE WHEN quantity>0 AND quantity<=? THEN 1 ELSE 0 END),0)
		FROM stock WHERE quantity IS NOT NULL`, dashboardStockThreshold,
	).Scan(&result.TrackedProducts, &result.OutOfStockCount, &result.LowStockCount); err != nil {
		return err
	}

	rows, err := db.QueryContext(r.Context(), knownStock+`
		SELECT id,name,quantity FROM stock
		WHERE quantity IS NOT NULL AND quantity<=?
		ORDER BY quantity,id LIMIT 8`, dashboardStockThreshold)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var item dashboardStockItem
		if err := rows.Scan(&item.ProductID, &item.Name, &item.Stock); err != nil {
			return err
		}
		result.LowStock = append(result.LowStock, item)
	}
	return rows.Err()
}

func fillDashboardCarts(r *http.Request, db *database.DB, result *dashboardResponse) error {
	return db.QueryRowContext(r.Context(), `SELECT count(*) FROM carts
		WHERE status='active' AND json_array_length(items_json)>0
		AND datetime(updated_at)<=datetime('now','-24 hours')`).Scan(&result.AbandonedCartCount)
}

func fillDashboardReviews(r *http.Request, db *database.DB, result *dashboardResponse) error {
	rows, err := db.QueryContext(r.Context(), `SELECT r.id,r.product_id,COALESCE(p.name,''),
		r.author_name,r.rating,r.title,r.status,r.created_at
		FROM product_reviews r LEFT JOIN products p ON p.id=r.product_id
		ORDER BY r.created_at DESC,r.id DESC LIMIT 6`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var review dashboardReview
		if err := rows.Scan(&review.ID, &review.ProductID, &review.ProductName,
			&review.Author, &review.Rating, &review.Title, &review.Status, &review.CreatedAt); err != nil {
			return err
		}
		result.RecentReviews = append(result.RecentReviews, review)
	}
	return rows.Err()
}

func fillDashboardOldOrders(r *http.Request, db *database.DB, result *dashboardResponse) error {
	filter := `status='en-attente' AND datetime(placed_at)<=datetime('now','-24 hours')`
	if err := db.QueryRowContext(r.Context(), `SELECT count(*) FROM orders WHERE `+filter).
		Scan(&result.OldPendingCount); err != nil {
		return err
	}
	rows, err := db.QueryContext(r.Context(), `SELECT number,placed_at,total,currency
		FROM orders WHERE `+filter+` ORDER BY placed_at ASC,number LIMIT 5`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var order dashboardPendingOrder
		if err := rows.Scan(&order.Number, &order.PlacedAt, &order.Total, &order.Currency); err != nil {
			return err
		}
		result.OldPendingOrders = append(result.OldPendingOrders, order)
	}
	return rows.Err()
}

func dateKey(value time.Time) string {
	return value.UTC().Format("2006-01-02")
}
