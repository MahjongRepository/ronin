package games

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/gametime"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/ranks"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

// statsSlice is the stats of some of a player's games of a type with the places of the latest ones,
// oldest first.
type statsSlice struct {
	playerstats.Stats
	Recent []int `json:"recent"`
}

type statsCategory struct {
	GameType string `json:"game_type"`
	statsSlice
	ByOpponents map[playerstats.Opponents]*statsSlice `json:"by_opponents"`
}

func compareCategories(a, b statsCategory) int {
	return cmp.Or(cmp.Compare(gameTypeRank(a.GameType), gameTypeRank(b.GameType)), cmp.Compare(a.GameType, b.GameType))
}

func (c *statsCategory) add(opponents playerstats.Opponents, stats playerstats.Stats) {
	c.Stats = c.Merge(stats)
	c.ByOpponents[opponents] = &statsSlice{Stats: stats, Recent: []int{}}
}

func (c *statsCategory) addRecent(games []playerstats.RecentGame) {
	for _, game := range games {
		c.Recent = append(c.Recent, game.Place)
		if slice, known := c.ByOpponents[game.Opponents]; known {
			slice.Recent = append(slice.Recent, game.Place)
		}
	}

	c.Recent = c.Recent[max(0, len(c.Recent)-playerstats.RecentGamesPerKind):]
}

type statsCard struct {
	userID     string
	Username   string              `json:"username"`
	IsBot      bool                `json:"is_bot"`
	Medals     achievements.Medals `json:"medals"`
	Categories []statsCategory     `json:"categories"`
	Ranks      []rankedRecord      `json:"ranks"`
}

type rankedRecord struct {
	Seats          int    `json:"seats"`
	Rank           string `json:"rank"`
	Points         int    `json:"points"`
	Needed         *int   `json:"needed"`
	SoloGames      int    `json:"solo_games"`
	SoloPlaceSum   int    `json:"solo_place_sum"`
	PeopleGames    int    `json:"people_games"`
	PeoplePlaceSum int    `json:"people_place_sum"`
}

func statsCardWhere(ctx context.Context, conn *database.DB, where, value string) (*statsCard, error) {
	card := &statsCard{}
	var botLevel playerstats.Opponents
	err := conn.QueryRowContext(ctx,
		"SELECT id, username, account_type = 'bot', coalesce(bot_level, '') FROM players WHERE "+where, value).
		Scan(&card.userID, &card.Username, &card.IsBot, &botLevel)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read a stats card's player: %w", err)
	}

	if levelID, isLevel := playerstats.LevelID(botLevel); isLevel {
		return levelStatsCard(ctx, conn, levelID)
	}

	return cardWithCategories(ctx, conn, card)
}

func statsCardOfName(ctx context.Context, conn *database.DB, username string) (*statsCard, error) {
	if level, isLevel := playerstats.LevelOfName(username); isLevel {
		levelID, _ := playerstats.LevelID(level)
		return levelStatsCard(ctx, conn, levelID)
	}

	return statsCardWhere(ctx, conn, "username = ? COLLATE NOCASE", username)
}

func levelStatsCard(ctx context.Context, conn *database.DB, levelID string) (*statsCard, error) {
	return cardWithCategories(ctx, conn, &statsCard{userID: levelID, Username: levelID, IsBot: true})
}

func cardWithCategories(ctx context.Context, conn *database.DB, card *statsCard) (*statsCard, error) {
	var err error
	card.Categories, err = statsCategories(ctx, conn, card.userID)
	if err != nil {
		return nil, fmt.Errorf("read the stats of %s: %w", card.Username, err)
	}

	slices.SortFunc(card.Categories, compareCategories)

	card.Ranks, err = rankedRecords(ctx, conn, card.userID)
	if err != nil {
		return nil, fmt.Errorf("read the ranks of %s: %w", card.Username, err)
	}

	return card, nil
}

