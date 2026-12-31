package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
)

const liveGamesSchemaSQL = `CREATE TABLE IF NOT EXISTS live_games (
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

const (
	insertLiveGameSQL      = "INSERT INTO live_games (game_id, build, start, state) VALUES (?, ?, ?, ?)"
	insertLiveGameStepSQL  = "INSERT INTO live_game_steps (game_id, seq, step) VALUES (?, ?, ?)"
	updateLiveGameStateSQL = "UPDATE live_games SET state = ? WHERE game_id = ?"
	deleteLiveGameSQL      = "DELETE FROM live_games WHERE game_id = ?"
	deleteLiveGameStepsSQL = "DELETE FROM live_game_steps WHERE game_id = ?"
	selectLiveGamesSQL     = "SELECT game_id, build, start, state FROM live_games ORDER BY game_id"
	selectLiveGameStepsSQL = "SELECT step FROM live_game_steps WHERE game_id = ? ORDER BY seq"
)

type LiveGames struct {
	conn   *database.DB
	logger *slog.Logger
}

type LiveGame struct {
	GameID string
	Build  string
	Start  []byte
	State  []byte
}

type SavedGame struct {
	LiveGame

	Steps [][]byte
}

func OpenLiveGames(ctx context.Context, path string, logger *slog.Logger) (*LiveGames, error) {
	conn, err := database.OpenFlushedByCaller(ctx, path, logger)
	if err != nil {
		return nil, err
	}

	err = createSchema(ctx, conn, path, liveGamesSchemaSQL)
	if err != nil {
		return nil, err
	}

	return &LiveGames{conn: conn, logger: logger}, nil
}

func (l *LiveGames) FlushEvery(ctx context.Context, interval time.Duration) (stop func()) {
	ctx, cancel := context.WithCancel(ctx)
	var flushing sync.WaitGroup
	flushing.Go(func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()

		failing := false
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}

			err := l.conn.Flush(ctx)
			if err != nil && !failing && ctx.Err() == nil {
				l.logger.Error("saved games are not flushed to disk", "error", err)
			}
			failing = err != nil
		}
	})

	return func() {
		cancel()
		flushing.Wait()
	}
}

func (l *LiveGames) Close() error {
	return l.conn.Close()
}

func (l *LiveGames) Save(ctx context.Context, game LiveGame) error {
	err := l.conn.Write(ctx, func(tx *sql.Tx) error {
		_, insertErr := tx.ExecContext(ctx, insertLiveGameSQL, game.GameID, game.Build, game.Start, game.State)
		return insertErr
	})
	if err != nil {
		return fmt.Errorf("save live game %s: %w", game.GameID, err)
	}

	return nil
}

func (l *LiveGames) Append(ctx context.Context, gameID string, firstSeq int, steps [][]byte, state []byte) error {
	err := l.conn.Write(ctx, func(tx *sql.Tx) error {
		for i, step := range steps {
			_, insertErr := tx.ExecContext(ctx, insertLiveGameStepSQL, gameID, firstSeq+i, step)
			if insertErr != nil {
				return insertErr
			}
		}

		_, updateErr := tx.ExecContext(ctx, updateLiveGameStateSQL, state, gameID)
		return updateErr
	})
	if err != nil {
		return fmt.Errorf("append to live game %s: %w", gameID, err)
	}

	return nil
}

func (l *LiveGames) Drop(ctx context.Context, gameID string) error {
	err := l.conn.Write(ctx, func(tx *sql.Tx) error {
		_, stepsErr := tx.ExecContext(ctx, deleteLiveGameStepsSQL, gameID)
		if stepsErr != nil {
			return stepsErr
		}

		_, gameErr := tx.ExecContext(ctx, deleteLiveGameSQL, gameID)
		return gameErr
	})
	if err != nil {
		return fmt.Errorf("drop live game %s: %w", gameID, err)
	}

	return nil
}

func (l *LiveGames) Saved(ctx context.Context, build string, gameIDs []string) ([]SavedGame, error) {
	games, err := l.withoutSteps(ctx)
	if err != nil {
		return nil, fmt.Errorf("read live games: %w", err)
	}

	saved := make([]SavedGame, 0, len(games))
	for _, game := range games {
		if game.Build != build || !slices.Contains(gameIDs, game.GameID) {
			continue
		}

		steps, stepsErr := l.steps(ctx, game.GameID)
		if stepsErr != nil {
			return nil, fmt.Errorf("read steps of live game %s: %w", game.GameID, stepsErr)
		}

		saved = append(saved, SavedGame{LiveGame: game, Steps: steps})
	}

	return saved, nil
}

func (l *LiveGames) DropExcept(ctx context.Context, gameIDs []string) error {
	games, err := l.withoutSteps(ctx)
	if err != nil {
		return fmt.Errorf("read live games: %w", err)
	}

	for _, game := range games {
		if slices.Contains(gameIDs, game.GameID) {
			continue
		}

		err = l.Drop(ctx, game.GameID)
		if err != nil {
			return err
		}
	}

	return nil
}

func (l *LiveGames) withoutSteps(ctx context.Context) (games []LiveGame, err error) {
	rows, err := l.conn.QueryContext(ctx, selectLiveGamesSQL)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var game LiveGame
		err = rows.Scan(&game.GameID, &game.Build, &game.Start, &game.State)
		if err != nil {
			return nil, err
		}

		games = append(games, game)
	}

	return games, rows.Err()
}

func (l *LiveGames) steps(ctx context.Context, gameID string) (steps [][]byte, err error) {
	rows, err := l.conn.QueryContext(ctx, selectLiveGameStepsSQL, gameID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var step []byte
		err = rows.Scan(&step)
		if err != nil {
			return nil, err
		}

		steps = append(steps, step)
	}

	return steps, rows.Err()
}
