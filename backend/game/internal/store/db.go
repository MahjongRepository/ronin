package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"github.com/MahjongRepository/ronin/backend/internal/dbfile"
)

const (
	databaseDirMode = 0o750
	busyTimeout     = 5 * time.Second
)

const schemaSQL = `CREATE TABLE IF NOT EXISTS played_games (
    id TEXT PRIMARY KEY,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    end_reason TEXT,
    data TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_played_games_started_at
    ON played_games (started_at DESC);

CREATE TABLE IF NOT EXISTS player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    opponents TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, opponents)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS player_recent_places (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    places TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS player_achievements (
    user_id TEXT PRIMARY KEY,
    progress BLOB NOT NULL,
    days BLOB NOT NULL
) WITHOUT ROWID;
`

// DB is the shared SQLite database, open for the game server's writes. It is safe for concurrent
// use; its one connection runs one statement at a time, in WAL mode with a 5 s busy timeout.
type DB struct {
	conn   *sql.DB
	logger *slog.Logger
}

func Open(ctx context.Context, path string, logger *slog.Logger) (*DB, error) {
	if strings.Contains(path, "?") {
		return nil, fmt.Errorf("open database %s: %w", path, dbfile.ErrDatabasePath)
	}

	dir := filepath.Dir(path)
	err := os.MkdirAll(dir, databaseDirMode)
	if err != nil {
		return nil, fmt.Errorf("create database directory %s: %w", dir, err)
	}

	dsn := fmt.Sprintf("%s?_busy_timeout=%d&_journal_mode=WAL&_foreign_keys=1", path, busyTimeout.Milliseconds())
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", path, err)
	}

	conn.SetMaxOpenConns(1)

	_, err = conn.ExecContext(ctx, schemaSQL)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("create schema in %s: %w", path, err), conn.Close())
	}

	dbfile.HardenPermissions(path, logger)

	return &DB{conn: conn, logger: logger}, nil
}

// Close waits for the statements already running and closes the database.
func (db *DB) Close() error {
	return db.conn.Close()
}
