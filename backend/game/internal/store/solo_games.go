package store

import (
	"context"
	"fmt"
)

const deleteUnfinishedSQL = "DELETE FROM played_games WHERE id = ? AND ended_at IS NULL"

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

func isSolo(game playedGameJSON) bool {
	accounts := 0
	for _, standing := range game.Standings {
		if standing.UserID != "" {
			accounts++
		}
	}

	return len(game.Standings) == seatsOf(game.GameType) && accounts == 1
}
