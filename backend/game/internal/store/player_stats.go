package store

import (
	"cmp"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const (
	countLobbyViewsSQL = "SELECT count(*) FROM sqlite_master " +
		"WHERE type = 'view' AND name IN ('registered_accounts', 'tournament_of_game')"
	lobbyViews           = 2
	accountKindSQL       = "SELECT id, iif(is_bot, coalesce(bot_level, 'mixed'), 'people') FROM registered_accounts"
	selectAccountsSQL    = accountKindSQL + " WHERE id IN (SELECT value FROM json_each(?))"
	selectBotsSQL        = accountKindSQL + " WHERE is_bot"
	selectTournamentsSQL = "SELECT game_id, tournament_id FROM tournament_of_game"
	selectTournamentSQL  = selectTournamentsSQL + " WHERE game_id = ?"
	selectPlayerStatsSQL = "SELECT data FROM player_stats WHERE user_id = ? AND game_type = ? AND opponents = ?"
	upsertPlayerStatsSQL = "INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES (?, ?, ?, ?) " +
		"ON CONFLICT (user_id, game_type, opponents) DO UPDATE SET data = excluded.data"
	selectRecentPlacesSQL = "SELECT coalesce(max(places), '') FROM player_recent_places WHERE user_id = ? AND game_type = ?"
	upsertRecentPlacesSQL = "INSERT INTO player_recent_places (user_id, game_type, places) VALUES (?, ?, ?) " +
		"ON CONFLICT (user_id, game_type) DO UPDATE SET places = excluded.places"
	selectTournamentStatsSQL = "SELECT data FROM tournament_player_stats WHERE tournament_id = ? AND user_id = ?"
	upsertTournamentStatsSQL = "INSERT INTO tournament_player_stats (tournament_id, user_id, data) VALUES (?, ?, ?) " +
		"ON CONFLICT (tournament_id, user_id) DO UPDATE SET data = excluded.data"
	selectAchievementsSQL = "SELECT progress, days FROM player_achievements WHERE user_id = ?"
	upsertAchievementsSQL = "INSERT INTO player_achievements (user_id, progress, days) VALUES (?, ?, ?) " +
		"ON CONFLICT (user_id) DO UPDATE SET progress = excluded.progress, days = excluded.days"
	selectCompletedGamesSQL  = "SELECT id, data FROM played_games WHERE end_reason = 'completed'"
	deletePlayerStatsSQL     = "DELETE FROM player_stats"
	insertPlayerStatsSQL     = "INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES (?, ?, ?, ?)"
	deleteRecentPlacesSQL    = "DELETE FROM player_recent_places"
	insertRecentPlacesSQL    = "INSERT INTO player_recent_places (user_id, game_type, places) VALUES (?, ?, ?)"
	deleteTournamentStatsSQL = "DELETE FROM tournament_player_stats"
	insertTournamentStatsSQL = "INSERT INTO tournament_player_stats (tournament_id, user_id, data) VALUES (?, ?, ?)"
	deleteAchievementsSQL    = "DELETE FROM player_achievements"
	insertAchievementsSQL    = "INSERT INTO player_achievements (user_id, progress, days) VALUES (?, ?, ?)"
)

var ErrNoLobbyViews = errors.New(
	"the database has no registered_accounts or no tournament_of_game view: the lobby has not migrated it")

var ErrSnapshotChanged = errors.New("a completed game of the snapshot is no longer stored")

// CompletedGame is a stored game to count, its players and what each met by seat; TournamentID is empty
// outside a tournament.
type CompletedGame struct {
	GameID       string
	GameType     string
	EndedAt      time.Time
	Credits      map[int]SeatCredit
	TournamentID string
}

type SeatCredit struct {
	UserID    string
	Kind      playerstats.Opponents
	Opponents playerstats.Opponents
}

func (c SeatCredit) IsLevel() bool {
	_, isLevel := playerstats.LevelID(c.Kind)
	return isLevel
}

func (c SeatCredit) EarnsAchievements() bool {
	return c.Kind == playerstats.People
}

// StatsKey names one player_stats row. A game counts in one of its player's rows of a type, the one of
// the opponents they met, so the merge of the rows is the player's total.
type StatsKey struct {
	UserID    string
	GameType  string
	Opponents playerstats.Opponents
}

type StatsTotals map[StatsKey]playerstats.Stats

type RecentPlacesKey struct {
	UserID   string
	GameType string
}

type RecentPlacesTotals map[RecentPlacesKey]playerstats.RecentPlaces

type TournamentStatsKey struct {
	TournamentID string
	UserID       string
}

type TournamentStatsTotals map[TournamentStatsKey]playerstats.Stats

type Totals struct {
	Stats           StatsTotals
	RecentPlaces    RecentPlacesTotals
	TournamentStats TournamentStatsTotals
	Achievements    map[string]achievements.Record
}

// SeatUnlocks is what each seat's registered player unlocked in a game, by seat index.
type SeatUnlocks [][]achievements.Unlock

type FoldGames func(onto Totals, games []CompletedGame) (Totals, error)

func (db *DB) addPlayerTotals(
	ctx context.Context, tx *sql.Tx, start GameStart, endedAt time.Time, result Result,
) (SeatUnlocks, error) {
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

	unlocked := make(SeatUnlocks, len(start.Seats))
	for seat, credit := range seatCredits(start.Seats, accounts) {
		if !mayHaveRows(credit.UserID, accounts) {
			continue
		}

		if result.SeatStats != nil {
			err = addSeatStats(ctx, tx, credit, start.GameType, tournaments[start.GameID], result.SeatStats[seat])
			if err != nil {
				return nil, err
			}
		}

		if result.Achievements != nil && credit.EarnsAchievements() {
			unlocked[seat], err = addSeatAchievements(ctx, tx, credit.UserID, result.Achievements[seat], UTCDay(endedAt))
			if err != nil {
				return nil, err
			}
		}
	}

	return unlocked, nil
}

var levelInBotName = regexp.MustCompile(`^ai-(easy|medium|hard)-\d+$`)

// seatKinds tells the kind of the player at each seat. A bot of no known level is MixedOpponents, so a
// table with one is never of a single level, and an id that is no account's is a guest's.
func seatKinds(seats []Player, accounts map[string]playerstats.Opponents) []playerstats.Opponents {
	kinds := make([]playerstats.Opponents, len(seats))
	for i, player := range seats {
		kind, registered := accounts[player.UserID]
		level := levelInBotName.FindStringSubmatch(player.Name)
		switch {
		case level != nil:
			kinds[i] = playerstats.Opponents(level[1])
		case registered:
			kinds[i] = kind
		case player.UserID == "":
			kinds[i] = playerstats.MixedOpponents
		default:
			kinds[i] = playerstats.People
		}
	}

	return kinds
}

func seatCredits(seats []Player, accounts map[string]playerstats.Opponents) []SeatCredit {
	kinds := seatKinds(seats, accounts)
	credits := make([]SeatCredit, len(seats))
	for i, player := range seats {
		userID := player.UserID
		if levelID, isLevel := playerstats.LevelID(kinds[i]); isLevel {
			userID = levelID
		}

		credits[i] = SeatCredit{UserID: userID, Kind: kinds[i], Opponents: playerstats.OpponentsOf(kinds, i)}
	}

	return credits
}

func mayHaveRows(userID string, accounts map[string]playerstats.Opponents) bool {
	_, registered := accounts[userID]
	_, isLevel := playerstats.LevelOfName(userID)
	return registered || isLevel
}

func addSeatStats(
	ctx context.Context, tx *sql.Tx, credit SeatCredit, gameType, tournamentID string, game playerstats.Stats,
) error {
	key := StatsKey{UserID: credit.UserID, GameType: gameType, Opponents: credit.Opponents}
	err := mergeStats(ctx, tx, selectPlayerStatsSQL, upsertPlayerStatsSQL, game, key.UserID, key.GameType, key.Opponents)
	if err != nil {
		return fmt.Errorf("add stats of %s: %w", key.UserID, err)
	}

	if credit.IsLevel() {
		return nil
	}

	err = addRecentPlace(ctx, tx, key, game)
	if err != nil {
		return fmt.Errorf("add the place of %s: %w", key.UserID, err)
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

func addRecentPlace(ctx context.Context, tx *sql.Tx, key StatsKey, game playerstats.Stats) error {
	var places playerstats.RecentPlaces
	err := tx.QueryRowContext(ctx, selectRecentPlacesSQL, key.UserID, key.GameType).Scan(&places)
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(ctx, upsertRecentPlacesSQL, key.UserID, key.GameType, places.Add(key.Opponents, game))
	return err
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
	ctx context.Context, tx *sql.Tx, userID string, game achievements.Game, day int,
) ([]achievements.Unlock, error) {
	var progress, days []byte
	err := tx.QueryRowContext(ctx, selectAchievementsSQL, userID).Scan(&progress, &days)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("read achievements of %s: %w", userID, err)
	}

	stored, err := achievements.DecodeRecord(progress, days)
	if err != nil {
		return nil, fmt.Errorf("decode achievements of %s: %w", userID, err)
	}

	added, unlocks := stored.Add(game, day)
	progress, days = added.Encode()
	_, err = tx.ExecContext(ctx, upsertAchievementsSQL, userID, progress, days)
	if err != nil {
		return nil, fmt.Errorf("write achievements of %s: %w", userID, err)
	}

	return unlocks, nil
}

// UTCDay is the day since the Unix epoch that achievement unlocks are dated by.
func UTCDay(at time.Time) int {
	const daySeconds = 24 * 60 * 60

	return int(at.Unix() / daySeconds)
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

// registeredAccounts tells of each id that is an account what kind of opponent it is.
func registeredAccounts(ctx context.Context, q rowQuerier, userIDs []string) (map[string]playerstats.Opponents, error) {
	err := requireLobbyViews(ctx, q)
	if err != nil {
		return nil, err
	}

	ids, err := json.Marshal(userIDs)
	if err != nil {
		return nil, fmt.Errorf("encode account ids: %w", err)
	}

	accounts, err := readPairs[playerstats.Opponents](ctx, q, selectAccountsSQL, string(ids))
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

// CompletedGames lists the completed games by end time. It returns ErrNoLobbyViews while the lobby
// has not migrated the file.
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

	bots, err := readPairs[playerstats.Opponents](ctx, q, selectBotsSQL)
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

		players := make([]Player, len(game.Standings))
		for i, standing := range game.Standings {
			players[i] = Player{Name: standing.Name, UserID: standing.UserID}
		}

		credits := make(map[int]SeatCredit, len(game.Standings))
		for i, credit := range seatCredits(players, bots) {
			credits[game.Standings[i].Seat] = credit
		}

		games = append(games, CompletedGame{
			GameID: row.id, GameType: game.GameType, EndedAt: endedAt,
			Credits: credits, TournamentID: tournaments[row.id],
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

	var statsRows, recentRows, tournamentRows, achievementRows [][]any
	for key, stats := range totals.Stats {
		if mayHaveRows(key.UserID, accounts) {
			statsRows = append(statsRows, []any{key.UserID, key.GameType, key.Opponents, jsonText{playerstats.Stored(stats)}})
		}
	}

	for key, places := range totals.RecentPlaces {
		if mayHaveRows(key.UserID, accounts) {
			recentRows = append(recentRows, []any{key.UserID, key.GameType, places})
		}
	}

	for key, stats := range totals.TournamentStats {
		if mayHaveRows(key.UserID, accounts) {
			tournamentRows = append(tournamentRows, []any{key.TournamentID, key.UserID, jsonText{playerstats.Stored(stats)}})
		}
	}

	for userID, record := range totals.Achievements {
		if mayHaveRows(userID, accounts) {
			progress, days := record.Encode()
			achievementRows = append(achievementRows, []any{userID, progress, days})
		}
	}

	for _, table := range []struct {
		deleteSQL, insertSQL string
		rows                 [][]any
	}{
		{deletePlayerStatsSQL, insertPlayerStatsSQL, statsRows},
		{deleteRecentPlacesSQL, insertRecentPlacesSQL, recentRows},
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

type jsonText struct {
	value any
}

func (t jsonText) Value() (driver.Value, error) {
	data, err := json.Marshal(t.value)
	return string(data), err
}

func replaceRows(ctx context.Context, conn *sql.Conn, deleteSQL, insertSQL string, rows [][]any) error {
	_, err := conn.ExecContext(ctx, deleteSQL)
	if err != nil {
		return fmt.Errorf("%s: %w", deleteSQL, err)
	}

	for _, row := range rows {
		_, err = conn.ExecContext(ctx, insertSQL, row...)
		if err != nil {
			return fmt.Errorf("write the total of %v: %w", row[:len(row)-1], err)
		}
	}

	return nil
}
