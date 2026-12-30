package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const selectFinishedOutsideTournamentsSQL = "SELECT id, data FROM played_games WHERE ended_at IS NOT NULL " +
	"AND NOT EXISTS (SELECT 1 FROM tournament_of_game WHERE game_id = played_games.id) ORDER BY id"

type BotRenames struct {
	GameID    string
	Completed bool
	Seats     []SeatRename
	RowErr    error
}

type SeatRename struct {
	Seat     int
	Old      string
	New      string
	standing int
}

func (db *DB) BotRenames(ctx context.Context) ([]BotRenames, error) {
	err := requireLobbyViews(ctx, db.conn)
	if err != nil {
		return nil, err
	}

	bots, err := readPairs[playerstats.Opponents](ctx, db.conn, selectBotsSQL)
	if err != nil {
		return nil, fmt.Errorf("read the bot accounts: %w", err)
	}

	rows, err := storedRows(ctx, db.conn, selectFinishedOutsideTournamentsSQL)
	if err != nil {
		return nil, fmt.Errorf("read the finished games: %w", err)
	}

	var games []BotRenames
	for _, row := range rows {
		var game playedGameJSON
		err = json.Unmarshal([]byte(row.data), &game)
		if err != nil {
			games = append(games, BotRenames{GameID: row.id, RowErr: fmt.Errorf("%w: %w", errRowData, err)})
			continue
		}

		seats := levelNamesOf(game.Standings, bots)
		if len(seats) > 0 {
			completed := game.EndReason != nil && *game.EndReason == endCompleted
			games = append(games, BotRenames{GameID: row.id, Completed: completed, Seats: seats})
		}
	}

	return games, nil
}

func levelNamesOf(standings []standingJSON, bots map[string]playerstats.Opponents) []SeatRename {
	taken := make(map[string]bool, len(standings))
	inSeatOrder := make([]int, len(standings))
	for i, standing := range standings {
		taken[standing.Name] = true
		inSeatOrder[i] = i
	}

	slices.SortStableFunc(inSeatOrder, func(a, b int) int { return cmp.Compare(standings[a].Seat, standings[b].Seat) })

	var renames []SeatRename
	used := map[string]int{}
	for _, i := range inSeatOrder {
		standing := standings[i]
		levelID, isLevel := playerstats.LevelID(bots[standing.UserID])
		if !isLevel || levelInBotName.MatchString(standing.Name) {
			continue
		}

		name := ""
		for name == "" || taken[name] {
			used[levelID]++
			name = levelID + "-" + strconv.Itoa(used[levelID])
		}

		renames = append(renames, SeatRename{Seat: standing.Seat, Old: standing.Name, New: name, standing: i})
	}

	return renames
}

func (db *DB) RenameBots(ctx context.Context, game BotRenames) error {
	var args []any
	for _, seat := range game.Seats {
		args = append(args, fmt.Sprintf("$.standings[%d].name", seat.standing), seat.New)
	}

	query := "UPDATE played_games SET data = json_set(data" + strings.Repeat(", ?, ?", len(game.Seats)) + ") WHERE id = ?"
	err := db.conn.Write(ctx, func(tx *sql.Tx) error {
		_, writeErr := tx.ExecContext(ctx, query, append(args, game.GameID)...)
		return writeErr
	})
	if err != nil {
		return fmt.Errorf("rename the bots in the row of game %s: %w", game.GameID, err)
	}

	return nil
}
