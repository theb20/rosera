package main

import (
	"context"
	"database/sql"
	"fmt"
)

func migrateMerchantDB(ctx context.Context, db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS merchant_accounts (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL UNIQUE,
			name TEXT NOT NULL,
			password_hash TEXT NOT NULL,
			password_salt TEXT NOT NULL,
			password_iterations INTEGER NOT NULL,
			status TEXT NOT NULL CHECK(status IN ('active','suspended')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			last_login_at TIMESTAMPTZ
		)`,
		`CREATE TABLE IF NOT EXISTS merchant_sessions (
			token_hash TEXT PRIMARY KEY,
			merchant_id TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			expires_at TIMESTAMPTZ NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_merchant_sessions_expiry ON merchant_sessions(expires_at)`,
		`CREATE TABLE IF NOT EXISTS merchant_catalogs (
			merchant_id TEXT PRIMARY KEY REFERENCES merchant_accounts(id) ON DELETE CASCADE,
			current_published_revision_id TEXT
		)`,
		`CREATE TABLE IF NOT EXISTS merchant_catalog_revisions (
			id TEXT PRIMARY KEY,
			merchant_id TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
			version INTEGER NOT NULL,
			status TEXT NOT NULL CHECK(status IN ('draft','submitted','in_review','pending_approval','approved','rejected','published')),
			review_note TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			submitted_at TIMESTAMPTZ,
			published_at TIMESTAMPTZ,
			UNIQUE(merchant_id, version)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_merchant_revisions_status ON merchant_catalog_revisions(status, updated_at DESC)`,
		`CREATE TABLE IF NOT EXISTS merchant_products (
			id TEXT PRIMARY KEY,
			public_id TEXT NOT NULL,
			merchant_id TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
			revision_id TEXT NOT NULL REFERENCES merchant_catalog_revisions(id) ON DELETE CASCADE,
			sku TEXT NOT NULL,
			name TEXT NOT NULL,
			brand TEXT NOT NULL,
			category_id TEXT NOT NULL,
			subcategory_id TEXT NOT NULL,
			type_id TEXT NOT NULL DEFAULT '',
			description TEXT NOT NULL,
			price BIGINT NOT NULL CHECK(price > 0),
			promo_price BIGINT CHECK(promo_price IS NULL OR (promo_price > 0 AND promo_price < price)),
			stock INTEGER NOT NULL CHECK(stock >= 0),
			variants JSONB NOT NULL DEFAULT '[]'::jsonb,
			images JSONB NOT NULL DEFAULT '[]'::jsonb,
			validation_status TEXT NOT NULL DEFAULT 'draft',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			UNIQUE(revision_id, sku),
			UNIQUE(revision_id, public_id)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_merchant_products_revision ON merchant_products(merchant_id, revision_id)`,
		`CREATE TABLE IF NOT EXISTS merchant_images (
			id TEXT PRIMARY KEY,
			merchant_id TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
			storage_key TEXT NOT NULL UNIQUE,
			content_type TEXT NOT NULL,
			public_url TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)`,
		`CREATE TABLE IF NOT EXISTS merchant_audit_events (
			id TEXT PRIMARY KEY,
			actor_type TEXT NOT NULL CHECK(actor_type IN ('merchant','admin')),
			actor_id TEXT NOT NULL,
			action TEXT NOT NULL,
			resource_id TEXT NOT NULL DEFAULT '',
			details JSONB NOT NULL DEFAULT '{}'::jsonb,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)`,
	}
	for _, statement := range statements {
		if _, err := db.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("apply merchant schema: %w", err)
		}
	}
	return nil
}
