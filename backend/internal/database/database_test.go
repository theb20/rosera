package database

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestOpenAppliesRelationalSchema(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, table := range []string{"products", "brands", "categories", "customers", "customer_auth_identities", "orders", "order_items", "payments", "stock_movements", "order_status_history", "audit_events", "operations_records", "admin_sessions", "notifications", "expenses", "site_content", "carts", "email_templates", "email_template_versions", "canva_oauth_states", "canva_connections"} {
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != 1 {
			t.Errorf("table %q not created", table)
		}
	}

	var migrations int
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=1`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 1 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=6`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 6 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=7`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 7 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=8`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 8 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=9`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 9 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=10`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 10 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=20`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 20 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=21`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 21 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=22`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 22 to be recorded, got %d", migrations)
	}
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=23`).Scan(&migrations); err != nil {
		t.Fatal(err)
	}
	if migrations != 1 {
		t.Fatalf("expected migration 23 to be recorded, got %d", migrations)
	}
	var publishedVersion int
	if err := db.QueryRow(`SELECT published_version FROM email_templates LIMIT 1`).Scan(&publishedVersion); err != sql.ErrNoRows {
		t.Fatalf("unexpected email template row: value=%d error=%v", publishedVersion, err)
	}
}

func TestProductConstraintsRejectNegativeStock(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	_, err = db.Exec(`INSERT INTO products(id,name,price,stock,payload_json) VALUES('p1','Product',100,-1,'{}')`)
	if err == nil {
		t.Fatal("negative stock unexpectedly accepted")
	}
}