func rankedRecords(ctx context.Context, conn *database.DB, userID string) (records []rankedRecord, err error) {
	rows, err := conn.QueryContext(ctx, "SELECT seats, rank, points, solo_games, solo_places, people_games, people_places "+
		"FROM player_ranks WHERE user_id = ? ORDER BY seats DESC", userID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	records = []rankedRecord{}
	for rows.Next() {
		var record rankedRecord
		err = rows.Scan(&record.Seats, &record.Rank, &record.Points,
			&record.SoloGames, &record.SoloPlaceSum, &record.PeopleGames, &record.PeoplePlaceSum)
		if err != nil {
			return nil, err
		}

		if rank, isKnown := ranks.ByCode(record.Rank); isKnown {
			if needed, hasNext := rank.Needed(); hasNext {
				record.Needed = &needed
			}
		}

		records = append(records, record)
	}

	return records, rows.Err()
}

func statsCategories(ctx context.Context, conn *database.DB, userID string) (categories []statsCategory, err error) {
	rows, err := conn.QueryContext(ctx, "SELECT s.game_type, s.opponents, s.data, coalesce(r.places, '') "+
		"FROM player_stats s LEFT JOIN player_recent_places r ON r.user_id = s.user_id AND r.game_type = s.game_type "+
		"WHERE s.user_id = ? ORDER BY s.game_type", userID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	categories = []statsCategory{}
	recent := map[string]playerstats.RecentPlaces{}
	for rows.Next() {
		var gameType, data string
		var opponents playerstats.Opponents
		var places playerstats.RecentPlaces
		err = rows.Scan(&gameType, &opponents, &data, &places)
		if err != nil {
			return nil, err
		}

		var stats playerstats.Stored
		err = json.Unmarshal([]byte(data), &stats)
		if err != nil {
			return nil, fmt.Errorf("decode %s stats: %w", gameType, err)
		}

		if len(categories) == 0 || categories[len(categories)-1].GameType != gameType {
			categories = append(categories, statsCategory{
				GameType: gameType, Recent: []int{}, ByOpponents: map[playerstats.Opponents]*statsSlice{},
			})
		}

		categories[len(categories)-1].add(opponents, playerstats.Stats(stats))
		recent[gameType] = places
	}

	if rows.Err() != nil {
		return nil, rows.Err()
	}

	for i := range categories {
		games, decodeErr := recent[categories[i].GameType].Games()
		if decodeErr != nil {
			return nil, fmt.Errorf("decode the latest %s places: %w", categories[i].GameType, decodeErr)
		}

		categories[i].addRecent(games)
	}

	return categories, nil
}

func (g *Games) answerCard(w http.ResponseWriter, r *http.Request, p *account.Principal, card *statsCard, err error) {
	if err == nil && card != nil && !card.IsBot {
		card.Medals, err = g.accounts.Medals(r.Context(), card.userID, card.userID == p.UserID)
	}

	switch {
	case err != nil:
		g.site.Fail(w, r, err)
	case card == nil:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: "player_not_found"})
	default:
		web.NoStoreJSON(w, http.StatusOK, card)
	}
}

func (g *Games) ownStats(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if p.IsGuest {
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "guest_account"})
		return
	}

	card, err := statsCardWhere(r.Context(), g.db, "id = ?", p.UserID)
	g.answerCard(w, r, p, card, err)
}

func (g *Games) playerStats(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	card, err := statsCardOfName(r.Context(), g.db, r.PathValue("username"))
	g.answerCard(w, r, p, card, err)
}

func levelIDsJSON() string {
	ids, _ := json.Marshal(playerstats.LevelIDs())
	return string(ids)
}

func seatsByGameTypeJSON() string {
	seats := map[string]int{}
	for _, known := range knownGameTypes {
		seats[known.name] = known.mode.SeatCount()
	}

	encoded, _ := json.Marshal(seats)
	return string(encoded)
}

type playersTableRow struct {
	Username string `json:"username"`
	IsBot    bool   `json:"is_bot"`
	GameType string `json:"game_type"`
	Rank     string `json:"rank,omitempty"`
	Points   *int   `json:"points,omitempty"`
	playersTableCounters
}

type playersTableCounters struct {
	Places     [4]int `json:"places"`
	Rounds     int    `json:"rounds"`
	WinsRiichi int    `json:"wins_riichi"`
	WinsOpen   int    `json:"wins_open"`
	WinsDama   int    `json:"wins_dama"`
	DealIns    int    `json:"deal_ins"`
	Riichi     int    `json:"riichi"`
	Called     int    `json:"called"`
	ScoreDelta int    `json:"score_delta"`
}

func playersTableCountersOf(stats playerstats.Stats) playersTableCounters {
	return playersTableCounters{
		Places: stats.Places, Rounds: stats.Rounds, WinsRiichi: stats.WinsRiichi, WinsOpen: stats.WinsOpen,
		WinsDama: stats.WinsDama, DealIns: stats.DealIns, Riichi: stats.Riichi, Called: stats.Called,
		ScoreDelta: stats.ScoreDelta,
	}
}

func (c playersTableCounters) merge(o playersTableCounters) playersTableCounters {
	for i, n := range o.Places {
		c.Places[i] += n
	}

	c.Rounds += o.Rounds
	c.WinsRiichi += o.WinsRiichi
	c.WinsOpen += o.WinsOpen
	c.WinsDama += o.WinsDama
	c.DealIns += o.DealIns
	c.Riichi += o.Riichi
	c.Called += o.Called
	c.ScoreDelta += o.ScoreDelta
	return c
}

