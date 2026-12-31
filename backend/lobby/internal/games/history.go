package games

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/gametime"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const historyPageSize = 24

type gameTypeInfo struct {
	name   string
	mode   gameserver.Mode
	length gameserver.GameLength
	wind   string
}

var knownGameTypes = [...]gameTypeInfo{
	{name: gameserver.FourPlayer.GameType(gameserver.Hanchan), mode: gameserver.FourPlayer, length: gameserver.Hanchan, wind: "南"},
	{name: gameserver.Sanma.GameType(gameserver.Hanchan), mode: gameserver.Sanma, length: gameserver.Hanchan, wind: "南"},
	{name: gameserver.FourPlayer.GameType(gameserver.Tonpusen), mode: gameserver.FourPlayer, length: gameserver.Tonpusen, wind: "東"},
	{name: gameserver.Sanma.GameType(gameserver.Tonpusen), mode: gameserver.Sanma, length: gameserver.Tonpusen, wind: "東"},
}

func gameTypeRank(gameType string) int {
	for i, known := range knownGameTypes {
		if known.name == gameType {
			return i
		}
	}

	return len(knownGameTypes)
}

func knownGameType(gameType string) (info gameTypeInfo, known bool) {
	rank := gameTypeRank(gameType)
	if rank == len(knownGameTypes) {
		return gameTypeInfo{}, false
	}

	return knownGameTypes[rank], true
}

type playedGame struct {
	GameID       string     `json:"game_id"`
	StartedAt    string     `json:"started_at"`
	EndedAt      *string    `json:"ended_at"`
	EndReason    string     `json:"end_reason"`
	GameType     string     `json:"game_type"`
	Timer        gameTimer  `json:"timer"`
	Ranked       bool       `json:"ranked"`
	RoundsPlayed *int       `json:"num_rounds_played"`
	Standings    []standing `json:"standings"`
}

type gameTimer struct {
	Turbo bool `json:"turbo"`
}

type standing struct {
	Name       string `json:"name"`
	Seat       int    `json:"seat"`
	UserID     string `json:"user_id"`
	Score      *int   `json:"score"`
	FinalScore *int   `json:"final_score"`
	Place      *int   `json:"place"`
}

func decodePlayedGame(data string) (playedGame, error) {
	var game playedGame
	err := json.Unmarshal([]byte(data), &game)
	if err != nil {
		return playedGame{}, fmt.Errorf("decode a played game: %w", err)
	}

	return game, nil
}

func playedGameByID(ctx context.Context, conn *database.DB, gameID string) (*playedGame, error) {
	var data string
	err := conn.QueryRowContext(ctx, "SELECT data FROM played_games WHERE id = ?", gameID).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read game %s: %w", gameID, err)
	}

	game, err := decodePlayedGame(data)
	if err != nil {
		return nil, err
	}

	return &game, nil
}

type historyFilter struct {
	userID          string
	playerName      string
	playerNameExact bool
	gameType        string
	length          gameserver.GameLength
	tournamentOnly  bool
	rankedOnly      bool
	tournamentID    string
}

func historyFilterOf(query url.Values, userID string) historyFilter {
	filter := historyFilter{
		playerName:      strings.TrimSpace(query.Get("player")),
		playerNameExact: query.Get("exact") == "1",
		tournamentOnly:  query.Get("tournament") == "1",
		rankedOnly:      query.Get("ranked") == "1",
		tournamentID:    query.Get("tournament_id"),
	}
	if query.Get("scope") != "all" {
		filter.userID = userID
	}

	if gameType, known := knownGameType(query.Get("type")); known {
		filter.gameType = gameType.name
	}

	if length := gameserver.GameLength(query.Get("length")); length.IsKnown() {
		filter.length = length
	}

	return filter
}

func (f historyFilter) wholeScope() historyFilter {
	return historyFilter{userID: f.userID, tournamentID: f.tournamentID}
}

