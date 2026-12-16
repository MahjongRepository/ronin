package store

import (
	"context"
	"errors"
	"fmt"
)

const tableSeats = 4

const (
	deleteUnfinishedSQL     = "DELETE FROM played_games WHERE id = ? AND ended_at IS NULL"
	deleteGameSQL           = "DELETE FROM played_games WHERE id = ?"
	selectSoloCandidatesSQL = "SELECT id, data FROM played_games WHERE ended_at IS NOT NULL ORDER BY id"
)

// SoloGame is a finished game one account played against three AI seats: Completed when it was
// played to its end, so a replay must have been stored for it; a failed one may hold one too.
type SoloGame struct {
	GameID    string
	Completed bool
}

// DiscardGame deletes the row of a game that leaves no record, claimed by its start and not
// finished since. A game already finished keeps its row, with a warning.
func (db *DB) DiscardGame(ctx context.Context, gameID string) error {
	result, err := db.conn.ExecContext(ctx, deleteUnfinishedSQL, gameID)
	if err != nil {
		return fmt.Errorf("discard game %s: %w", gameID, err)
	}

	deleted, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("discard game %s: %w", gameID, err)
	}

	if deleted == 0 {
		db.warnAlreadyFinished(gameID)
	}

	return nil
}

// SoloGames lists the finished games, whatever their end, whose standings name exactly one account,
// every other seat an AI one. A game still playing is not listed.
func (db *DB) SoloGames(ctx context.Context) ([]SoloGame, error) {
	rows, err := storedRows(ctx, db.conn, selectSoloCandidatesSQL)
	if err != nil {
		return nil, fmt.Errorf("read solo games: %w", err)
	}

	var solo []SoloGame
	for _, row := range rows {
		game, decodeErr := decodeGame(row.data)
		if decodeErr != nil {
			return nil, fmt.Errorf("read game %s: %w", row.id, decodeErr)
		}

		if !isSolo(game.Standings) {
			continue
		}

		completed := game.EndReason != nil && *game.EndReason == endCompleted
		solo = append(solo, SoloGame{GameID: row.id, Completed: completed})
	}

	return solo, nil
}

func isSolo(standings []standingJSON) bool {
	accounts := 0
	for _, standing := range standings {
		if standing.UserID != "" {
			accounts++
		}
	}

	return len(standings) == tableSeats && accounts == 1
}

// DeleteGames deletes the rows of gameIDs in one transaction, all or none.
func (db *DB) DeleteGames(ctx context.Context, gameIDs []string) (err error) {
	tx, err := db.conn.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("delete games: %w", err)
	}

	committed := false
	defer func() {
		if !committed {
			err = errors.Join(err, ignoreDone(tx.Rollback()))
		}
	}()

	for _, id := range gameIDs {
		_, err = tx.ExecContext(ctx, deleteGameSQL, id)
		if err != nil {
			return fmt.Errorf("delete game %s: %w", id, err)
		}
	}

	err = tx.Commit()
	if err != nil {
		return fmt.Errorf("delete games: %w", err)
	}

	committed = true

	return nil
}