type playersTableAnswer struct {
	Players []playersTableRow `json:"players"`
}

const selectPlayersTableSQL = "SELECT coalesce(p.username, s.user_id) AS username, coalesce(p.account_type, 'bot') = 'bot', " +
	"s.game_type, coalesce(r.rank, ''), r.points, s.data " +
	"FROM player_stats s LEFT JOIN players p ON p.id = s.user_id " +
	"LEFT JOIN player_ranks r ON r.user_id = s.user_id AND r.seats = ? ->> s.game_type " +
	"WHERE p.id IS NOT NULL OR s.user_id IN (SELECT value FROM json_each(?)) ORDER BY username, s.game_type"

func playersTableRows(ctx context.Context, conn *database.DB) (table []playersTableRow, err error) {
	rows, err := conn.QueryContext(ctx, selectPlayersTableSQL, seatsByGameTypeJSON(), levelIDsJSON())
	if err != nil {
		return nil, fmt.Errorf("read the players table: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	table = []playersTableRow{}
	for rows.Next() {
		var row playersTableRow
		var data sql.RawBytes
		err = rows.Scan(&row.Username, &row.IsBot, &row.GameType, &row.Rank, &row.Points, &data)
		if err != nil {
			return nil, fmt.Errorf("read the players table: %w", err)
		}

		stats, decodeErr := playerstats.DecodeCounters(data)
		if decodeErr != nil {
			return nil, fmt.Errorf("decode %s stats of %s: %w", row.GameType, row.Username, decodeErr)
		}

		row.playersTableCounters = playersTableCountersOf(stats)

		last := len(table) - 1
		if last >= 0 && table[last].Username == row.Username && table[last].GameType == row.GameType {
			table[last].playersTableCounters = table[last].merge(row.playersTableCounters)
			continue
		}

		table = append(table, row)
	}

	return table, rows.Err()
}

func (g *Games) playersTable(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	rows, err := playersTableRows(r.Context(), g.db)
	if err != nil {
		g.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, playersTableAnswer{Players: rows})
}

type yakumanEntry struct {
	Username  string `json:"username"`
	IsBot     bool   `json:"is_bot"`
	GameType  string `json:"game_type"`
	StartedAt string `json:"started_at"`
	Yaku      []int  `json:"yaku"`
	ReplayURL string `json:"replay_url"`
}

type yakumanAnswer struct {
	Wins []yakumanEntry `json:"wins"`
}

const selectYakumanSQL = "SELECT coalesce(p.username, s.user_id) AS username, coalesce(p.account_type, 'bot') = 'bot', " +
	"s.game_type, g.started_at, win.value " +
	"FROM player_stats s LEFT JOIN players p ON p.id = s.user_id " +
	"JOIN json_each(s.data, '$[2]') win JOIN played_games g ON g.id = win.value ->> 'game_id' " +
	"WHERE p.id IS NOT NULL OR s.user_id IN (SELECT value FROM json_each(?)) " +
	"ORDER BY g.started_at DESC, g.id, win.value ->> 'round' DESC, username"

func yakumanEntries(ctx context.Context, conn *database.DB) (entries []yakumanEntry, err error) {
	rows, err := conn.QueryContext(ctx, selectYakumanSQL, levelIDsJSON())
	if err != nil {
		return nil, fmt.Errorf("read the yakuman wins: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	entries = []yakumanEntry{}
	for rows.Next() {
		var entry yakumanEntry
		var startedAt, data string
		err = rows.Scan(&entry.Username, &entry.IsBot, &entry.GameType, &startedAt, &data)
		if err != nil {
			return nil, fmt.Errorf("read the yakuman wins: %w", err)
		}

		win := playerstats.YakumanWin{Yaku: []int{}}
		err = json.Unmarshal([]byte(data), &win)
		if err != nil {
			return nil, fmt.Errorf("decode a yakuman win of %s: %w", entry.Username, err)
		}

		started, timeErr := gametime.ParseOffsetFreeAsUTC(startedAt)
		if timeErr != nil {
			return nil, fmt.Errorf("game %s start: %w", win.GameID, timeErr)
		}

		entry.StartedAt = started.UTC().Format(time.RFC3339Nano)
		entry.Yaku = win.Yaku
		entry.ReplayURL = replayRoundURL(win.GameID, win.Seat, win.Round)
		entries = append(entries, entry)
	}

	return entries, rows.Err()
}

func (g *Games) yakuman(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	entries, err := yakumanEntries(r.Context(), g.db)
	if err != nil {
		g.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, yakumanAnswer{Wins: entries})
}
