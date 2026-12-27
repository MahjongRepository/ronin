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
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const (
	selectAccountsViewSQL = "SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'registered_accounts'"
	selectAccountsSQL     = "SELECT id FROM registered_accounts WHERE id IN (SELECT value FROM json_each(?))"
	selectPlayerStatsSQL  = "SELECT data FROM player_stats WHERE user_id = ? AND game_type = ?"
	upsertPlayerStatsSQL  = "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?) " +
		"ON CONFLICT (user_id, game_type) DO UPDATE SET data = excluded.data"
	selectAchievementsSQL = "SELECT data FROM player_achievements WHERE user_id = ?"
	upsertAchievementsSQL = "INSERT INTO player_achievements (user_id, data) VALUES (?, ?) " +
		"ON CONFLICT (user_id) DO UPDATE SET data = excluded.data"
	selectCompletedGamesSQL = "SELECT id, data FROM played_games WHERE end_reason = 'completed'"
	deletePlayerStatsSQL    = "DELETE FROM player_stats"
	insertPlayerStatsSQL    = "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?)"
	deleteAchievementsSQL   = "DELETE FROM player_achievements"
	insertAchievementsSQL   = "INSERT INTO player_achievements (user_id, data) VALUES (?, ?)"
)

var ErrNoAccountsView = errors.New("the database has no registered_accounts view: the lobby has not migrated it")

var ErrSnapshotChanged = errors.New("a completed game of the snapshot is no longer stored")

type CompletedGame struct {
	GameID   string
	GameType string
	EndedAt  time.Time
	UserIDs  map[int]string
}

type StatsKey struct {
	UserID   string
	GameType string
}

type StatsTotals map[StatsKey]playerstats.Stats

type Totals struct {
	Stats        StatsTotals
	Achievements map[string]achievements.Progress
}

// SeatUnlocks is what each seat's registered player unlocked in a game, by seat index.
type SeatUnlocks [][]achievements.Unlock

type FoldGames func(onto Totals, games []CompletedGame) (Totals, error)

