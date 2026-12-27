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
	countLobbyViewsSQL = "SELECT count(*) FROM sqlite_master " +
		"WHERE type = 'view' AND name IN ('registered_accounts', 'tournament_of_game')"
	lobbyViews           = 2
	selectAccountsSQL    = "SELECT id, is_bot FROM registered_accounts WHERE id IN (SELECT value FROM json_each(?))"
	selectBotsSQL        = "SELECT id, is_bot FROM registered_accounts WHERE is_bot"
	selectTournamentsSQL = "SELECT game_id, tournament_id FROM tournament_of_game"
	selectTournamentSQL  = selectTournamentsSQL + " WHERE game_id = ?"
	selectPlayerStatsSQL = "SELECT data FROM player_stats WHERE user_id = ? AND game_type = ? AND with_bots = ?"
	upsertPlayerStatsSQL = "INSERT INTO player_stats (user_id, game_type, with_bots, data) VALUES (?, ?, ?, ?) " +
		"ON CONFLICT (user_id, game_type, with_bots) DO UPDATE SET data = excluded.data"
	selectTournamentStatsSQL = "SELECT data FROM tournament_player_stats WHERE tournament_id = ? AND user_id = ?"
	upsertTournamentStatsSQL = "INSERT INTO tournament_player_stats (tournament_id, user_id, data) VALUES (?, ?, ?) " +
		"ON CONFLICT (tournament_id, user_id) DO UPDATE SET data = excluded.data"
	selectAchievementsSQL = "SELECT data FROM player_achievements WHERE user_id = ?"
	upsertAchievementsSQL = "INSERT INTO player_achievements (user_id, data) VALUES (?, ?) " +
		"ON CONFLICT (user_id) DO UPDATE SET data = excluded.data"
	selectCompletedGamesSQL  = "SELECT id, data FROM played_games WHERE end_reason = 'completed'"
	deletePlayerStatsSQL     = "DELETE FROM player_stats"
	insertPlayerStatsSQL     = "INSERT INTO player_stats (user_id, game_type, with_bots, data) VALUES (?, ?, ?, ?)"
	deleteTournamentStatsSQL = "DELETE FROM tournament_player_stats"
	insertTournamentStatsSQL = "INSERT INTO tournament_player_stats (tournament_id, user_id, data) VALUES (?, ?, ?)"
	deleteAchievementsSQL    = "DELETE FROM player_achievements"
	insertAchievementsSQL    = "INSERT INTO player_achievements (user_id, data) VALUES (?, ?)"
)

var ErrNoLobbyViews = errors.New(
	"the database has no registered_accounts or no tournament_of_game view: the lobby has not migrated it")

var ErrSnapshotChanged = errors.New("a completed game of the snapshot is no longer stored")

// CompletedGame is a stored game to count; TournamentID is empty outside a tournament.
type CompletedGame struct {
	GameID       string
	GameType     string
	EndedAt      time.Time
	UserIDs      map[int]string
	WithBots     bool
	TournamentID string
}

// StatsKey names one player_stats row. A game counts in one of its player's two rows of a type, so
// their merge is the player's total.
type StatsKey struct {
	UserID   string
	GameType string
	WithBots bool
}

type StatsTotals map[StatsKey]playerstats.Stats

type TournamentStatsKey struct {
	TournamentID string
	UserID       string
}

type TournamentStatsTotals map[TournamentStatsKey]playerstats.Stats

