package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"

	"github.com/MahjongRepository/ronin/backend/internal/database"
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

CREATE TABLE IF NOT EXISTS live_games (
    game_id TEXT PRIMARY KEY,
    build TEXT NOT NULL,
    start BLOB NOT NULL,
    state BLOB NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS live_game_steps (
    game_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    step BLOB NOT NULL,
    PRIMARY KEY (game_id, seq)
) WITHOUT ROWID;
`

type DB struct {
	conn   *database.DB
	logger *slog.Logger
}

func Open(ctx context.Context, path string, logger *slog.Logger) (*DB, error) {
	conn, err := database.Open(ctx, path, logger)
	if err != nil {
		return nil, err
	}

	err = conn.Write(ctx, func(tx *sql.Tx) error {
		_, schemaErr := tx.ExecContext(ctx, schemaSQL)
		return schemaErr
	})
	if err != nil {
		return nil, errors.Join(fmt.Errorf("create schema in %s: %w", path, err), conn.Close())
	}

	return &DB{conn: conn, logger: logger}, nil
}

// Close waits for the statements already running and closes the database.
func (db *DB) Close() error {
	return db.conn.Close()
}