func (f historyFilter) gameTypesJSON() string {
	asked, hasMode := knownGameType(f.gameType)
	gameTypes := []string{}
	for _, known := range knownGameTypes {
		if (!hasMode || known.mode == asked.mode) && (f.length == "" || known.length == f.length) {
			gameTypes = append(gameTypes, known.name)
		}
	}

	encoded, _ := json.Marshal(gameTypes)
	return string(encoded)
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

const gamesOfLevelSQL = "played_games.id IN (SELECT game_id FROM played_game_players " +
	"WHERE rtrim(name, '0123456789') = ? || '-' " +
	"OR (rtrim(name, '0123456789') NOT IN (SELECT value || '-' FROM json_each(?)) " +
	"AND user_id IN (SELECT id FROM players WHERE bot_level = ?)))"

func (f historyFilter) where() (string, []any) {
	var conditions []string
	var args []any
	if f.tournamentID == "" {
		conditions = append(conditions, "played_games.end_reason = 'completed'")
	} else {
		conditions = append(conditions,
			"played_games.id IN (SELECT game_id FROM tournament_games WHERE tournament_id = ? AND ended_at IS NOT NULL)")
		args = append(args, f.tournamentID)
	}

	if f.userID != "" {
		conditions = append(conditions, "played_games.id IN (SELECT game_id FROM played_game_players WHERE user_id = ?)")
		args = append(args, f.userID)
	}

	level, isLevel := playerstats.LevelOfName(f.playerName)
	switch {
	case f.playerNameExact && isLevel:
		levelID, _ := playerstats.LevelID(level)
		conditions = append(conditions, gamesOfLevelSQL)
		args = append(args, levelID, levelIDsJSON(), level)
	case f.playerName != "" && f.playerNameExact:
		conditions = append(conditions,
			"played_games.id IN (SELECT game_id FROM played_game_players "+
				"WHERE user_id = (SELECT id FROM players WHERE username = ? COLLATE NOCASE) "+
				"UNION ALL SELECT game_id FROM played_game_players WHERE name = ? COLLATE NOCASE "+
				"AND NOT EXISTS (SELECT 1 FROM players WHERE username = ? COLLATE NOCASE))")
		args = append(args, f.playerName, f.playerName, f.playerName)
	case f.playerName != "":
		conditions = append(conditions,
			`played_games.id IN (SELECT game_id FROM played_game_players WHERE name LIKE ? ESCAPE '\')`)
		args = append(args, "%"+likeEscaper.Replace(f.playerName)+"%")
	}

	if f.gameType != "" || f.length != "" {
		conditions = append(conditions, "json_extract(played_games.data, '$.game_type') IN (SELECT value FROM json_each(?))")
		args = append(args, f.gameTypesJSON())
	}

	if f.tournamentOnly {
		conditions = append(conditions, "EXISTS (SELECT 1 FROM tournament_games JOIN tournaments "+
			"ON tournaments.id = tournament_games.tournament_id WHERE tournament_games.game_id = played_games.id)")
	}

	if f.rankedOnly {
		conditions = append(conditions, "json_extract(played_games.data, '$.ranked') = 1")
	}

	return strings.Join(conditions, " AND "), args
}

type historyGame struct {
	game           playedGame
	tournamentID   sql.NullString
	tournamentName sql.NullString
}

type historyPage struct {
	games      []historyGame
	total      int
	scopeTotal int
	hasMore    bool
}

func countHistoryGames(ctx context.Context, conn *database.DB, filter historyFilter) (int, error) {
	where, args := filter.where()
	var count int
	err := conn.QueryRowContext(ctx, "SELECT count(*) FROM played_games WHERE "+where, args...).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count history games: %w", err)
	}

	return count, nil
}

