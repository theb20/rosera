package database

import (
	"context"
	"path/filepath"
	"testing"
)

// Une base créée avant orders.vat doit recevoir la colonne à l'ouverture.
func TestOpenAddsVatToExistingDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rosera.sqlite")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		`ALTER TABLE orders DROP COLUMN vat`,
		`DELETE FROM schema_migrations WHERE version >= 29`,
	} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()

	db, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(context.Background(), `SELECT vat FROM orders`); err != nil {
		t.Fatalf("orders.vat absente après réouverture : %v", err)
	}
}