type Totals struct {
	Stats           StatsTotals
	TournamentStats TournamentStatsTotals
	Achievements    map[string]achievements.Progress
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
	if errors.Is(err, ErrNoLobbyViews) {
		db.logger.Warn("no view of the lobby's accounts and tournaments, the game's stats and achievements are not counted: "+
			"run stats-rebuild once the lobby migrates the database", "game_id", start.GameID)
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	tournaments, err := readPairs[string](ctx, tx, selectTournamentSQL, start.GameID)
	if err != nil {
		return nil, fmt.Errorf("read the game's tournament: %w", err)
	}

	withBots := hasBot(userIDs, accounts)
	unlocked := make(SeatUnlocks, len(start.Seats))
	for seat, player := range start.Seats {
		if _, registered := accounts[player.UserID]; !registered {
			continue
		}

		if result.SeatStats != nil {
			key := StatsKey{UserID: player.UserID, GameType: start.GameType, WithBots: withBots}
			err = addSeatStats(ctx, tx, key, tournaments[start.GameID], result.SeatStats[seat])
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

func hasBot(userIDs []string, isBot map[string]bool) bool {
	return slices.ContainsFunc(userIDs, func(id string) bool { return id == "" || isBot[id] })
}

func addSeatStats(ctx context.Context, tx *sql.Tx, key StatsKey, tournamentID string, game playerstats.Stats) error {
	err := mergeStats(ctx, tx, selectPlayerStatsSQL, upsertPlayerStatsSQL, game, key.UserID, key.GameType, key.WithBots)
	if err != nil {
		return fmt.Errorf("add stats of %s: %w", key.UserID, err)
	}

	if tournamentID == "" {
		return nil
	}

	err = mergeStats(ctx, tx, selectTournamentStatsSQL, upsertTournamentStatsSQL, game, tournamentID, key.UserID)
	if err != nil {
		return fmt.Errorf("add stats of %s in tournament %s: %w", key.UserID, tournamentID, err)
	}

	return nil
}

func mergeStats(ctx context.Context, tx *sql.Tx, selectSQL, upsertSQL string, game playerstats.Stats, key ...any) error {
	var stored playerstats.Stored
	err := decodeStored(tx.QueryRowContext(ctx, selectSQL, key...), &stored)
	if err != nil {
		return err
	}

	merged, err := json.Marshal(playerstats.Stored(playerstats.Stats(stored).Merge(game)))
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(ctx, upsertSQL, append(slices.Clone(key), string(merged))...)
	return err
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

// registeredAccounts tells of each id that is an account whether it is a bot's.
func registeredAccounts(ctx context.Context, q rowQuerier, userIDs []string) (map[string]bool, error) {
	err := requireLobbyViews(ctx, q)
	if err != nil {
		return nil, err
	}

	ids, err := json.Marshal(userIDs)
	if err != nil {
		return nil, fmt.Errorf("encode account ids: %w", err)
	}

	accounts, err := readPairs[bool](ctx, q, selectAccountsSQL, string(ids))
	if err != nil {
		return nil, fmt.Errorf("read accounts: %w", err)
	}

	return accounts, nil
}

func readPairs[V any](ctx context.Context, q rowQuerier, query string, args ...any) (pairs map[string]V, err error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	pairs = make(map[string]V)
	for rows.Next() {
		var key string
		var value V
		err = rows.Scan(&key, &value)
		if err != nil {
			return nil, err
		}

		pairs[key] = value
	}

	return pairs, rows.Err()
}

func requireLobbyViews(ctx context.Context, q rowQuerier) (err error) {
	rows, err := q.QueryContext(ctx, countLobbyViewsSQL)
	if err != nil {
		return fmt.Errorf("find the lobby's views: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	found := 0
	for rows.Next() {
		err = rows.Scan(&found)
		if err != nil {
			return fmt.Errorf("find the lobby's views: %w", err)
		}
	}

	if rows.Err() != nil {
		return fmt.Errorf("find the lobby's views: %w", rows.Err())
	}
	if found != lobbyViews {
		return ErrNoLobbyViews
	}

	return nil
}

// RequireLobbyViews returns ErrNoLobbyViews while the lobby has not migrated the file.
func (db *DB) RequireLobbyViews(ctx context.Context) error {
	return requireLobbyViews(ctx, db.conn)
}

// CompletedGames lists the completed games by end time; ErrNoLobbyViews as RequireLobbyViews.
func (db *DB) CompletedGames(ctx context.Context) ([]CompletedGame, error) {
	return completedGames(ctx, db.conn)
}

func completedGames(ctx context.Context, q rowQuerier) ([]CompletedGame, error) {
	err := requireLobbyViews(ctx, q)
	if err != nil {
		return nil, err
	}

	rows, err := storedRows(ctx, q, selectCompletedGamesSQL)
	if err != nil {
		return nil, fmt.Errorf("read completed games: %w", err)
	}

	bots, err := readPairs[bool](ctx, q, selectBotsSQL)
	if err != nil {
		return nil, fmt.Errorf("read the bot accounts: %w", err)
	}

	tournaments, err := readPairs[string](ctx, q, selectTournamentsSQL)
	if err != nil {
		return nil, fmt.Errorf("read the tournament games: %w", err)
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

		games = append(games, CompletedGame{
			GameID: row.id, GameType: game.GameType, EndedAt: endedAt, UserIDs: userIDs,
			WithBots: hasBot(slices.Collect(maps.Values(userIDs)), bots), TournamentID: tournaments[row.id],
		})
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
	games, err := completedGames(ctx, conn)
	if err != nil {
		return 0, err
	}

	known := make(map[string]bool, len(snapshot))
	for _, id := range snapshot {
		known[id] = true
	}

	stored := make(map[string]bool, len(games))
	tournaments := make(map[string]bool)
	for _, game := range games {
		stored[game.GameID] = true
		tournaments[game.TournamentID] = true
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

	maps.DeleteFunc(totals.TournamentStats, func(key TournamentStatsKey, _ playerstats.Stats) bool {
		return !tournaments[key.TournamentID]
	})
	return writePlayerTotals(ctx, conn, totals)
}

func writePlayerTotals(ctx context.Context, conn *sql.Conn, totals Totals) (int, error) {
	userIDs := slices.Collect(maps.Keys(totals.Achievements))
	for key := range totals.Stats {
		userIDs = append(userIDs, key.UserID)
	}

	accounts, err := registeredAccounts(ctx, conn, userIDs)
	if err != nil {
		return 0, err
	}

	var statsRows, tournamentRows, achievementRows []totalsRow
	for key, stats := range totals.Stats {
		if _, registered := accounts[key.UserID]; registered {
			statsRows = append(statsRows, totalsRow{key: []any{key.UserID, key.GameType, key.WithBots}, total: playerstats.Stored(stats)})
		}
	}

	for key, stats := range totals.TournamentStats {
		if _, registered := accounts[key.UserID]; registered {
			tournamentRows = append(tournamentRows, totalsRow{key: []any{key.TournamentID, key.UserID}, total: playerstats.Stored(stats)})
		}
	}

	for userID, progress := range totals.Achievements {
		if _, registered := accounts[userID]; registered {
			achievementRows = append(achievementRows, totalsRow{key: []any{userID}, total: progress})
		}
	}

	for _, table := range []struct {
		deleteSQL, insertSQL string
		rows                 []totalsRow
	}{
		{deletePlayerStatsSQL, insertPlayerStatsSQL, statsRows},
		{deleteTournamentStatsSQL, insertTournamentStatsSQL, tournamentRows},
		{deleteAchievementsSQL, insertAchievementsSQL, achievementRows},
	} {
		err = replaceRows(ctx, conn, table.deleteSQL, table.insertSQL, table.rows)
		if err != nil {
			return 0, err
		}
	}

	return len(statsRows), nil
}

type totalsRow struct {
	key   []any
	total any
}

func replaceRows(ctx context.Context, conn *sql.Conn, deleteSQL, insertSQL string, rows []totalsRow) error {
	_, err := conn.ExecContext(ctx, deleteSQL)
	if err != nil {
		return fmt.Errorf("%s: %w", deleteSQL, err)
	}

	for _, row := range rows {
		data, encodeErr := json.Marshal(row.total)
		if encodeErr != nil {
			return fmt.Errorf("encode the total of %v: %w", row.key, encodeErr)
		}

		_, err = conn.ExecContext(ctx, insertSQL, append(slices.Clone(row.key), string(data))...)
		if err != nil {
			return fmt.Errorf("write the total of %v: %w", row.key, err)
		}
	}

	return nil
}