func listHistoryGames(ctx context.Context, conn *database.DB, filter historyFilter, beforeGameID string) (page historyPage, err error) {
	page.total, err = countHistoryGames(ctx, conn, filter)
	if err != nil {
		return historyPage{}, err
	}

	page.scopeTotal = page.total
	if filter != filter.wholeScope() {
		page.scopeTotal, err = countHistoryGames(ctx, conn, filter.wholeScope())
		if err != nil {
			return historyPage{}, err
		}
	}

	where, args := filter.where()
	if beforeGameID != "" {
		where += " AND (played_games.started_at, played_games.id) < " +
			"(SELECT started_at, id FROM played_games WHERE id = ?)"
		args = append(args, beforeGameID)
	}

	rows, err := conn.QueryContext(ctx, "SELECT played_games.data, tournaments.id, tournaments.name FROM played_games "+
		"LEFT JOIN tournament_games ON tournament_games.game_id = played_games.id "+
		"LEFT JOIN tournaments ON tournaments.id = tournament_games.tournament_id WHERE "+where+
		" ORDER BY played_games.started_at DESC, played_games.id DESC LIMIT ?", append(args, historyPageSize+1)...)
	if err != nil {
		return historyPage{}, fmt.Errorf("read history games: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var entry historyGame
		var data string
		err = rows.Scan(&data, &entry.tournamentID, &entry.tournamentName)
		if err != nil {
			return historyPage{}, fmt.Errorf("read history games: %w", err)
		}

		entry.game, err = decodePlayedGame(data)
		if err != nil {
			return historyPage{}, err
		}

		page.games = append(page.games, entry)
	}

	if len(page.games) > historyPageSize {
		page.games, page.hasMore = page.games[:historyPageSize], true
	}

	return page, rows.Err()
}

type historyAnswer struct {
	Games      []historyEntry `json:"games"`
	Total      int            `json:"total"`
	ScopeTotal int            `json:"scope_total"`
	NextBefore *string        `json:"next_before"`
}

type historyEntry struct {
	GameID          string             `json:"game_id"`
	StartedAt       string             `json:"started_at"`
	EndReason       string             `json:"end_reason"`
	RoundsPlayed    *int               `json:"num_rounds_played"`
	DurationSeconds *float64           `json:"duration_seconds"`
	GameType        string             `json:"game_type"`
	Turbo           bool               `json:"turbo"`
	Ranked          bool               `json:"ranked"`
	Wind            *string            `json:"wind"`
	Players         []historyPlayer    `json:"players"`
	ReplayURL       string             `json:"replay_url"`
	ViewerReplayURL string             `json:"viewer_replay_url"`
	AIReviewURL     string             `json:"ai_review_url"`
	Tournament      *historyTournament `json:"tournament"`
}

type historyPlayer struct {
	Name       string `json:"name"`
	Place      int    `json:"place"`
	Score      *int   `json:"score"`
	FinalScore *int   `json:"final_score"`
	IsWinner   bool   `json:"is_winner"`
	IsViewer   bool   `json:"is_viewer"`
}

type historyTournament struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

func (g *Games) history(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	query := r.URL.Query()
	page, err := listHistoryGames(r.Context(), g.db, historyFilterOf(query, p.UserID), query.Get("before"))
	if err != nil {
		g.site.Fail(w, r, err)
		return
	}

	answer := historyAnswer{
		Games:      make([]historyEntry, 0, len(page.games)),
		Total:      page.total,
		ScopeTotal: page.scopeTotal,
	}
	for _, entry := range page.games {
		view, viewErr := historyEntryOf(entry, p.UserID)
		if viewErr != nil {
			g.site.Fail(w, r, viewErr)
			return
		}

		answer.Games = append(answer.Games, view)
	}

	if page.hasMore {
		answer.NextBefore = &page.games[len(page.games)-1].game.GameID
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func replayPageURL(gameID string, seat *int) string {
	replayURL := "/play/history/" + gameID
	if seat == nil {
		return replayURL
	}

	return replayURL + "?seat=" + strconv.Itoa(*seat)
}

func replayRoundURL(gameID string, seat, round int) string {
	return replayPageURL(gameID, &seat) + "&round=" + strconv.Itoa(round)
}

func historyEntryOf(entry historyGame, userID string) (historyEntry, error) {
	game := entry.game
	startedAt, err := gametime.ParseOffsetFreeAsUTC(game.StartedAt)
	if err != nil {
		return historyEntry{}, fmt.Errorf("game %s start: %w", game.GameID, err)
	}

	view := historyEntry{
		GameID:       game.GameID,
		StartedAt:    startedAt.Format(time.RFC3339Nano),
		EndReason:    game.EndReason,
		RoundsPlayed: game.RoundsPlayed,
		GameType:     game.GameType,
		Turbo:        game.Timer.Turbo,
		Ranked:       game.Ranked,
		Players:      make([]historyPlayer, 0, len(game.Standings)),
		ReplayURL:    replayPageURL(game.GameID, nil),
		AIReviewURL:  "/api/replays/" + game.GameID + "/tenhou.json",
	}
	if game.EndedAt != nil {
		endedAt, endErr := gametime.ParseOffsetFreeAsUTC(*game.EndedAt)
		if endErr != nil {
			return historyEntry{}, fmt.Errorf("game %s end: %w", game.GameID, endErr)
		}

		view.DurationSeconds = new(endedAt.Sub(startedAt).Seconds())
	}

	if gameType, known := knownGameType(game.GameType); known {
		view.Wind = &gameType.wind
	}

	if entry.tournamentID.Valid && entry.tournamentName.Valid {
		view.Tournament = &historyTournament{Name: entry.tournamentName.String, URL: "/tournaments/" + entry.tournamentID.String}
	}

	hasScores := len(game.Standings) > 0 && game.Standings[0].FinalScore != nil
	var viewerSeat *int
	for i, s := range game.Standings {
		isViewer := s.UserID == userID
		if isViewer {
			viewerSeat = &s.Seat
		}

		place := i + 1
		if s.Place != nil {
			place = *s.Place
		}

		view.Players = append(view.Players, historyPlayer{
			Name:       s.Name,
			Place:      place,
			Score:      s.Score,
			FinalScore: s.FinalScore,
			IsWinner:   hasScores && place == 1,
			IsViewer:   isViewer,
		})
	}

	view.ViewerReplayURL = replayPageURL(game.GameID, viewerSeat)
	return view, nil
}
