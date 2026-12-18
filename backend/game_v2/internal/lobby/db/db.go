package db

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/store"
)

const (
	fileMode    = 0o600
	dirMode     = 0o750
	busyTimeout = 5 * time.Second
)

const ledgerSQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at REAL NOT NULL
);`

//go:embed migrations/*.sql
var migrations embed.FS

func Open(ctx context.Context, dbPath string, logger *slog.Logger) (*sql.DB, error) {
	if strings.Contains(dbPath, "?") {
		return nil, fmt.Errorf("open database %s: %w", dbPath, store.ErrDatabasePath)
	}

	dir := filepath.Dir(dbPath)
	err := os.MkdirAll(dir, dirMode)
	if err != nil {
		return nil, fmt.Errorf("create database directory %s: %w", dir, err)
	}

	dsn := fmt.Sprintf("%s?_busy_timeout=%d&_journal_mode=WAL&_foreign_keys=1&_txlock=immediate",
		dbPath, busyTimeout.Milliseconds())
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", dbPath, err)
	}

	conn.SetMaxOpenConns(1)

	applied, err := migrate(ctx, conn, time.Now())
	if err != nil {
		return nil, errors.Join(fmt.Errorf("migrate %s: %w", dbPath, err), conn.Close())
	}

	if len(applied) > 0 {
		logger.Info("database migrated", "migrations", applied)
	}

	hardenPermissions(dbPath, logger)

	return conn, nil
}

func Write(ctx context.Context, conn *sql.DB, write func(*sql.Tx) error) (err error) {
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin write: %w", err)
	}
	defer func() {
		rollbackErr := tx.Rollback()
		if !errors.Is(rollbackErr, sql.ErrTxDone) {
			err = errors.Join(err, rollbackErr)
		}
	}()

	err = write(tx)
	if err != nil {
		return err
	}

	return tx.Commit()
}

func migrate(ctx context.Context, conn *sql.DB, now time.Time) ([]string, error) {
	var applied []string
	err := Write(ctx, conn, func(tx *sql.Tx) error {
		var applyErr error
		applied, applyErr = applyPending(ctx, tx, now)
		return applyErr
	})

	return applied, err
}

func applyPending(ctx context.Context, tx *sql.Tx, now time.Time) ([]string, error) {
	done, err := ledger(ctx, tx)
	if err != nil {
		return nil, err
	}

	files, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return nil, err
	}

	var applied []string
	for _, file := range files {
		stem := strings.TrimSuffix(path.Base(file), ".sql")
		if done[stem] {
			continue
		}

		script, readErr := migrations.ReadFile(file)
		if readErr != nil {
			return nil, readErr
		}

		_, err = tx.ExecContext(ctx, string(script))
		if err != nil {
			return nil, fmt.Errorf("apply %s: %w", stem, err)
		}

		applied = append(applied, stem)
	}

	appliedAt := float64(now.UnixMicro()) / 1e6
	for _, stem := range applied {
		_, err = tx.ExecContext(ctx, "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", stem, appliedAt)
		if err != nil {
			return nil, fmt.Errorf("record %s: %w", stem, err)
		}
	}

	return applied, nil
}

func ledger(ctx context.Context, tx *sql.Tx) (done map[string]bool, err error) {
	_, err = tx.ExecContext(ctx, ledgerSQL)
	if err != nil {
		return nil, fmt.Errorf("create ledger: %w", err)
	}

	rows, err := tx.QueryContext(ctx, "SELECT name FROM schema_migrations")
	if err != nil {
		return nil, fmt.Errorf("read ledger: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	done = make(map[string]bool)
	for rows.Next() {
		var name string
		err = rows.Scan(&name)
		if err != nil {
			return nil, fmt.Errorf("read ledger: %w", err)
		}

		done[name] = true
	}

	return done, rows.Err()
}

func hardenPermissions(dbPath string, logger *slog.Logger) {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		file := dbPath + suffix
		err := os.Chmod(file, fileMode)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			logger.Warn("could not set file permissions",
				"permissions", fmt.Sprintf("%O", fileMode), "path", file, "error", err)
		}
	}
}
