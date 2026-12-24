package database

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

type DB struct {
	*sql.DB
}

func Open(path string) (*DB, error) {
	if path == "" {
		path = filepath.Join("data", "rosera.sqlite")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("create database directory: %w", err)
	}
	absolutePath, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("resolve database path: %w", err)
	}
	query := url.Values{
		"_busy_timeout": {"10000"},
		"_foreign_keys": {"on"},
		"_txlock":       {"immediate"},
	}
	dsn := (&url.URL{Scheme: "file", Path: filepath.ToSlash(absolutePath), RawQuery: query.Encode()}).String()
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	conn.SetMaxOpenConns(1)
	conn.SetConnMaxLifetime(0)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := conn.PingContext(ctx); err != nil {
		conn.Close()
		return nil, fmt.Errorf("connect database: %w", err)
	}
	db := &DB{DB: conn}
	if err := db.migrate(ctx); err != nil {
		conn.Close()
		return nil, err
	}
	return db, nil
}

func (db *DB) migrate(ctx context.Context) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS schema_migrations (
			version INTEGER PRIMARY KEY,
			applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS brands (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL UNIQUE,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS categories (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			parent_id TEXT REFERENCES categories(id) ON DELETE SET NULL
		)`,
		`CREATE TABLE IF NOT EXISTS products (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL CHECK(length(trim(name)) > 0),
			brand_id TEXT REFERENCES brands(id) ON UPDATE CASCADE ON DELETE SET NULL,
			category_id TEXT REFERENCES categories(id) ON UPDATE CASCADE ON DELETE SET NULL,
			price INTEGER NOT NULL CHECK(price >= 0),
			stock INTEGER CHECK(stock IS NULL OR stock >= 0),
			active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
			payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_products_active_category ON products(active, category_id)`,
		`CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand_id)`,
		`CREATE TABLE IF NOT EXISTS product_variants (
			id TEXT PRIMARY KEY,
			product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
			label TEXT NOT NULL,
			price INTEGER NOT NULL CHECK(price >= 0),
			stock INTEGER CHECK(stock IS NULL OR stock >= 0),
			payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
		)`,
		`CREATE TABLE IF NOT EXISTS customers (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL COLLATE NOCASE UNIQUE,
			first_name TEXT NOT NULL DEFAULT '',
			last_name TEXT NOT NULL DEFAULT '',
			phone TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS customer_auth_identities (
			provider TEXT NOT NULL,
			subject TEXT NOT NULL,
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY(provider, subject),
			UNIQUE(customer_id, provider)
		)`,
		`CREATE TABLE IF NOT EXISTS orders (
			id TEXT PRIMARY KEY,
			number TEXT NOT NULL UNIQUE,
			customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
			status TEXT NOT NULL CHECK(status IN ('en-attente','confirmee','expediee','livree','annulee')),
			currency TEXT NOT NULL,
			subtotal INTEGER NOT NULL CHECK(subtotal >= 0),
			discount INTEGER NOT NULL DEFAULT 0 CHECK(discount >= 0),
			shipping INTEGER NOT NULL DEFAULT 0 CHECK(shipping >= 0),
			fee INTEGER NOT NULL DEFAULT 0 CHECK(fee >= 0),
			total INTEGER NOT NULL CHECK(total >= 0),
			vat INTEGER NOT NULL DEFAULT 0 CHECK(vat >= 0),
			customer_snapshot TEXT NOT NULL CHECK(json_valid(customer_snapshot)),
			shipping_snapshot TEXT CHECK(shipping_snapshot IS NULL OR json_valid(shipping_snapshot)),
			payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
			placed_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_orders_customer_date ON orders(customer_id, placed_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_orders_status_date ON orders(status, placed_at DESC)`,
		`CREATE TABLE IF NOT EXISTS order_items (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
			product_name TEXT NOT NULL,
			quantity INTEGER NOT NULL CHECK(quantity > 0),
			unit_price INTEGER NOT NULL CHECK(unit_price >= 0),
			variant_id TEXT,
			payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
		)`,
		`CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id)`,
		`CREATE TABLE IF NOT EXISTS payments (
			id TEXT PRIMARY KEY,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
			provider TEXT NOT NULL,
			provider_reference TEXT,
			status TEXT NOT NULL CHECK(status IN ('pending','authorized','paid','failed','refunded')),
			amount INTEGER NOT NULL CHECK(amount >= 0),
			currency TEXT NOT NULL,
			payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS stock_movements (
			id TEXT PRIMARY KEY,
			product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
			variant_id TEXT,
			quantity INTEGER NOT NULL CHECK(quantity <> 0),
			reason TEXT NOT NULL,
			order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS audit_events (
			id TEXT PRIMARY KEY,
			actor TEXT NOT NULL,
			action TEXT NOT NULL,
			resource TEXT NOT NULL,
			resource_id TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events(created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (1)`,
	}
	for _, statement := range statements {
		if _, err := db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema: %w", err)
		}
	}
	if err := db.migrateVersion2(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion3(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion4(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion5(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion6(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion7(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion8(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion9(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion10(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion11(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion12(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion13(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion14(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion15(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion16(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion17(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion18(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion19(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion20(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion21(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion22(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion23(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion24(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion25(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion26(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion27(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion28(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion29(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion30(ctx); err != nil {
		return err
	}
	if err := db.migrateVersion31(ctx); err != nil {
		return err
	}
	return db.migrateVersion32(ctx)
}

/*
 * migrateVersion30 ouvre l'avis produit à ce qui l'entoure.
 *
 * Jusqu'ici un avis était un texte figé: une note, un titre, un corps, et
 * rien d'autre ne pouvait s'y rattacher. Quatre manques, et chacun coûte
 * quelque chose de différent.
 *
 * `reply` et `reply_at` portent la réponse de la maison. Un avis sévère
 * auquel personne ne répond se lit comme un reproche accepté; le même, suivi
 * d'une réponse, se lit comme un incident traité. C'est la seule des quatre
 * colonnes qui serve dès le premier avis reçu.
 *
 * `photos_json` garde les visuels déposés par l'acheteuse. Ils ne sont pas
 * dans une table à part parce qu'ils n'existent jamais sans leur avis: ils
 * naissent et disparaissent avec lui, et aucune requête n'a besoin de les
 * parcourir indépendamment.
 *
 * `helpful` est un compteur dénormalisé. La table des votes dit la vérité,
 * mais trier les avis par utilité la ferait joindre à chaque affichage de
 * fiche produit. Le compteur est recalculé à chaque vote, dans la même
 * transaction: il ne peut pas diverger.
 *
 * `review_helpful_votes` empêche de voter deux fois. Sans compte client,
 * l'identité du votant n'existe pas: on garde une empreinte du couple
 * (navigateur, adresse IP), jamais l'adresse elle-même. C'est imparfait —
 * deux personnes derrière la même connexion se gênent — mais le prix d'une
 * fraude reste un vote, là où l'absence de garde-fou permettrait d'en
 * fabriquer mille.
 */
func (db *DB) migrateVersion30(ctx context.Context) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 30: %w", err)
	}
	defer tx.Rollback()

	var version int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 30 {
		return nil
	}

	// Les colonnes sont ajoutées une par une et seulement si elles manquent:
	// SQLite n'a pas d'« ADD COLUMN IF NOT EXISTS ».
	colonnes := []struct {
		nom        string
		definition string
	}{
		{"reply", `ALTER TABLE product_reviews ADD COLUMN reply TEXT NOT NULL DEFAULT ''`},
		{"reply_at", `ALTER TABLE product_reviews ADD COLUMN reply_at TEXT NOT NULL DEFAULT ''`},
		{"helpful", `ALTER TABLE product_reviews ADD COLUMN helpful INTEGER NOT NULL DEFAULT 0 CHECK(helpful >= 0)`},
		{"photos_json", `ALTER TABLE product_reviews ADD COLUMN photos_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(photos_json))`},
	}
	for _, colonne := range colonnes {
		existe, err := hasColumn(ctx, tx, "product_reviews", colonne.nom)
		if err != nil {
			return err
		}
		if existe {
			continue
		}
		if _, err := tx.ExecContext(ctx, colonne.definition); err != nil {
			return fmt.Errorf("add product_reviews.%s: %w", colonne.nom, err)
		}
	}

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS review_helpful_votes (
			review_id TEXT NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
			-- Empreinte du votant, jamais son adresse IP en clair.
			voter_hash TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (review_id, voter_hash)
		)`,
		// Sert le tri « les plus utiles » sans parcourir toute la table.
		`CREATE INDEX IF NOT EXISTS idx_product_reviews_utiles
			ON product_reviews(product_id, status, helpful DESC, created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (30)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 30: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 30: %w", err)
	}
	return nil
}

// migrateVersion29 ajoute orders.vat aux bases antérieures à cette colonne.
//
// Elle avait été ajoutée à la liste de la migration 2, que les bases déjà en
// version 2 ou plus ne rejouent jamais : toute commande y échouait sur
// « table orders has no column named vat ».
func (db *DB) migrateVersion29(ctx context.Context) error {
	// La transaction est « immediate » : les services qui démarrent ensemble
	// passent ici un par un, et la lecture de version se fait sous le verrou.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 29: %w", err)
	}
	defer tx.Rollback()

	var version int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 29 {
		return nil
	}
	exists, err := hasColumn(ctx, tx, "orders", "vat")
	if err != nil {
		return err
	}
	if !exists {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE orders ADD COLUMN vat INTEGER NOT NULL DEFAULT 0 CHECK(vat >= 0)`); err != nil {
			return fmt.Errorf("add orders.vat: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO schema_migrations(version) VALUES (29)`); err != nil {
		return fmt.Errorf("record schema migration 29: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 29: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion2(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 2 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 2: %w", err)
	}
	defer tx.Rollback()

	var variantsTable string
	if err := tx.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='table' AND name='product_variants'`).Scan(&variantsTable); err != nil {
		return fmt.Errorf("find product variants table: %w", err)
	}
	if variantsTable != "" {
		for _, statement := range []string{
			`CREATE TABLE product_variants_v2 (
				id TEXT NOT NULL,
				product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
				label TEXT NOT NULL,
				price INTEGER NOT NULL CHECK(price >= 0),
				stock INTEGER CHECK(stock IS NULL OR stock >= 0),
				payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
				PRIMARY KEY(product_id, id)
			)`,
			`INSERT INTO product_variants_v2(id,product_id,label,price,stock,payload_json)
				SELECT id,product_id,label,price,stock,payload_json FROM product_variants`,
			`DROP TABLE product_variants`,
			`ALTER TABLE product_variants_v2 RENAME TO product_variants`,
		} {
			if _, err := tx.ExecContext(ctx, statement); err != nil {
				return fmt.Errorf("migrate product variants: %w", err)
			}
		}
	}

	for _, column := range []struct {
		name       string
		definition string
	}{
		{name: "vat", definition: `INTEGER NOT NULL DEFAULT 0 CHECK(vat >= 0)`},
		{name: "pricing_status", definition: `TEXT NOT NULL DEFAULT 'awaiting_confirmation' CHECK(pricing_status IN ('awaiting_confirmation','confirmed'))`},
		{name: "stock_reserved", definition: `INTEGER NOT NULL DEFAULT 0 CHECK(stock_reserved IN (0, 1))`},
		{name: "lookup_token_hash", definition: `TEXT NOT NULL DEFAULT ''`},
	} {
		exists, err := hasColumn(ctx, tx, "orders", column.name)
		if err != nil {
			return err
		}
		if !exists {
			if _, err := tx.ExecContext(ctx, `ALTER TABLE orders ADD COLUMN `+column.name+` `+column.definition); err != nil {
				return fmt.Errorf("add orders.%s: %w", column.name, err)
			}
		}
	}
	hasVariantColumn, err := hasColumn(ctx, tx, "stock_movements", "variant_id")
	if err != nil {
		return err
	}
	if !hasVariantColumn {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE stock_movements ADD COLUMN variant_id TEXT`); err != nil {
			return fmt.Errorf("add stock_movements.variant_id: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO schema_migrations(version) VALUES (2)`); err != nil {
		return fmt.Errorf("record schema migration 2: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 2: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion3(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 3 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 3: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS order_status_history (
			id TEXT PRIMARY KEY,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			from_status TEXT CHECK(from_status IS NULL OR from_status IN ('en-attente','confirmee','expediee','livree','annulee')),
			to_status TEXT NOT NULL CHECK(to_status IN ('en-attente','confirmee','expediee','livree','annulee')),
			actor TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_order_status_history_order_date
			ON order_status_history(order_id, created_at)`,
		`INSERT INTO order_status_history(id,order_id,from_status,to_status,actor,created_at)
			SELECT lower(hex(randomblob(16))),id,NULL,status,'migration',placed_at FROM orders
			WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id=orders.id)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (3)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 3: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 3: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion4(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 4 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 4: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS operations_records (
			resource TEXT NOT NULL CHECK(resource IN ('tickets','returns','campaigns','suppliers','purchase-orders')),
			id TEXT NOT NULL,
			status TEXT NOT NULL,
			subject TEXT NOT NULL CHECK(length(trim(subject)) > 0),
			data_json TEXT NOT NULL CHECK(json_valid(data_json)),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			PRIMARY KEY(resource,id)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_operations_records_resource_date
			ON operations_records(resource,created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (4)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 4: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 4: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion5(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 5 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 5: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS admin_sessions (
			token_hash TEXT PRIMARY KEY,
			email TEXT NOT NULL,
			name TEXT NOT NULL,
			created_at TEXT NOT NULL,
			expires_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (5)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 5: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 5: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion6(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 6 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 6: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS notifications (
			id TEXT PRIMARY KEY,
			channel TEXT NOT NULL,
			recipient TEXT NOT NULL DEFAULT '',
			subject TEXT NOT NULL CHECK(length(trim(subject)) > 0),
			body TEXT NOT NULL DEFAULT '',
			data_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data_json)),
			created_at TEXT NOT NULL,
			read_at TEXT
		)`,
		`CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(read_at,created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (6)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 6: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 6: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion7(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 7 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 7: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS expenses (
			id TEXT PRIMARY KEY,
			category TEXT NOT NULL CHECK(length(trim(category)) > 0),
			description TEXT NOT NULL CHECK(length(trim(description)) > 0),
			amount INTEGER NOT NULL CHECK(amount > 0),
			currency TEXT NOT NULL CHECK(length(currency) = 3),
			occurred_at TEXT NOT NULL,
			supplier TEXT NOT NULL DEFAULT '',
			invoice_reference TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'enregistre' CHECK(status IN ('enregistre','annule')),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_expenses_occurred ON expenses(occurred_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category,occurred_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (7)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 7: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 7: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion8(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 8 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 8: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS site_content (
			content_key TEXT PRIMARY KEY,
			payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
			updated_at TEXT NOT NULL
		)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (8)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 8: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 8: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion9(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 9 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 9: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS carts (
			cart_id TEXT PRIMARY KEY,
			items_json TEXT NOT NULL CHECK(json_valid(items_json) AND json_type(items_json) = 'array'),
			status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','converted')),
			converted_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_carts_status_updated ON carts(status,updated_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (9)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 9: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 9: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion10(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 10 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 10: %w", err)
	}
	defer tx.Rollback()

	hasUnitCost, err := hasColumn(ctx, tx, "stock_movements", "unit_cost")
	if err != nil {
		return err
	}
	if !hasUnitCost {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE stock_movements
			ADD COLUMN unit_cost INTEGER CHECK(unit_cost IS NULL OR unit_cost >= 0)`); err != nil {
			return fmt.Errorf("add stock_movements.unit_cost: %w", err)
		}
	}
	hasCurrency, err := hasColumn(ctx, tx, "stock_movements", "currency")
	if err != nil {
		return err
	}
	if !hasCurrency {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE stock_movements
			ADD COLUMN currency TEXT NOT NULL DEFAULT 'XOF' CHECK(currency IN ('XOF','EUR'))`); err != nil {
			return fmt.Errorf("add stock_movements.currency: %w", err)
		}
	}
	for _, statement := range []string{
		`CREATE INDEX IF NOT EXISTS idx_stock_movements_cost ON stock_movements(currency,unit_cost) WHERE unit_cost IS NOT NULL`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (10)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 10: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 10: %w", err)
	}
	return nil
}

func hasColumn(ctx context.Context, tx *sql.Tx, table, column string) (bool, error) {
	rows, err := tx.QueryContext(ctx, `PRAGMA table_info(`+table+`)`)
	if err != nil {
		return false, fmt.Errorf("inspect %s columns: %w", table, err)
	}
	defer rows.Close()
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, dataType string
		var defaultValue sql.NullString
		if err := rows.Scan(&cid, &name, &dataType, &notNull, &defaultValue, &primaryKey); err != nil {
			return false, fmt.Errorf("read %s columns: %w", table, err)
		}
		if name == column {
			return true, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("read %s columns: %w", table, err)
	}
	return false, nil
}

// migrateVersion11 ouvre le dépôt d'avis produit.
//
// Un avis n'est pas un champ du produit : c'est le texte d'une personne,
// rattaché à un achat, qui vit sa propre vie (déposé, publié, refusé). Les
// colonnes `rating` et `reviews` du produit restaient une moyenne saisie à
// la main, que rien ne reliait à une cliente.
//
// La clé unique (order_id, product_id) porte la règle : un achat, un avis.
// Elle empêche aussi bien le doublon accidentel que le dépôt répété.
func (db *DB) migrateVersion11(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 11 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 11: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS product_reviews (
			id TEXT PRIMARY KEY,
			product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			customer_email TEXT NOT NULL,
			author_name TEXT NOT NULL,
			rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
			title TEXT NOT NULL DEFAULT '',
			body TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','rejected')),
			moderation_note TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			published_at TEXT
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_product_reviews_once ON product_reviews(order_id, product_id)`,
		`CREATE INDEX IF NOT EXISTS idx_product_reviews_public ON product_reviews(product_id, status, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_product_reviews_moderation ON product_reviews(status, created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (11)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 11: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 11: %w", err)
	}
	return nil
}

// migrateVersion12 donne un compte aux clientes.
//
// Jusqu'ici la fiche client n'était qu'un carnet d'adresses rempli au moment
// d'une commande: rien ne permettait à une cliente de prouver que c'était la
// sienne. L'espace client s'ouvrait donc à qui connaissait l'adresse de la page.
//
// Les identifiants vivent sur la ligne `customers` déjà existante, pour qu'une
// cliente ayant commandé en invitée retrouve son historique en créant son
// compte avec la même adresse. Le mot de passe n'est jamais stocké: seule
// l'empreinte PBKDF2 l'est, avec son sel et son nombre d'itérations, afin de
// pouvoir durcir le calcul plus tard sans invalider les comptes existants.
func (db *DB) migrateVersion12(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 12 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 12: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE customers ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE customers ADD COLUMN password_salt TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE customers ADD COLUMN password_iterations INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE customers ADD COLUMN account_created_at TEXT`,
		// La session est une ligne qui expire: la supprimer déconnecte vraiment,
		// ce qu'un jeton autoporteur ne permettrait pas.
		`CREATE TABLE IF NOT EXISTS customer_sessions (
			token_hash TEXT PRIMARY KEY,
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			created_at TEXT NOT NULL,
			expires_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_sessions_customer ON customer_sessions(customer_id)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_sessions_expiry ON customer_sessions(expires_at)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (12)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 12: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 12: %w", err)
	}
	return nil
}

// migrateVersion13 ouvre le prix d'achat et la marge.
//
// Le coût est rangé dans sa propre table, et non dans le payload du produit,
// pour une raison qui n'est pas d'organisation mais de confidentialité: la
// boutique reçoit `payload_json` tel quel. Un champ de coût posé là serait
// lisible par n'importe quelle cliente ouvrant l'onglet réseau, et il
// suffirait d'oublier un filtre sur une seule route pour qu'il s'échappe.
// Dans une table à part, aucune route publique n'a de raison d'y toucher: la
// fuite devient impossible par construction plutôt qu'évitée par vigilance.
//
// Le prix d'achat est stocké en centimes d'euro (entier) : les flottants
// n'ont pas leur place dans une somme d'argent, 0.1 + 0.2 ne faisant pas 0.3.
func (db *DB) migrateVersion13(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 13 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 13: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS product_costs (
			product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
			cost_eur_cents INTEGER CHECK(cost_eur_cents IS NULL OR cost_eur_cents >= 0),
			margin_rate REAL CHECK(margin_rate IS NULL OR (margin_rate >= 0 AND margin_rate < 100)),
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (13)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 13: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 13: %w", err)
	}
	return nil
}

// migrateVersion14 ouvre la boîte d'envoi des e-mails.
//
// Un e-mail n'est pas envoyé dans la foulée de ce qui le déclenche : il est
// écrit en base dans la même transaction que l'inscription ou la commande,
// puis repris par un envoyeur. C'est le patron « transactional outbox », et
// il tient deux promesses qu'un appel direct ne tient pas:
//
//   - **Rien ne se perd.** Si le fournisseur est en panne, si le service
//     redémarre au mauvais moment, le message reste en file et repart. Un
//     appel HTTP perdu dans un handler, lui, ne laisse aucune trace.
//   - **Rien ne bloque.** Une inscription ne doit pas attendre un serveur
//     d'e-mails, ni échouer parce qu'il répond en trois secondes.
//
// La clé d'idempotence est unique: réessayer la même inscription ne crée pas
// un second message. C'est elle qui rend les reprises sûres.
func (db *DB) migrateVersion14(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 14 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 14: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS email_outbox (
			id TEXT PRIMARY KEY,
			idempotency_key TEXT NOT NULL UNIQUE,
			template TEXT NOT NULL,
			recipient TEXT NOT NULL,
			recipient_name TEXT NOT NULL DEFAULT '',
			subject TEXT NOT NULL,
			html TEXT NOT NULL,
			text TEXT NOT NULL,
			-- Transactionnel ou non: décidé à la mise en file, et non deviné
			-- plus tard d'après le nom du gabarit. Un message qui accompagne
			-- un acte de la cliente part malgré un désabonnement; une lettre
			-- d'information, jamais. Se tromper de sens est soit un courrier
			-- indésirable, soit une commande sans confirmation.
			transactional INTEGER NOT NULL DEFAULT 1 CHECK(transactional IN (0,1)),
			status TEXT NOT NULL DEFAULT 'en-attente'
				CHECK(status IN ('en-attente','envoye','abandonne')),
			attempts INTEGER NOT NULL DEFAULT 0,
			next_attempt_at TEXT NOT NULL,
			provider_id TEXT NOT NULL DEFAULT '',
			last_error TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		// L'index sert la seule question que pose l'envoyeur: qu'est-ce qui
		// est dû maintenant ? Sans lui, chaque tour de boucle relirait toute
		// la table, y compris des années de messages déjà partis.
		`CREATE INDEX IF NOT EXISTS idx_email_outbox_du ON email_outbox(status, next_attempt_at)`,
		// Adresses auxquelles on cesse d'écrire: rebond définitif, plainte
		// pour courrier indésirable, ou désabonnement. Écrire malgré tout à
		// une adresse qui a rebondi abîme la réputation du domaine, et donc
		// la distribution des messages que les autres clientes attendent.
		`CREATE TABLE IF NOT EXISTS email_suppressions (
			email TEXT PRIMARY KEY COLLATE NOCASE,
			reason TEXT NOT NULL CHECK(reason IN ('rebond','plainte','desabonnement')),
			detail TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (14)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 14: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 14: %w", err)
	}
	return nil
}

// migrateVersion15 ouvre la gestion des clientes au back-office.
//
// Trois besoins, trois formes différentes:
//
// Le statut du compte est une colonne, et non une table d'états: une cliente
// a exactement un statut à un instant donné, et la connexion doit pouvoir le
// lire sans jointure, à chaque tentative.
//
// L'anonymisation garde la ligne et vide ce qui désigne une personne. C'est
// la seule façon de concilier deux obligations contraires: effacer les
// données personnelles sur demande, et conserver les pièces comptables
// rattachées aux commandes. Une suppression franche de la ligne mettrait
// `orders.customer_id` à NULL (ON DELETE SET NULL) et ferait disparaître du
// chiffre d'affaires déjà déclaré.
//
// Les notes et les étiquettes sont des tables: leur nombre est variable, et
// une note porte son auteur et sa date, qu'un champ texte unique perdrait.
func (db *DB) migrateVersion15(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 15 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 15: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		// 'actif' par défaut: une base existante ne doit pas se réveiller
		// avec toutes ses clientes bloquées.
		`ALTER TABLE customers ADD COLUMN status TEXT NOT NULL DEFAULT 'actif'
			CHECK(status IN ('actif','bloque','anonymise'))`,
		`ALTER TABLE customers ADD COLUMN status_reason TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE customers ADD COLUMN status_changed_at TEXT`,
		// Consentements. Séparés l'un de l'autre: accepter la lettre
		// d'information n'est pas accepter les SMS, et les confondre revient
		// à écrire à quelqu'un qui ne l'a pas demandé.
		`ALTER TABLE customers ADD COLUMN newsletter INTEGER NOT NULL DEFAULT 0 CHECK(newsletter IN (0,1))`,
		`ALTER TABLE customers ADD COLUMN sms INTEGER NOT NULL DEFAULT 0 CHECK(sms IN (0,1))`,
		`ALTER TABLE customers ADD COLUMN updated_at TEXT`,
		`CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status)`,

		// Notes internes. L'auteur et la date sont dans la ligne: une note de
		// suivi sans signature ne vaut rien le jour où il faut savoir qui a
		// promis quoi à une cliente.
		`CREATE TABLE IF NOT EXISTS customer_notes (
			id TEXT PRIMARY KEY,
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			author TEXT NOT NULL,
			body TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_notes_client ON customer_notes(customer_id, created_at DESC)`,

		// Étiquettes. La clé primaire composite interdit le doublon: poser
		// deux fois « VIP » sur la même fiche n'a pas de sens.
		`CREATE TABLE IF NOT EXISTS customer_tags (
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			tag TEXT NOT NULL COLLATE NOCASE,
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (customer_id, tag)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_tags_tag ON customer_tags(tag)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (15)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 15: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 15: %w", err)
	}
	return nil
}

// migrateVersion16 ouvre l'encaissement.
//
// La table `payments` existait depuis l'origine mais rien n'y écrivait
// jamais: aucune commande n'a donc jamais été « payée », et le chiffre
// d'affaires du back-office valait zéro quoi qu'il arrive. Cette migration
// lui donne ce qu'il faut pour servir de registre d'encaissement.
//
// `recorded_by` plutôt qu'un journal séparé: un encaissement saisi à la main
// — espèces à la livraison, transfert Wave constaté sur le téléphone de la
// gérante — n'a de valeur que si l'on sait qui l'a constaté. Sans cette
// colonne, un paiement enregistré par erreur n'a pas d'auteur.
//
// `receipt_number` est attribué à l'encaissement complet d'une commande: il
// numérote les reçus dans l'ordre, sans trou, pour que la cliente et la
// comptabilité parlent de la même pièce.
//
// `kind` sépare un encaissement d'un remboursement. Les deux portent un
// montant positif: un remboursement n'est pas un encaissement négatif, il
// se compte et se présente à part.
func (db *DB) migrateVersion16(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 16 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 16: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE payments ADD COLUMN kind TEXT NOT NULL DEFAULT 'encaissement'
			CHECK(kind IN ('encaissement','remboursement'))`,
		`ALTER TABLE payments ADD COLUMN recorded_by TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE payments ADD COLUMN note TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE payments ADD COLUMN receipt_number TEXT`,
		// Deux encaissements ne peuvent pas porter le même numéro de reçu,
		// et un numéro absent n'entre pas dans l'unicité (NULL en SQLite).
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_receipt ON payments(receipt_number)`,
		`CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id, created_at)`,
		// Le compteur des reçus. Une table d'une ligne plutôt qu'un MAX()
		// sur les numéros: un reçu annulé ne doit pas rendre son numéro
		// réattribuable, sinon deux pièces différentes le porteraient.
		`CREATE TABLE IF NOT EXISTS receipt_counter (
			id INTEGER PRIMARY KEY CHECK(id = 1),
			next_number INTEGER NOT NULL
		)`,
		`INSERT OR IGNORE INTO receipt_counter(id,next_number) VALUES(1,1)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (16)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 16: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 16: %w", err)
	}
	return nil
}

// migrateVersion17 ouvre la réinitialisation de mot de passe.
//
// Seule l'empreinte du jeton est rangée, jamais le jeton lui-même: une
// fuite de la base ne doit pas livrer de quoi prendre la main sur des
// comptes. C'est le même principe que les sessions.
//
// `used_at` plutôt qu'une suppression: un jeton consommé doit rester
// visible le temps de son expiration, pour qu'un second clic sur le même
// lien réponde « déjà utilisé » et non « lien inconnu ». La nuance compte
// quand quelqu'un se demande si on lui a volé son compte.
//
// `requested_ip` sert à borner les demandes: sans elle, n'importe qui peut
// inonder la boîte d'une cliente en réclamant cent réinitialisations.
func (db *DB) migrateVersion17(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 17 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 17: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS password_resets (
			id TEXT PRIMARY KEY,
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			token_hash TEXT NOT NULL UNIQUE,
			requested_ip TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL,
			expires_at TEXT NOT NULL,
			used_at TEXT
		)`,
		`CREATE INDEX IF NOT EXISTS idx_password_resets_client ON password_resets(customer_id, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_password_resets_expiry ON password_resets(expires_at)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (17)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 17: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 17: %w", err)
	}
	return nil
}

// migrateVersion18 donne aux sessions de quoi reconnaître un appareil.
//
// Le but est étroit et il faut s'y tenir: prévenir une cliente qu'on vient
// de se connecter à son compte depuis un endroit qu'elle n'a jamais
// utilisé. C'est, avec l'avis de changement de mot de passe, le seul moyen
// qu'elle a de s'apercevoir d'un vol de compte.
//
// `device_hash` et non l'empreinte en clair: l'agent utilisateur et
// l'adresse réseau sont des données personnelles, et les garder entières
// pendant trente jours pour une comparaison d'égalité ne se justifie pas.
// L'empreinte est salée avec l'identifiant de la cliente, pour qu'une même
// machine ne soit pas reconnaissable d'un compte à l'autre.
//
// `device_label` reste lisible, parce que la cliente doit pouvoir dire
// « ça, c'est mon téléphone » : « Chrome sur Android », pas davantage. Ni
// l'adresse réseau ni le numéro de version n'y figurent — ils ne
// l'aideraient pas et renseigneraient quiconque lit sa boîte.
func (db *DB) migrateVersion18(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 18 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 18: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE customer_sessions ADD COLUMN device_hash TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE customer_sessions ADD COLUMN device_label TEXT NOT NULL DEFAULT ''`,
		// Les appareils déjà vus, qui survivent à l'expiration des sessions:
		// se reconnecter après deux mois d'absence depuis son propre
		// téléphone ne doit pas déclencher une alerte.
		`CREATE TABLE IF NOT EXISTS customer_devices (
			customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
			device_hash TEXT NOT NULL,
			device_label TEXT NOT NULL DEFAULT '',
			first_seen_at TEXT NOT NULL,
			last_seen_at TEXT NOT NULL,
			PRIMARY KEY (customer_id, device_hash)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_customer_devices_vu ON customer_devices(customer_id, last_seen_at DESC)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (18)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 18: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 18: %w", err)
	}
	return nil
}

// migrateVersion19 sort le compte administrateur du fichier de configuration.
//
// Il vivait jusqu'ici dans deux variables d'environnement, dont un mot de
// passe comparé en clair: aucune empreinte, aucun moyen de le changer sans
// redéployer, et des valeurs par défaut (`admin@rosera.local` / `change-me`)
// qu'un déploiement distrait exposait tel quel. Les administrateurs sont
// désormais des lignes, hachées comme les clientes.
func (db *DB) migrateVersion19(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 19 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 19: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS admin_users (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL COLLATE NOCASE UNIQUE,
			name TEXT NOT NULL DEFAULT '',
			password_hash TEXT NOT NULL,
			password_salt TEXT NOT NULL,
			password_iterations INTEGER NOT NULL,
			status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			last_login_at TEXT
		)`,
		`CREATE INDEX IF NOT EXISTS idx_admin_users_actifs ON admin_users(status, email)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (19)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 19: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 19: %w", err)
	}
	return nil
}

// migrateVersion20 stocke les modèles e-mail personnalisés sans remplacer
// les gabarits Go embarqués ; chaque sauvegarde crée une version immuable.
func (db *DB) migrateVersion20(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 20 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 20: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS email_templates (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
			description TEXT NOT NULL DEFAULT '',
			category TEXT NOT NULL,
			design_json TEXT NOT NULL CHECK(json_valid(design_json)),
			version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
			status TEXT NOT NULL DEFAULT 'brouillon' CHECK(status IN ('brouillon','archive')),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_email_templates_updated ON email_templates(updated_at DESC)`,
		`CREATE TABLE IF NOT EXISTS email_template_versions (
			id TEXT PRIMARY KEY,
			template_id TEXT NOT NULL REFERENCES email_templates(id) ON DELETE CASCADE,
			version INTEGER NOT NULL CHECK(version > 0),
			design_json TEXT NOT NULL CHECK(json_valid(design_json)),
			created_by TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(template_id,version)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_email_template_versions_template
			ON email_template_versions(template_id,version DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (20)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 20: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 20: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion21(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 21 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 21: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE email_templates ADD COLUMN canva_design_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_templates ADD COLUMN html_content TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_templates ADD COLUMN text_content TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_template_versions ADD COLUMN canva_design_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_template_versions ADD COLUMN html_content TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_template_versions ADD COLUMN text_content TEXT NOT NULL DEFAULT ''`,
		`CREATE TABLE IF NOT EXISTS canva_oauth_states (
			state_hash TEXT PRIMARY KEY,
			code_verifier_ciphertext TEXT NOT NULL,
			admin_token_hash TEXT NOT NULL,
			expires_at TEXT NOT NULL,
			created_at TEXT NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_canva_oauth_states_expiry ON canva_oauth_states(expires_at)`,
		`CREATE TABLE IF NOT EXISTS canva_connections (
			id INTEGER PRIMARY KEY CHECK(id=1),
			access_token_ciphertext TEXT NOT NULL,
			refresh_token_ciphertext TEXT NOT NULL,
			expires_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (21)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 21: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 21: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion22(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 22 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 22: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE email_templates ADD COLUMN source_template_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE email_templates ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1))`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_email_templates_source_active
			ON email_templates(source_template_id) WHERE source_template_id <> '' AND is_active=1`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (22)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 22: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 22: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion23(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 23 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 23: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE email_templates ADD COLUMN published_version INTEGER NOT NULL DEFAULT 0 CHECK(published_version >= 0)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (23)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 23: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 23: %w", err)
	}
	return nil
}

/*
 * migrateVersion24 donne un rôle à chaque compte administrateur.
 *
 * Jusqu'ici, tout compte connecté pouvait tout faire : un préparateur de
 * commandes avait le même pouvoir que la propriétaire, y compris sur les
 * prix et les comptes. Trois rôles suffisent à couvrir la boutique, et
 * surtout ils sont tous les trois applicables sans deviner :
 *
 *   - `proprietaire` : tout, y compris créer des comptes et attribuer les
 *     rôles ;
 *   - `gestionnaire` : tout le back-office, sauf la gestion des comptes ;
 *   - `lecteur` : lecture seule, aucune écriture nulle part.
 *
 * Les comptes déjà créés deviennent `proprietaire`. C'est le seul choix sûr :
 * ils avaient tous les droits, et les déclasser en silence enfermerait la
 * propriétaire hors de sa propre boutique. La valeur par défaut pour les
 * comptes à venir est `gestionnaire`, le moindre pouvoir utile.
 */
func (db *DB) migrateVersion24(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 24 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 24: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE admin_users ADD COLUMN role TEXT NOT NULL DEFAULT 'gestionnaire'
			CHECK(role IN ('proprietaire','gestionnaire','lecteur'))`,
		`UPDATE admin_users SET role='proprietaire'`,
		`ALTER TABLE admin_users ADD COLUMN created_by TEXT NOT NULL DEFAULT ''`,
		`CREATE INDEX IF NOT EXISTS idx_admin_users_role ON admin_users(role,email)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (24)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 24: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 24: %w", err)
	}
	return nil
}

func (db *DB) migrateVersion25(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 25 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 25: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`ALTER TABLE admin_users ADD COLUMN permissions_json TEXT NOT NULL DEFAULT 'null'
			CHECK(json_valid(permissions_json))`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (25)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 25: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 25: %w", err)
	}
	return nil
}

/*
 * migrateVersion26 ouvre la file des invitations à donner son avis.
 *
 * Les demandes d'avis partent par Kundello, un service tiers : la boutique lui
 * transmet la cliente et ce qu'elle a acheté, lui envoie la demande et héberge
 * les réponses. Cette table est la file d'attente de cette transmission.
 *
 * Elle existe plutôt qu'un appel direct au moment de la livraison, pour la
 * même raison que la boîte d'envoi des e-mails : un service tiers
 * momentanément injoignable ne doit pas faire échouer le passage d'une
 * commande en « livrée ». La transmission est donc écrite dans la même
 * transaction que l'étape, puis rejouée jusqu'à ce qu'elle aboutisse.
 *
 * `idempotency_key` porte le numéro de commande : rejouer une transition, ou
 * repasser une commande en « livrée » après correction, ne demande jamais deux
 * fois le même avis à la même cliente.
 */
func (db *DB) migrateVersion26(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 26 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 26: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS review_invitations (
			id TEXT PRIMARY KEY,
			idempotency_key TEXT NOT NULL UNIQUE,
			service TEXT NOT NULL DEFAULT 'kundello',
			email TEXT NOT NULL,
			first_name TEXT NOT NULL DEFAULT '',
			last_name TEXT NOT NULL DEFAULT '',
			order_number TEXT NOT NULL,
			-- Les produits tels qu'ils étaient à la livraison. Les relire dans
			-- le catalogue au moment de l'envoi donnerait le nom d'aujourd'hui,
			-- pas celui de ce qui a été acheté.
			products_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(products_json)),
			status TEXT NOT NULL DEFAULT 'en-attente'
				CHECK(status IN ('en-attente','envoye','abandonne')),
			attempts INTEGER NOT NULL DEFAULT 0,
			next_attempt_at TEXT NOT NULL,
			last_error TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_review_invitations_du
			ON review_invitations(status, next_attempt_at)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (26)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 26: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 26: %w", err)
	}
	return nil
}

/*
 * migrateVersion27 ouvre l'envoi de SMS.
 *
 * Deux tables, et la seconde n'est pas un détail de confort.
 *
 * `sms_messages` est le registre. Il existe pour la même raison que la file
 * des demandes d'avis: sans lui, savoir si un SMS est parti supposerait
 * d'ouvrir les journaux de la passerelle, et une intégration qu'on ne peut
 * vérifier que par les logs est une intégration qu'on n'ose pas toucher. Un
 * SMS coûte de l'argent à chaque envoi, ce qui rend la question « est-il
 * parti ? » plus pressante encore que pour un e-mail.
 *
 * Quelques choix de colonnes :
 *
 *   - `recipient` porte le numéro au format E.164, et `recipient_hint` sa
 *     forme masquée. Les deux, parce qu'ils servent à deux choses: la
 *     recherche et le rapprochement d'un accusé de réception ont besoin du
 *     numéro entier, l'affichage et l'export n'en ont pas besoin.
 *   - `remote_id` est l'identifiant rendu par Jasmin. C'est la seule prise
 *     pour rattacher un accusé de réception, qui arrive plus tard et ne
 *     connaît pas notre identifiant à nous.
 *   - `segments` est figé à l'envoi. Le recalculer depuis `content` donnerait
 *     le même compte aujourd'hui, mais un message dont le texte serait
 *     corrigé ne porterait plus le nombre réellement facturé.
 *   - `sent_by` est l'administrateur. Un envoi facturé sans auteur est un
 *     envoi que personne n'assume.
 *   - `kind` sépare l'envoi manuel du déclencheur automatique. Les deux
 *     n'appellent pas la même lecture quand la facture surprend.
 *   - aucune colonne ne porte d'identifiant de passerelle: `error_detail`
 *     reçoit la réponse de Jasmin déjà expurgée (voir internal/jasmin).
 *
 * `sms_suppressions` porte les numéros auxquels on n'écrit plus: un STOP, une
 * plainte, un numéro constaté invalide. C'est l'équivalent SMS de
 * `email_suppressions`, et il est obligatoire plutôt que facultatif: un SMS
 * commercial envoyé à quelqu'un qui a répondu STOP est une infraction, pas
 * une maladresse. La table est consultée avant chaque envoi non
 * transactionnel.
 *
 * Le statut 'simule' existe pour le mode test. Sans lui, un essai de
 * développement se rangerait en 'envoye' et gonflerait le compteur des
 * messages réellement partis.
 */
func (db *DB) migrateVersion27(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 27 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 27: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS sms_messages (
			id TEXT PRIMARY KEY,
			idempotency_key TEXT NOT NULL UNIQUE,
			service TEXT NOT NULL DEFAULT 'jasmin',
			recipient TEXT NOT NULL CHECK(length(recipient) BETWEEN 9 AND 16),
			recipient_hint TEXT NOT NULL DEFAULT '',
			content TEXT NOT NULL CHECK(length(content) BETWEEN 1 AND 1600),
			segments INTEGER NOT NULL DEFAULT 1 CHECK(segments >= 1),
			status TEXT NOT NULL DEFAULT 'en-attente'
				CHECK(status IN ('en-attente','envoye','livre','echoue','simule')),
			kind TEXT NOT NULL DEFAULT 'manuel'
				CHECK(kind IN ('manuel','test','automatique')),
			remote_id TEXT NOT NULL DEFAULT '',
			error_code TEXT NOT NULL DEFAULT '',
			error_detail TEXT NOT NULL DEFAULT '',
			sent_by TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		// La liste se lit presque toujours par statut et par date décroissante:
		// c'est l'écran d'accueil de la rubrique SMS.
		`CREATE INDEX IF NOT EXISTS idx_sms_messages_statut
			ON sms_messages(status, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_sms_messages_date
			ON sms_messages(created_at DESC)`,
		// Le numéro sert à deux lectures: la recherche depuis l'écran, et le
		// compte des envois récents qui borne l'anti-spam.
		`CREATE INDEX IF NOT EXISTS idx_sms_messages_destinataire
			ON sms_messages(recipient, created_at DESC)`,
		// Un accusé de réception arrive avec l'identifiant de Jasmin et rien
		// d'autre: sans cet index, chaque accusé balaierait toute la table.
		// Partiel, car la plupart des lignes n'en ont pas.
		`CREATE INDEX IF NOT EXISTS idx_sms_messages_distant
			ON sms_messages(remote_id) WHERE remote_id <> ''`,

		`CREATE TABLE IF NOT EXISTS sms_suppressions (
			phone TEXT PRIMARY KEY,
			reason TEXT NOT NULL CHECK(reason IN ('stop','plainte','invalide')),
			detail TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (27)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 27: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 27: %w", err)
	}
	return nil
}

// migrateVersion28 pose l'idempotence des paiements par prestataire.
//
// GeniusPay ne documente aucun mécanisme d'idempotence: ni en-tête
// « Idempotency-Key », ni référence fournie par le marchand, ni
// déduplication. Sa `reference` est engendrée par son serveur et ne revient
// que dans la réponse. Un POST de création qui expire en réseau laisse donc
// le marchand sans réponse ET sans moyen de savoir si la transaction
// existe: le rejouer, c'est risquer de débiter deux fois le client.
//
// D'où ces deux tables. `payment_intents` tient notre propre clé, décidée
// avant d'appeler qui que ce soit, et c'est elle qui rend l'opération
// rejouable sans danger: une seconde demande identique retombe sur la même
// ligne et rend la même URL de paiement. `payment_webhook_events` retient
// l'identifiant d'événement du prestataire, car un webhook est réémis et
// traiter deux fois un encaissement fausserait le registre.
//
// La table `payments` existante n'est pas touchée: elle reste le registre
// de ce qui a été réellement encaissé. Ces deux tables-ci sont l'avant du
// registre — la tentative, pas l'argent.
func (db *DB) migrateVersion28(ctx context.Context) error {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 28 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 28: %w", err)
	}
	defer tx.Rollback()

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS payment_intents (
			id TEXT PRIMARY KEY,
			idempotency_key TEXT NOT NULL UNIQUE,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
			provider TEXT NOT NULL DEFAULT 'geniuspay',
			provider_reference TEXT NOT NULL DEFAULT '',
			amount INTEGER NOT NULL CHECK(amount > 0),
			currency TEXT NOT NULL DEFAULT 'XOF',
			method TEXT NOT NULL DEFAULT '',
			checkout_url TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL DEFAULT 'creation'
				CHECK(status IN ('creation','incertain','en-cours','abouti','echoue','expire','annule')),
			attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
			error_code TEXT NOT NULL DEFAULT '',
			error_detail TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		// Une référence de prestataire ne doit désigner qu'une intention.
		// L'index est partiel car la référence reste vide tant que l'appel
		// n'a pas abouti, et plusieurs intentions peuvent être dans cet
		// état en même temps.
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_intents_reference
			ON payment_intents(provider, provider_reference)
			WHERE provider_reference <> ''`,
		`CREATE INDEX IF NOT EXISTS idx_payment_intents_order
			ON payment_intents(order_id, created_at DESC)`,
		// Sert la réconciliation: retrouver les intentions restées en l'air
		// après une coupure, sans parcourir toute la table.
		`CREATE INDEX IF NOT EXISTS idx_payment_intents_ouvertes
			ON payment_intents(status, created_at)
			WHERE status IN ('creation','incertain','en-cours')`,

		`CREATE TABLE IF NOT EXISTS payment_webhook_events (
			id TEXT PRIMARY KEY,
			provider TEXT NOT NULL DEFAULT 'geniuspay',
			event TEXT NOT NULL,
			provider_reference TEXT NOT NULL DEFAULT '',
			payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
			received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			processed_at TEXT NOT NULL DEFAULT '',
			outcome TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_reference
			ON payment_webhook_events(provider_reference, received_at DESC)`,

		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (28)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 28: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 28: %w", err)
	}
	return nil
}

// migrateVersion31 donne à la file d'envoi une adresse de réponse.
//
// Un message de cliente réexpédié à la maison part de l'adresse de la
// boutique, seule que le fournisseur autorise. Sans adresse de réponse propre
// au message, « Répondre » écrirait à la boutique elle-même et la cliente
// n'aurait jamais rien. La colonne vit dans la file, et non dans la mémoire
// du processus, pour survivre aux reprises et aux redémarrages.
func (db *DB) migrateVersion31(ctx context.Context) error {
	// La transaction est « immediate » : les services qui démarrent ensemble
	// passent ici un par un, et la lecture de version se fait sous le verrou.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 31: %w", err)
	}
	defer tx.Rollback()

	var version int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 31 {
		return nil
	}
	// Le test de colonne, plutôt que la seule version : une base recréée
	// depuis un schéma récent porterait déjà la colonne, et l'ALTER échouerait.
	exists, err := hasColumn(ctx, tx, "email_outbox", "reply_to")
	if err != nil {
		return err
	}
	if !exists {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE email_outbox ADD COLUMN reply_to TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("add email_outbox.reply_to: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO schema_migrations(version) VALUES (31)`); err != nil {
		return fmt.Errorf("record schema migration 31: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 31: %w", err)
	}
	return nil
}

// migrateVersion32 ouvre l'avis sur l'achat lui-même.
//
// Les avis produit disent si la crème tient ses promesses ; ils ne disent
// rien de la commande — le délai, l'emballage, le livreur, ce qu'on a
// répondu quand ça s'est mal passé. C'est pourtant ce qu'une visiteuse
// cherche avant un premier achat sur une boutique qu'elle ne connaît pas.
//
// Deux objets ici, et une raison pour chacun.
//
// `shop_reviews` porte un avis par commande, d'où l'index unique : une
// commande est une expérience d'achat, pas plusieurs. Les états sont ceux
// des avis produit (`pending`, `published`, `rejected`), afin qu'une seule
// grammaire de modération serve les deux.
//
// `orders.review_token_hash` donne à l'invitation son lien unique. Le jeton
// de suivi ne pouvait pas servir : il n'est rendu qu'une fois, à la création
// de la commande, et seule son empreinte est conservée — personne ne peut le
// relire pour écrire le courrier de livraison. Un jeton propre à l'avis est
// donc tiré à ce moment-là, et seule son empreinte est gardée ici, pour la
// même raison : une base lue par un tiers ne doit pas livrer les liens.
func (db *DB) migrateVersion32(ctx context.Context) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin schema migration 32: %w", err)
	}
	defer tx.Rollback()

	var version int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	if version >= 32 {
		return nil
	}

	exists, err := hasColumn(ctx, tx, "orders", "review_token_hash")
	if err != nil {
		return err
	}
	if !exists {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE orders ADD COLUMN review_token_hash TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("add orders.review_token_hash: %w", err)
		}
	}

	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS shop_reviews (
			id TEXT PRIMARY KEY,
			order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			customer_email TEXT NOT NULL,
			author_name TEXT NOT NULL,
			rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
			title TEXT NOT NULL DEFAULT '',
			body TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','rejected')),
			moderation_note TEXT NOT NULL DEFAULT '',
			reply TEXT NOT NULL DEFAULT '',
			reply_at TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			published_at TEXT
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_reviews_once ON shop_reviews(order_id)`,
		`CREATE INDEX IF NOT EXISTS idx_shop_reviews_public ON shop_reviews(status, created_at DESC)`,
		`INSERT OR IGNORE INTO schema_migrations(version) VALUES (32)`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply database schema migration 32: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit schema migration 32: %w", err)
	}
	return nil
}
