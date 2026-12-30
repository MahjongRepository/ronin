package database_test

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
)

func open(t *testing.T, path string) *database.DB {
	t.Helper()
	db, err := database.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Open(%s): %v", path, err)
	}
	t.Cleanup(func() {
		closeErr := db.Close()
		if closeErr != nil {
			t.Errorf("close: %v", closeErr)
		}
	})

	return db
}

func exec(ctx context.Context, db *database.DB, query string) error {
	return db.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, query)
		return err
	})
}

func TestDB_WhenAWriteIsOpen_ShouldReadTheLastCommitWithoutWaiting(t *testing.T) {
	db := open(t, filepath.Join(t.TempDir(), "ronin.db"))
	err := exec(t.Context(), db, "CREATE TABLE games (id INTEGER); INSERT INTO games VALUES (1)")
	if err != nil {
		t.Fatal(err)
	}

	readCtx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	var during, after int
	err = db.Write(t.Context(), func(tx *sql.Tx) error {
		_, insertErr := tx.ExecContext(t.Context(), "INSERT INTO games VALUES (2)")
		if insertErr != nil {
			return insertErr
		}

		return db.QueryRowContext(readCtx, "SELECT count(*) FROM games").Scan(&during)
	})
	if err != nil {
		t.Fatalf("read under an open write: %v", err)
	}

	err = db.QueryRowContext(t.Context(), "SELECT count(*) FROM games").Scan(&after)
	if err != nil || during != 1 || after != 2 {
		t.Errorf("games during and after the write = %d, %d, %v; want 1, 2", during, after, err)
	}
}

func TestDB_WhenAReadWrites_ShouldRefuseIt(t *testing.T) {
	db := open(t, filepath.Join(t.TempDir(), "ronin.db"))
	err := exec(t.Context(), db, "CREATE TABLE games (id INTEGER)")
	if err != nil {
		t.Fatal(err)
	}

	var id int
	err = db.QueryRowContext(t.Context(), "INSERT INTO games VALUES (1) RETURNING id").Scan(&id)
	if err == nil {
		t.Error("a write outside Write succeeded")
	}
}

func TestOpenReadOnly_WhenTheFileIsMissing_ShouldFailWithoutCreatingIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.db")
	db, err := database.OpenReadOnly(path, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	err = db.PingContext(t.Context())
	if err == nil {
		t.Error("a missing file opened")
	}

	_, err = os.Stat(path)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("stat after the open = %v, want no file", err)
	}
}
