package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
)

const (
	selectPlayersTableSQL = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'players'"
	selectAccountsSQL     = "SELECT id FROM players WHERE id IN (SELECT value FROM json_each(?))"
	selectPlayerStatsSQL  = "SELECT data FROM player_stats WHERE user_id = ? AND game_type = ?"
	upsertPlayerStatsSQL  = "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?) " +
		"ON CONFLICT (user_id, game_type) DO UPDATE SET data = excluded.data"
	selectCompletedGamesSQL = "SELECT id, data FROM played_games WHERE end_reason = 'completed' ORDER BY id"
	deletePlayerStatsSQL    = "DELETE FROM player_stats"
	insertPlayerStatsSQL    = "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?)"
)

var ErrNoPlayersTable = errors.New("the database has no players table")

var ErrSnapshotChanged = errors.New("a completed game of the snapshot is no longer stored")

type CompletedGame struct {
	GameID   string
	GameType string
	UserIDs  map[int]string
}

type StatsKey struct {
	UserID   string
	GameType string
}

type StatsTotals map[StatsKey]PlayerStats

type FoldGames func(games []CompletedGame) (StatsTotals, error)

type PlayerStats struct {
	Places           [4]int         `json:"places,omitzero"`
	FinalScoreTenths int            `json:"final_score_tenths,omitzero"`
	Negative         int            `json:"negative,omitzero"`
	Tobi             int            `json:"tobi,omitzero"`
	Rounds           int            `json:"rounds,omitzero"`
	WinsRiichi       int            `json:"wins_riichi,omitzero"`
	WinsOpen         int            `json:"wins_open,omitzero"`
	WinsDama         int            `json:"wins_dama,omitzero"`
	Tsumo            int            `json:"tsumo,omitzero"`
	DealIns          int            `json:"deal_ins,omitzero"`
	Riichi           int            `json:"riichi,omitzero"`
	Called           int            `json:"called,omitzero"`
	WinPoints        int            `json:"win_points,omitzero"`
	WinTurns         int            `json:"win_turns,omitzero"`
	MaxDealerRepeats int            `json:"max_dealer_repeats,omitzero"`
	Yaku             map[int]int    `json:"yaku,omitzero"`
	ExhaustiveDraws  int            `json:"exhaustive_draws,omitzero"`
	TenpaiAtDraw     int            `json:"tenpai_at_draw,omitzero"`
	DealInPoints     int            `json:"deal_in_points,omitzero"`
	RiichiDealIns    int            `json:"riichi_deal_ins,omitzero"`
	CalledDealIns    int            `json:"called_deal_ins,omitzero"`
	ScoreDelta       int            `json:"score_delta,omitzero"`
	WinLimits        map[string]int `json:"win_limits,omitzero"`
	WinHan           int            `json:"win_han,omitzero"`
	DealerRounds     int            `json:"dealer_rounds,omitzero"`
	DealerWins       int            `json:"dealer_wins,omitzero"`
	RiichiChasing    int            `json:"riichi_chasing,omitzero"`
	RiichiChased     int            `json:"riichi_chased,omitzero"`
	RiichiTurns      int            `json:"riichi_turns,omitzero"`
	WinsUradora      int            `json:"wins_uradora,omitzero"`
	RiichiMultiWait  int            `json:"riichi_multi_wait,omitzero"`
	RiichiFuriten    int            `json:"riichi_furiten,omitzero"`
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
		ExhaustiveDraws:  s.ExhaustiveDraws + o.ExhaustiveDraws,
		TenpaiAtDraw:     s.TenpaiAtDraw + o.TenpaiAtDraw,
		DealInPoints:     s.DealInPoints + o.DealInPoints,
		RiichiDealIns:    s.RiichiDealIns + o.RiichiDealIns,
		CalledDealIns:    s.CalledDealIns + o.CalledDealIns,
		ScoreDelta:       s.ScoreDelta + o.ScoreDelta,
		WinHan:           s.WinHan + o.WinHan,
		DealerRounds:     s.DealerRounds + o.DealerRounds,
		DealerWins:       s.DealerWins + o.DealerWins,
		RiichiChasing:    s.RiichiChasing + o.RiichiChasing,
		RiichiChased:     s.RiichiChased + o.RiichiChased,
		RiichiTurns:      s.RiichiTurns + o.RiichiTurns,
		WinsUradora:      s.WinsUradora + o.WinsUradora,
		RiichiMultiWait:  s.RiichiMultiWait + o.RiichiMultiWait,
		RiichiFuriten:    s.RiichiFuriten + o.RiichiFuriten,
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

	for _, limits := range []map[string]int{s.WinLimits, o.WinLimits} {
		for limit, n := range limits {
			if merged.WinLimits == nil {
				merged.WinLimits = make(map[string]int)
			}

			merged.WinLimits[limit] += n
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

	accounts, err := registeredAccounts(ctx, tx, userIDs)
	if err != nil {
		return err
	}

	for seat, player := range start.Seats {
		if !accounts[player.UserID] {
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

// registeredAccounts returns which of userIDs are accounts of the lobby's players table, humans and
// bots alike, none when the database has no players table.
func registeredAccounts(ctx context.Context, q rowQuerier, userIDs []string) (accounts map[string]bool, err error) {
	hasPlayers, err := hasPlayersTable(ctx, q)
	if err != nil || !hasPlayers {
		return nil, err
	}

	ids, err := json.Marshal(userIDs)
	if err != nil {
		return nil, fmt.Errorf("encode account ids: %w", err)
	}

	rows, err := q.QueryContext(ctx, selectAccountsSQL, string(ids))
	if err != nil {
		return nil, fmt.Errorf("read accounts: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	accounts = make(map[string]bool)
	for rows.Next() {
		var id string
		err = rows.Scan(&id)
		if err != nil {
			return nil, fmt.Errorf("read accounts: %w", err)
		}

		accounts[id] = true
	}

	return accounts, rows.Err()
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

func (db *DB) CompletedGames(ctx context.Context) ([]CompletedGame, error) {
	return completedGames(ctx, db.conn)
}

func completedGames(ctx context.Context, q rowQuerier) ([]CompletedGame, error) {
	rows, err := storedRows(ctx, q, selectCompletedGamesSQL)
	if err != nil {
		return nil, fmt.Errorf("read completed games: %w", err)
	}

	games := make([]CompletedGame, 0, len(rows))
	for _, row := range rows {
		game, decodeErr := decodeGame(row.data)
		if decodeErr != nil {
			return nil, fmt.Errorf("read completed game %s: %w", row.id, decodeErr)
		}

		userIDs := make(map[int]string, len(game.Standings))
		for _, standing := range game.Standings {
			userIDs[standing.Seat] = standing.UserID
		}

		games = append(games, CompletedGame{GameID: row.id, GameType: game.GameType, UserIDs: userIDs})
	}

	return games, nil
}

// ReplacePlayerStats writes totals plus foldLate's games completed since the snapshot as every row;
// a snapshot game deleted since fails it with ErrSnapshotChanged, writing nothing.
func (db *DB) ReplacePlayerStats(
	ctx context.Context, snapshot []string, totals StatsTotals, foldLate FoldGames,
) (written int, err error) {
	conn, err := db.conn.Conn(ctx)
	if err != nil {
		return 0, fmt.Errorf("replace player stats: %w", err)
	}
	defer func() { err = errors.Join(err, conn.Close()) }()

	_, err = conn.ExecContext(ctx, "BEGIN IMMEDIATE")
	if err != nil {
		return 0, fmt.Errorf("replace player stats: %w", err)
	}

	committed := false
	defer func() {
		if !committed {
			_, rollbackErr := conn.ExecContext(context.WithoutCancel(ctx), "ROLLBACK")
			err = errors.Join(err, rollbackErr)
		}
	}()

	written, err = replacePlayerStats(ctx, conn, snapshot, totals, foldLate)
	if err != nil {
		return 0, err
	}

	_, err = conn.ExecContext(ctx, "COMMIT")
	if err != nil {
		return 0, fmt.Errorf("replace player stats: %w", err)
	}

	committed = true

	return written, nil
}

func replacePlayerStats(
	ctx context.Context, conn *sql.Conn, snapshot []string, totals StatsTotals, foldLate FoldGames,
) (int, error) {
	hasPlayers, err := hasPlayersTable(ctx, conn)
	if err != nil {
		return 0, err
	}
	if !hasPlayers {
		return 0, ErrNoPlayersTable
	}

	games, err := completedGames(ctx, conn)
	if err != nil {
		return 0, err
	}

	known := make(map[string]bool, len(snapshot))
	for _, id := range snapshot {
		known[id] = true
	}

	stored := make(map[string]bool, len(games))
	for _, game := range games {
		stored[game.GameID] = true
	}

	for _, id := range snapshot {
		if !stored[id] {
			return 0, fmt.Errorf("replace player stats: game %s: %w", id, ErrSnapshotChanged)
		}
	}

	late := slices.DeleteFunc(games, func(game CompletedGame) bool { return known[game.GameID] })
	all := StatsTotals{}
	maps.Copy(all, totals)
	if len(late) > 0 {
		lateTotals, foldErr := foldLate(late)
		if foldErr != nil {
			return 0, foldErr
		}

		for key, game := range lateTotals {
			all[key] = all[key].Merge(game)
		}
	}

	keys := slices.SortedFunc(maps.Keys(all), func(a, b StatsKey) int {
		return cmp.Or(cmp.Compare(a.UserID, b.UserID), cmp.Compare(a.GameType, b.GameType))
	})
	userIDs := make([]string, 0, len(keys))
	for _, key := range keys {
		userIDs = append(userIDs, key.UserID)
	}

	accounts, err := registeredAccounts(ctx, conn, userIDs)
	if err != nil {
		return 0, err
	}

	_, err = conn.ExecContext(ctx, deletePlayerStatsSQL)
	if err != nil {
		return 0, fmt.Errorf("delete player stats: %w", err)
	}

	written := 0
	for _, key := range keys {
		if !accounts[key.UserID] {
			continue
		}

		data, encodeErr := json.Marshal(all[key])
		if encodeErr != nil {
			return 0, fmt.Errorf("encode stats of %s: %w", key.UserID, encodeErr)
		}

		_, err = conn.ExecContext(ctx, insertPlayerStatsSQL, key.UserID, key.GameType, string(data))
		if err != nil {
			return 0, fmt.Errorf("write stats of %s: %w", key.UserID, err)
		}

		written++
	}

	return written, nil
}
