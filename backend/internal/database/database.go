package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const (
	fileMode       = 0o600
	dirMode        = 0o750
	busyTimeout    = 5 * time.Second
	readerPoolSize = 4
)

var errPath = errors.New("database path holds a '?'")

// DB is the SQLite file the lobby and the game server share. Reads run on their own connections and
// see the last commit, so none waits for a write of either process; a write goes through Write alone.
type DB struct {
	writer  *sql.DB
	readers *sql.DB
}

func Open(ctx context.Context, path string, logger *slog.Logger) (*DB, error) {
	return open(ctx, path, "FULL", logger)
}

func OpenFlushedByCaller(ctx context.Context, path string, logger *slog.Logger) (*DB, error) {
	return open(ctx, path, "NORMAL", logger)
}

func open(ctx context.Context, path, synchronous string, logger *slog.Logger) (*DB, error) {
	if strings.Contains(path, "?") {
		return nil, fmt.Errorf("open database %s: %w", path, errPath)
	}

	dir := filepath.Dir(path)
	err := os.MkdirAll(dir, dirMode)
	if err != nil {
		return nil, fmt.Errorf("create database directory %s: %w", dir, err)
	}

	dsn := fmt.Sprintf("%s?_busy_timeout=%d&_foreign_keys=1", path, busyTimeout.Milliseconds())
	writer, err := openPool(ctx, dsn+"&_journal_mode=WAL&_txlock=immediate&_synchronous="+synchronous, 1)
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", path, err)
	}

	hardenPermissions(path, logger)

	readers, err := openPool(ctx, dsn+"&_query_only=1", readerPoolSize)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("open database %s for reads: %w", path, err), writer.Close())
	}

	return &DB{writer: writer, readers: readers}, nil
}

func openPool(ctx context.Context, dsn string, size int) (*sql.DB, error) {
	pool, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}

	pool.SetMaxOpenConns(size)
	pool.SetMaxIdleConns(size)

	err = pool.PingContext(ctx)
	if err != nil {
		return nil, errors.Join(err, pool.Close())
	}

	return pool, nil
}

func OpenReadOnly(path string, busyTimeout time.Duration) (*sql.DB, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", path, err)
	}

	conn, err := sql.Open("sqlite", fmt.Sprintf("file:%s?mode=ro&_busy_timeout=%d",
		(&url.URL{Path: absolute}).EscapedPath(), busyTimeout.Milliseconds()))
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", path, err)
	}

	return conn, nil
}

func (db *DB) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return db.readers.QueryContext(ctx, query, args...)
}

func (db *DB) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	return db.readers.QueryRowContext(ctx, query, args...)
}

func (db *DB) PrepareRead(ctx context.Context, query string) (*sql.Stmt, error) {
	return db.readers.PrepareContext(ctx, query)
}

func (db *DB) Write(ctx context.Context, write func(tx *sql.Tx) error) (err error) {
	tx, err := db.writer.BeginTx(ctx, nil)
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

func (db *DB) Flush(ctx context.Context) error {
	_, err := db.readers.ExecContext(ctx, "PRAGMA wal_checkpoint(PASSIVE)")
	return err
}

func (db *DB) Close() error {
	return errors.Join(db.readers.Close(), db.writer.Close())
}

func hardenPermissions(path string, logger *slog.Logger) {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		file := path + suffix
		err := os.Chmod(file, fileMode)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			logger.Warn("could not set file permissions",
				"permissions", fmt.Sprintf("%O", fileMode), "path", file, "error", err)
		}
	}
}
