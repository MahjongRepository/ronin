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

CREATE TABLE IF NOT EXISTS player_ranks (
    user_id TEXT NOT NULL,
    seats INTEGER NOT NULL,
    rank TEXT NOT NULL,
    points INTEGER NOT NULL,
    lasts_in_a_row INTEGER NOT NULL,
    solo_games INTEGER NOT NULL,
    solo_places INTEGER NOT NULL,
    people_games INTEGER NOT NULL,
    people_places INTEGER NOT NULL,
    PRIMARY KEY (user_id, seats)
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

	err = createSchema(ctx, conn, path, schemaSQL)
	if err != nil {
		return nil, err
	}

	return &DB{conn: conn, logger: logger}, nil
}

func createSchema(ctx context.Context, conn *database.DB, path, schema string) error {
	err := conn.Write(ctx, func(tx *sql.Tx) error {
		_, schemaErr := tx.ExecContext(ctx, schema)
		return schemaErr
	})
	if err != nil {
		return errors.Join(fmt.Errorf("create schema in %s: %w", path, err), conn.Close())
	}

	return nil
}

// Close waits for the statements already running and closes the database.
func (db *DB) Close() error {
	return db.conn.Close()
}
