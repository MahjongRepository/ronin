package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

const (
	selectPlayersTableSQL  = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'players'"
	selectHumanAccountsSQL = "SELECT id FROM players WHERE id IN (SELECT value FROM json_each(?)) " +
		"AND coalesce(json_extract(data, '$.account_type'), 'human') = 'human'"
	selectPlayerStatsSQL = "SELECT data FROM player_stats WHERE user_id = ? AND game_type = ?"
	upsertPlayerStatsSQL = "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?) " +
		"ON CONFLICT (user_id, game_type) DO UPDATE SET data = excluded.data"
)

type PlayerStats struct {
	Places           [4]int      `json:"places,omitzero"`
	FinalScoreTenths int         `json:"final_score_tenths,omitzero"`
	Negative         int         `json:"negative,omitzero"`
	Tobi             int         `json:"tobi,omitzero"`
	Rounds           int         `json:"rounds,omitzero"`
	WinsRiichi       int         `json:"wins_riichi,omitzero"`
	WinsOpen         int         `json:"wins_open,omitzero"`
	WinsDama         int         `json:"wins_dama,omitzero"`
	Tsumo            int         `json:"tsumo,omitzero"`
	DealIns          int         `json:"deal_ins,omitzero"`
	Riichi           int         `json:"riichi,omitzero"`
	Called           int         `json:"called,omitzero"`
	WinPoints        int         `json:"win_points,omitzero"`
	WinTurns         int         `json:"win_turns,omitzero"`
	MaxDealerRepeats int         `json:"max_dealer_repeats,omitzero"`
	Yaku             map[int]int `json:"yaku,omitzero"`
}

func (s PlayerStats) Merge(o PlayerStats) PlayerStats {
	merged := PlayerStats{
		FinalScoreTenths: s.FinalScoreTenths + o.FinalScoreTenths,
		Negative:         s.Negative + o.Negative,
		Tobi:             s.Tobi + o.Tobi,
		Rounds:           s.Rounds + o.Rounds,
		WinsRiichi:       s.WinsRiichi + o.WinsRiichi,
		WinsOpen:         s.WinsOpen + o.WinsOpen,
		WinsDama:         s.WinsDama + o.WinsDama,
		Tsumo:            s.Tsumo + o.Tsumo,
		DealIns:          s.DealIns + o.DealIns,
		Riichi:           s.Riichi + o.Riichi,
		Called:           s.Called + o.Called,
		WinPoints:        s.WinPoints + o.WinPoints,
		WinTurns:         s.WinTurns + o.WinTurns,
		MaxDealerRepeats: max(s.MaxDealerRepeats, o.MaxDealerRepeats),
	}
	for i := range merged.Places {
		merged.Places[i] = s.Places[i] + o.Places[i]
	}

	for _, yaku := range []map[int]int{s.Yaku, o.Yaku} {
		for id, n := range yaku {
			if merged.Yaku == nil {
				merged.Yaku = make(map[int]int)
			}

			merged.Yaku[id] += n
		}
	}

	return merged
}

func addPlayerStats(ctx context.Context, tx *sql.Tx, start GameStart, seatStats []PlayerStats) error {
	if seatStats == nil {
		return nil
	}

	userIDs := make([]string, 0, len(start.Seats))
	for _, player := range start.Seats {
		userIDs = append(userIDs, player.UserID)
	}

	humans, err := humanAccounts(ctx, tx, userIDs)
	if err != nil {
		return err
	}

	for seat, player := range start.Seats {
		if !humans[player.UserID] {
			continue
		}

		err = addSeatStats(ctx, tx, player.UserID, start.GameType, seatStats[seat])
		if err != nil {
			return err
		}
	}

	return nil
}

func addSeatStats(ctx context.Context, tx *sql.Tx, userID, gameType string, game PlayerStats) error {
	var stored PlayerStats
	var data string
	err := tx.QueryRowContext(ctx, selectPlayerStatsSQL, userID, gameType).Scan(&data)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return fmt.Errorf("read stats of %s: %w", userID, err)
	default:
		err = json.Unmarshal([]byte(data), &stored)
		if err != nil {
			return fmt.Errorf("decode stats of %s: %w", userID, err)
		}
	}

	merged, err := json.Marshal(stored.Merge(game))
	if err != nil {
		return fmt.Errorf("encode stats of %s: %w", userID, err)
	}

	_, err = tx.ExecContext(ctx, upsertPlayerStatsSQL, userID, gameType, string(merged))
	if err != nil {
		return fmt.Errorf("write stats of %s: %w", userID, err)
	}

	return nil
}

// humanAccounts returns which of userIDs are human accounts of the lobby's players table, none
// when the database has no players table.
func humanAccounts(ctx context.Context, q rowQuerier, userIDs []string) (humans map[string]bool, err error) {
	hasPlayers, err := hasPlayersTable(ctx, q)
	if err != nil || !hasPlayers {
		return nil, err
	}

	ids, err := json.Marshal(userIDs)
	if err != nil {
		return nil, fmt.Errorf("encode account ids: %w", err)
	}

	rows, err := q.QueryContext(ctx, selectHumanAccountsSQL, string(ids))
	if err != nil {
		return nil, fmt.Errorf("read human accounts: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	humans = make(map[string]bool)
	for rows.Next() {
		var id string
		err = rows.Scan(&id)
		if err != nil {
			return nil, fmt.Errorf("read human accounts: %w", err)
		}

		humans[id] = true
	}

	return humans, rows.Err()
}

func hasPlayersTable(ctx context.Context, q rowQuerier) (found bool, err error) {
	rows, err := q.QueryContext(ctx, selectPlayersTableSQL)
	if err != nil {
		return false, fmt.Errorf("find the players table: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	found = rows.Next()
	return found, rows.Err()
}
