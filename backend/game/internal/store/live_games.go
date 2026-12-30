package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

const (
	insertLiveGameSQL      = "INSERT INTO live_games (game_id, build, start, state) VALUES (?, ?, ?, ?)"
	insertLiveGameStepSQL  = "INSERT INTO live_game_steps (game_id, seq, step) VALUES (?, ?, ?)"
	updateLiveGameStateSQL = "UPDATE live_games SET state = ? WHERE game_id = ?"
	deleteLiveGameSQL      = "DELETE FROM live_games WHERE game_id = ?"
	deleteLiveGameStepsSQL = "DELETE FROM live_game_steps WHERE game_id = ?"
	selectLiveGamesSQL     = "SELECT live.game_id, live.build, live.start, live.state FROM live_games AS live " +
		"JOIN played_games AS played ON played.id = live.game_id " +
		"WHERE live.build = ? AND played.ended_at IS NULL ORDER BY live.game_id"
	selectLiveGameStepsSQL = "SELECT step FROM live_game_steps WHERE game_id = ? ORDER BY seq"
)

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

func (db *DB) SaveLiveGame(ctx context.Context, game LiveGame) error {
	err := db.conn.Write(ctx, func(tx *sql.Tx) error {
		_, insertErr := tx.ExecContext(ctx, insertLiveGameSQL, game.GameID, game.Build, game.Start, game.State)
		return insertErr
	})
	if err != nil {
		return fmt.Errorf("save live game %s: %w", game.GameID, err)
	}

	return nil
}

func (db *DB) AppendLiveGame(ctx context.Context, gameID string, firstSeq int, steps [][]byte, state []byte) error {
	err := db.conn.Write(ctx, func(tx *sql.Tx) error {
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

func (db *DB) DropLiveGame(ctx context.Context, gameID string) error {
	err := db.conn.Write(ctx, func(tx *sql.Tx) error {
		return dropLiveGame(ctx, tx, gameID)
	})
	if err != nil {
		return fmt.Errorf("drop live game %s: %w", gameID, err)
	}

	return nil
}

func dropLiveGame(ctx context.Context, tx *sql.Tx, gameID string) error {
	_, err := tx.ExecContext(ctx, deleteLiveGameStepsSQL, gameID)
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(ctx, deleteLiveGameSQL, gameID)
	return err
}

func (db *DB) LiveGames(ctx context.Context, build string) ([]SavedGame, error) {
	games, err := db.liveGamesWithoutSteps(ctx, build)
	if err != nil {
		return nil, fmt.Errorf("read live games: %w", err)
	}

	saved := make([]SavedGame, 0, len(games))
	for _, game := range games {
		steps, stepsErr := db.liveGameSteps(ctx, game.GameID)
		if stepsErr != nil {
			return nil, fmt.Errorf("read steps of live game %s: %w", game.GameID, stepsErr)
		}

		saved = append(saved, SavedGame{LiveGame: game, Steps: steps})
	}

	return saved, nil
}

func (db *DB) liveGamesWithoutSteps(ctx context.Context, build string) (games []LiveGame, err error) {
	rows, err := db.conn.QueryContext(ctx, selectLiveGamesSQL, build)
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

func (db *DB) liveGameSteps(ctx context.Context, gameID string) (steps [][]byte, err error) {
	rows, err := db.conn.QueryContext(ctx, selectLiveGameStepsSQL, gameID)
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