func TestVariantIDsAreScopedToTheirProductAndOrderSchemaMigrates(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "rosera.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	for _, id := range []string{"p1", "p2"} {
		if _, err := db.Exec(`INSERT INTO products(id,name,price,payload_json) VALUES(?,?,?,?)`, id, id, 100, `{"id":"`+id+`"}`); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO product_variants(id,product_id,label,price,payload_json) VALUES('50ml',?,'50 ml',100,'{}')`, id); err != nil {
			t.Fatalf("same variant id should be valid for product %s: %v", id, err)
		}
	}

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for _, column := range []struct {
		table string
		name  string
	}{
		{table: "orders", name: "pricing_status"},
		{table: "orders", name: "stock_reserved"},
		{table: "orders", name: "lookup_token_hash"},
		{table: "stock_movements", name: "variant_id"},
		{table: "stock_movements", name: "unit_cost"},
		{table: "stock_movements", name: "currency"},
	} {
		has, err := hasColumn(context.Background(), tx, column.table, column.name)
		if err != nil {
			t.Fatal(err)
		}
		if !has {
			t.Errorf("expected migrated column %s.%s", column.table, column.name)
		}
	}

	var migration int
	if err := tx.QueryRow(`SELECT count(*) FROM schema_migrations WHERE version=2`).Scan(&migration); err != nil {
		t.Fatal(err)
	}
	if migration != 1 {
		t.Fatalf("expected migration 2 to be recorded, got %d", migration)
	}
}

func TestMigrationFromVersionOnePreservesOrdersAndVariants(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.sqlite")
	legacy, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		`CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
		`INSERT INTO schema_migrations(version) VALUES(1)`,
		`CREATE TABLE products (
			id TEXT PRIMARY KEY, name TEXT NOT NULL, brand_id TEXT, category_id TEXT,
			price INTEGER NOT NULL, stock INTEGER, active INTEGER NOT NULL DEFAULT 1,
			payload_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE product_variants (
			id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
			label TEXT NOT NULL, price INTEGER NOT NULL, stock INTEGER, payload_json TEXT NOT NULL
		)`,
		`CREATE TABLE orders (
			id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, customer_id TEXT,
			status TEXT NOT NULL, currency TEXT NOT NULL, subtotal INTEGER NOT NULL,
			discount INTEGER NOT NULL DEFAULT 0, shipping INTEGER NOT NULL DEFAULT 0,
			fee INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
			customer_snapshot TEXT NOT NULL, shipping_snapshot TEXT, payload_json TEXT NOT NULL,
			placed_at TEXT NOT NULL
		)`,
		`CREATE TABLE stock_movements (
			id TEXT PRIMARY KEY, product_id TEXT NOT NULL, quantity INTEGER NOT NULL,
			reason TEXT NOT NULL, order_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO products(id,name,price,stock,payload_json) VALUES('product-1','Legacy product',500,3,'{}')`,
		`INSERT INTO product_variants(id,product_id,label,price,stock,payload_json)
			VALUES('50ml','product-1','50 ml',500,3,'{"stock":3}')`,
		`INSERT INTO orders(id,number,status,currency,subtotal,total,customer_snapshot,payload_json,placed_at)
			VALUES('order-1','RO-LEGACY','en-attente','XOF',500,500,'{}','{}','2026-01-01T00:00:00Z')`,
		`INSERT INTO stock_movements(id,product_id,quantity,reason,order_id)
			VALUES('movement-1','product-1',-1,'manual','order-1')`,
	} {
		if _, err := legacy.Exec(statement); err != nil {
			legacy.Close()
			t.Fatalf("seed legacy schema: %v", err)
		}
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var productName, variantLabel, orderNumber, pricingStatus string
	if err := db.QueryRow(`SELECT p.name,v.label FROM products p
		JOIN product_variants v ON v.product_id=p.id WHERE p.id='product-1' AND v.id='50ml'`).
		Scan(&productName, &variantLabel); err != nil {
		t.Fatal(err)
	}
	if productName != "Legacy product" || variantLabel != "50 ml" {
		t.Fatalf("legacy product data changed: product=%q variant=%q", productName, variantLabel)
	}
	if err := db.QueryRow(`SELECT number,pricing_status FROM orders WHERE id='order-1'`).
		Scan(&orderNumber, &pricingStatus); err != nil {
		t.Fatal(err)
	}
	if orderNumber != "RO-LEGACY" || pricingStatus != "awaiting_confirmation" {
		t.Fatalf("legacy order was not preserved with safe defaults: %q %q", orderNumber, pricingStatus)
	}
	var movementCount int
	var legacyCost sql.NullInt64
	var legacyCurrency string
	if err := db.QueryRow(`SELECT count(*),unit_cost,currency FROM stock_movements WHERE id='movement-1'`).
		Scan(&movementCount, &legacyCost, &legacyCurrency); err != nil {
		t.Fatal(err)
	}
	if movementCount != 1 {
		t.Fatal("legacy stock movement was lost during migration")
	}
	if legacyCost.Valid || legacyCurrency != "XOF" {
		t.Fatalf("legacy movement cost defaults = (%v, %q), want unknown cost and XOF", legacyCost, legacyCurrency)
	}
	var historyStatus, historyActor string
	if err := db.QueryRow(`SELECT to_status,actor FROM order_status_history WHERE order_id='order-1'`).
		Scan(&historyStatus, &historyActor); err != nil {
		t.Fatal(err)
	}
	if historyStatus != "en-attente" || historyActor != "migration" {
		t.Fatalf("legacy status was not recorded in history: %q %q", historyStatus, historyActor)
	}
}

func TestConcurrentServicesCanInitializeSharedDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rosera.sqlite")
	const services = 8
	start := make(chan struct{})
	errs := make(chan error, services)
	var wait sync.WaitGroup

	for service := 0; service < services; service++ {
		wait.Add(1)
		go func(service int) {
			defer wait.Done()
			<-start
			db, err := Open(path)
			if err != nil {
				errs <- fmt.Errorf("service %d: %w", service, err)
				return
			}
			if err := db.Close(); err != nil {
				errs <- fmt.Errorf("service %d close: %w", service, err)
			}
		}(service)
	}

	close(start)
	wait.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
}