func (db *DB) addPlayerTotals(ctx context.Context, tx *sql.Tx, start GameStart, result Result) (SeatUnlocks, error) {
	if result.SeatStats == nil && result.Achievements == nil {
		return nil, nil
	}

	userIDs := make([]string, 0, len(start.Seats))
	for _, player := range start.Seats {
		userIDs = append(userIDs, player.UserID)
	}

	accounts, err := registeredAccounts(ctx, tx, userIDs)
	if errors.Is(err, ErrNoAccountsView) {
		db.logger.Warn("no registered_accounts view, the game's stats and achievements are not counted: "+
			"run stats-rebuild once the lobby migrates the database", "game_id", start.GameID)
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	unlocked := make(SeatUnlocks, len(start.Seats))
	for seat, player := range start.Seats {
		if !accounts[player.UserID] {
			continue
		}

		if result.SeatStats != nil {
			err = addSeatStats(ctx, tx, player.UserID, start.GameType, result.SeatStats[seat])
			if err != nil {
				return nil, err
			}
		}

		if result.Achievements != nil {
			unlocked[seat], err = addSeatAchievements(ctx, tx, player.UserID, result.Achievements[seat])
			if err != nil {
				return nil, err
			}
		}
	}

	return unlocked, nil
}

func addSeatStats(ctx context.Context, tx *sql.Tx, userID, gameType string, game playerstats.Stats) error {
	var stored playerstats.Stats
	err := decodeStored(tx.QueryRowContext(ctx, selectPlayerStatsSQL, userID, gameType), &stored)
	if err != nil {
		return fmt.Errorf("read stats of %s: %w", userID, err)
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

func addSeatAchievements(
	ctx context.Context, tx *sql.Tx, userID string, game achievements.Game,
) ([]achievements.Unlock, error) {
	var stored achievements.Progress
	err := decodeStored(tx.QueryRowContext(ctx, selectAchievementsSQL, userID), &stored)
	if err != nil {
		return nil, fmt.Errorf("read achievements of %s: %w", userID, err)
	}

	progress := stored.Add(game)
	added, err := json.Marshal(progress)
	if err != nil {
		return nil, fmt.Errorf("encode achievements of %s: %w", userID, err)
	}

	_, err = tx.ExecContext(ctx, upsertAchievementsSQL, userID, string(added))
	if err != nil {
		return nil, fmt.Errorf("write achievements of %s: %w", userID, err)
	}

	return achievements.NewlyUnlocked(stored, progress), nil
}

func decodeStored(row *sql.Row, into any) error {
	var data string
	err := row.Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}

	return json.Unmarshal([]byte(data), into)
}

func registeredAccounts(ctx context.Context, q rowQuerier, userIDs []string) (accounts map[string]bool, err error) {
	hasView, err := hasAccountsView(ctx, q)
	if err != nil {
		return nil, err
	}
	if !hasView {
		return nil, ErrNoAccountsView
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

func hasAccountsView(ctx context.Context, q rowQuerier) (found bool, err error) {
	rows, err := q.QueryContext(ctx, selectAccountsViewSQL)
	if err != nil {
		return false, fmt.Errorf("find the registered_accounts view: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	found = rows.Next()
	return found, rows.Err()
}

func (db *DB) RequireAccountsView(ctx context.Context) error {
	hasView, err := hasAccountsView(ctx, db.conn)
	if err != nil {
		return err
	}
	if !hasView {
		return ErrNoAccountsView
	}

	return nil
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

		endedAt, timeErr := endTimeOf(game)
		if timeErr != nil {
			return nil, fmt.Errorf("read completed game %s: %w", row.id, timeErr)
		}

		userIDs := make(map[int]string, len(game.Standings))
		for _, standing := range game.Standings {
			userIDs[standing.Seat] = standing.UserID
		}

		games = append(games, CompletedGame{GameID: row.id, GameType: game.GameType, EndedAt: endedAt, UserIDs: userIDs})
	}

	slices.SortFunc(games, func(a, b CompletedGame) int {
		return cmp.Or(a.EndedAt.Compare(b.EndedAt), cmp.Compare(a.GameID, b.GameID))
	})

	return games, nil
}

const offsetFreeISOLayout = "2006-01-02T15:04:05.999999999"

var errNoEndTime = errors.New("the row has no ended_at")

func endTimeOf(game playedGameJSON) (time.Time, error) {
	if game.EndedAt == nil {
		return time.Time{}, errNoEndTime
	}

	endedAt, err := time.Parse(time.RFC3339Nano, *game.EndedAt)
	if err == nil {
		return endedAt, nil
	}

	endedAt, offsetFreeErr := time.ParseInLocation(offsetFreeISOLayout, *game.EndedAt, time.UTC)
	if offsetFreeErr != nil {
		return time.Time{}, err
	}

	return endedAt, nil
}

func (db *DB) ReplacePlayerTotals(
	ctx context.Context, snapshot []string, totals Totals, foldLate FoldGames,
) (written int, err error) {
	conn, err := db.conn.Conn(ctx)
	if err != nil {
		return 0, fmt.Errorf("replace player totals: %w", err)
	}
	defer func() { err = errors.Join(err, conn.Close()) }()

	_, err = conn.ExecContext(ctx, "BEGIN IMMEDIATE")
	if err != nil {
		return 0, fmt.Errorf("replace player totals: %w", err)
	}

	committed := false
	defer func() {
		if !committed {
			_, rollbackErr := conn.ExecContext(context.WithoutCancel(ctx), "ROLLBACK")
			err = errors.Join(err, rollbackErr)
		}
	}()

	written, err = replacePlayerTotals(ctx, conn, snapshot, totals, foldLate)
	if err != nil {
		return 0, err
	}

	_, err = conn.ExecContext(ctx, "COMMIT")
	if err != nil {
		return 0, fmt.Errorf("replace player totals: %w", err)
	}

	committed = true

	return written, nil
}

func replacePlayerTotals(
	ctx context.Context, conn *sql.Conn, snapshot []string, totals Totals, foldLate FoldGames,
) (int, error) {
	hasView, err := hasAccountsView(ctx, conn)
	if err != nil {
		return 0, err
	}
	if !hasView {
		return 0, ErrNoAccountsView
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
			return 0, fmt.Errorf("replace player totals: game %s: %w", id, ErrSnapshotChanged)
		}
	}

	late := slices.DeleteFunc(games, func(game CompletedGame) bool { return known[game.GameID] })
	if len(late) > 0 {
		totals, err = foldLate(totals, late)
		if err != nil {
			return 0, err
		}
	}

	return writePlayerTotals(ctx, conn, totals)
}

func writePlayerTotals(ctx context.Context, conn *sql.Conn, totals Totals) (int, error) {
	statsKeys := slices.SortedFunc(maps.Keys(totals.Stats), func(a, b StatsKey) int {
		return cmp.Or(cmp.Compare(a.UserID, b.UserID), cmp.Compare(a.GameType, b.GameType))
	})
	achievers := slices.Sorted(maps.Keys(totals.Achievements))
	userIDs := slices.Clone(achievers)
	for _, key := range statsKeys {
		userIDs = append(userIDs, key.UserID)
	}

	accounts, err := registeredAccounts(ctx, conn, userIDs)
	if err != nil {
		return 0, err
	}

	statsKeys = slices.DeleteFunc(statsKeys, func(key StatsKey) bool { return !accounts[key.UserID] })
	achievers = slices.DeleteFunc(achievers, func(userID string) bool { return !accounts[userID] })

	_, err = conn.ExecContext(ctx, deletePlayerStatsSQL)
	if err != nil {
		return 0, fmt.Errorf("delete player stats: %w", err)
	}

	for _, key := range statsKeys {
		data, encodeErr := json.Marshal(totals.Stats[key])
		if encodeErr != nil {
			return 0, fmt.Errorf("encode stats of %s: %w", key.UserID, encodeErr)
		}

		_, err = conn.ExecContext(ctx, insertPlayerStatsSQL, key.UserID, key.GameType, string(data))
		if err != nil {
			return 0, fmt.Errorf("write stats of %s: %w", key.UserID, err)
		}
	}

	_, err = conn.ExecContext(ctx, deleteAchievementsSQL)
	if err != nil {
		return 0, fmt.Errorf("delete player achievements: %w", err)
	}

	for _, userID := range achievers {
		data, encodeErr := json.Marshal(totals.Achievements[userID])
		if encodeErr != nil {
			return 0, fmt.Errorf("encode achievements of %s: %w", userID, encodeErr)
		}

		_, err = conn.ExecContext(ctx, insertAchievementsSQL, userID, string(data))
		if err != nil {
			return 0, fmt.Errorf("write achievements of %s: %w", userID, err)
		}
	}

	return len(statsKeys), nil
}
