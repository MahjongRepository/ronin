package store_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const (
	pythonRowsPath     = "testdata/python_rows.json"
	lobbyAccountsPath  = "../../../internal/testdata/lobby_accounts.sql"
	gameServerRowsPath = "../../../internal/testdata/game_server_rows.sql"
)

var update = flag.Bool("update", false, "rewrite the lobby's fixture of the rows this server writes")

var scoredStandingEnd = regexp.MustCompile(`"final_score":-?\d+\}`)

type playedGameRow struct {
	ID        string  `json:"id"`
	StartedAt string  `json:"started_at"`
	EndedAt   *string `json:"ended_at"`
	EndReason *string `json:"end_reason"`
	Data      string  `json:"data"`
}

var (
	fixtureSeats = []store.Player{
		{Name: "alice", UserID: "5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f"},
		{Name: "Tsumogiri 1"},
		{Name: "Алиса <&>", UserID: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"},
		{Name: "Tsumogiri 2"},
	}
	fixtureStartedAt   = time.Date(2026, 11, 19, 10, 0, 0, 123456789, time.UTC)
	fixtureWholeSecond = time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC)
	fixtureEndedAt     = time.Date(2026, 11, 19, 13, 42, 7, 5000, time.FixedZone("UTC+3", 3*60*60))
	fixtureResult      = store.Result{
		RoundsPlayed: 9,
		Placements: []store.Placement{
			{Seat: 2, Place: 1, Score: 42300, FinalScore: 523},
			{Seat: 0, Place: 2, Score: 28100, FinalScore: 81},
			{Seat: 3, Place: 3, Score: 18600, FinalScore: -214},
			{Seat: 1, Place: 4, Score: 11000, FinalScore: -390},
		},
	}
)

func fixtureStart(gameID string, startedAt time.Time) store.GameStart {
	return store.GameStart{GameID: gameID, StartedAt: startedAt, GameType: "hanchan", Seats: fixtureSeats}
}

func openDB(t *testing.T, logs *bytes.Buffer) (*store.DB, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "data", "games.db")
	db, err := store.Open(t.Context(), path, slog.New(slog.NewTextHandler(logs, nil)))
	if err != nil {
		t.Fatalf("Open(%s): %v", path, err)
	}

	t.Cleanup(func() {
		closeErr := db.Close()
		if closeErr != nil {
			t.Errorf("Close: %v", closeErr)
		}
	})
	return db, path
}

func closeChecked(t *testing.T, c io.Closer) {
	t.Helper()
	err := c.Close()
	if err != nil {
		t.Errorf("close: %v", err)
	}
}

func readRows(t *testing.T, path string) map[string]playedGameRow {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	rows, err := conn.QueryContext(t.Context(), "SELECT id, started_at, ended_at, end_reason, data FROM played_games")
	if err != nil {
		t.Fatalf("select played_games: %v", err)
	}
	defer closeChecked(t, rows)

	byID := map[string]playedGameRow{}
	for rows.Next() {
		var r playedGameRow
		err = rows.Scan(&r.ID, &r.StartedAt, &r.EndedAt, &r.EndReason, &r.Data)
		if err != nil {
			t.Fatalf("scan played_games: %v", err)
		}
		byID[r.ID] = r
	}

	if rows.Err() != nil {
		t.Fatalf("read played_games: %v", rows.Err())
	}

	return byID
}

func TestOpen_WhenTheDatabaseIsNew_ShouldCreateOnlyTheGameServersTablesWithOwnerOnlyFiles(t *testing.T) {
	_, path := openDB(t, &bytes.Buffer{})

	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	var names []string
	rows, err := conn.QueryContext(t.Context(), "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
	if err != nil {
		t.Fatalf("select sqlite_master: %v", err)
	}
	defer closeChecked(t, rows)

	for rows.Next() {
		var name string
		err = rows.Scan(&name)
		if err != nil {
			t.Fatalf("scan sqlite_master: %v", err)
		}

		names = append(names, name)
	}

	want := []string{
		"idx_played_games_started_at", "played_games", "player_achievements", "player_ranks", "player_recent_places", "player_stats",
	}
	if !slices.Equal(names, want) {
		t.Errorf("schema objects = %v, want %v", names, want)
	}

	var journalMode string
	err = conn.QueryRowContext(t.Context(), "PRAGMA journal_mode").Scan(&journalMode)
	if err != nil || journalMode != "wal" {
		t.Errorf("journal_mode = %q, %v; want wal", journalMode, err)
	}

	for _, suffix := range []string{"", "-wal", "-shm"} {
		info, statErr := os.Stat(path + suffix)
		if statErr != nil || info.Mode().Perm() != 0o600 {
			t.Errorf("%s mode = %v, %v; want 0600", path+suffix, info, statErr)
		}
	}
}

func TestDB_WhenPlayingThePythonFixtureGames_ShouldWriteThePythonRowsMarkedInTenthsAndTheLobbysFixture(t *testing.T) {
	content, err := os.ReadFile(pythonRowsPath)
	if err != nil {
		t.Fatalf("read %s: %v", pythonRowsPath, err)
	}

	var fixtures []struct {
		Name string        `json:"name"`
		Row  playedGameRow `json:"row"`
	}
	err = json.Unmarshal(content, &fixtures)
	if err != nil {
		t.Fatalf("decode %s: %v", pythonRowsPath, err)
	}

	db, path := openDB(t, &bytes.Buffer{})
	migrateLobbyAccounts(t, path, map[string]string{fixtureSeats[0].UserID: "human"})
	ctx := t.Context()
	games := map[string]func() error{
		"started": func() error {
			return db.RecordStart(ctx, fixtureStart("game-started", fixtureStartedAt))
		},
		"completed": func() error {
			start := fixtureStart("game-completed", fixtureStartedAt)
			result := fixtureResult
			result.SeatStats = []playerstats.Stats{
				{Places: [4]int{0, 1, 0, 0}, Rounds: 9, Riichi: 2, WinsRiichi: 1, Yaku: map[int]int{1: 1}},
				{Places: [4]int{0, 0, 0, 1}, Rounds: 9},
				{Places: [4]int{1, 0, 0, 0}, Rounds: 9},
				{Places: [4]int{0, 0, 1, 0}, Rounds: 9},
			}
			result.Achievements = []achievements.Game{
				{Counts: achievementCounts(achievements.SlotHanchanGames, achievements.SlotRon, achievements.SlotRiichi), Place: 2},
				{Counts: achievementCounts(achievements.SlotHanchanGames), Place: 4},
				{Counts: achievementCounts(achievements.SlotHanchanGames), Place: 1},
				{Counts: achievementCounts(achievements.SlotHanchanGames), Place: 3},
			}
			return errors.Join(db.RecordStart(ctx, start), recordCompleted(ctx, db, start, fixtureEndedAt, result))
		},
		"abandoned_whole_seconds": func() error {
			start := fixtureStart("game-abandoned", fixtureWholeSecond)
			return errors.Join(db.RecordStart(ctx, start), db.RecordAbandoned(ctx, start, fixtureWholeSecond))
		},
		"failed": func() error {
			start := fixtureStart("game-failed", fixtureStartedAt)
			return errors.Join(db.RecordStart(ctx, start), db.RecordFailed(ctx, start, fixtureEndedAt))
		},
	}
	for _, f := range fixtures {
		err = games[f.Name]()
		if err != nil {
			t.Fatalf("%s: record: %v", f.Name, err)
		}
	}

	rows := readRows(t, path)
	for _, f := range fixtures {
		want := f.Row
		want.Data = strings.TrimSuffix(withPlaces(want.Data), "}") + `,"final_score_unit":"tenths"}`
		if diff := cmp.Diff(want, rows[f.Row.ID]); diff != "" {
			t.Errorf("%s: row differs from Python's marked in tenths (-python +go):\n%s", f.Name, diff)
		}
	}

	recordSanmaGame(t, db)
	recordRankedGame(t, db)
	checkGameServerRows(t, path)
}

func achievementCounts(slots ...achievements.Slot) (counts [achievements.SlotCount]int) {
	for _, slot := range slots {
		counts[slot]++
	}

	return counts
}

func recordSanmaGame(t *testing.T, db *store.DB) {
	t.Helper()
	start := fixtureStart("game-sanma", fixtureStartedAt)
	start.GameType, start.Seats = store.GameTypeSanmaHanchan, fixtureSeats[:3]
	start.Timer = store.Timer{Turbo: true, TurnSeconds: 2, MaxBankSeconds: 5}
	result := store.Result{
		RoundsPlayed: 7,
		Placements: []store.Placement{
			{Seat: 0, Place: 1, Score: 52300, FinalScore: 473},
			{Seat: 2, Place: 2, Score: 34700, FinalScore: -53},
			{Seat: 1, Place: 3, Score: 18000, FinalScore: -420},
		},
		SeatStats: []playerstats.Stats{
			{
				Places: [4]int{1, 0, 0, 0}, Rounds: 7, WinsDama: 1, Yaku: map[int]int{100: 1, 123: 2},
				WinsYakuman: 2,
				Yakuman:     []playerstats.YakumanWin{{GameID: "game-sanma", Seat: 0, Round: 5, Yaku: []int{100}}, {GameID: "game-sanma", Seat: 0, Round: 6}},
			},
			{Places: [4]int{0, 0, 1, 0}, Rounds: 7},
			{Places: [4]int{0, 1, 0, 0}, Rounds: 7},
		},
	}
	err := errors.Join(db.RecordStart(t.Context(), start), recordCompleted(t.Context(), db, start, fixtureEndedAt, result))
	if err != nil {
		t.Fatalf("record the sanma game: %v", err)
	}
}

func recordRankedGame(t *testing.T, db *store.DB) {
	t.Helper()
	start := fixtureStart("game-ranked", fixtureStartedAt)
	start.Seats = []store.Player{fixtureSeats[0], {Name: "ai-easy-1"}, fixtureSeats[2], {Name: "ai-medium-1"}}
	start.Timer = store.Timer{TurnSeconds: 5, MaxBankSeconds: 20}
	start.Ranked, start.BotBinaryHash = true, "0123456789ab"
	result := fixtureResult
	result.StandInsBySeat = map[int]store.StandIn{2: store.StandInLeft}
	err := errors.Join(db.RecordStart(t.Context(), start), recordCompleted(t.Context(), db, start, fixtureEndedAt, result))
	if err != nil {
		t.Fatalf("record the ranked game: %v", err)
	}
}

func checkGameServerRows(t *testing.T, path string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	var dump strings.Builder
	for _, q := range []string{
		"SELECT sql || ';' FROM sqlite_master WHERE name IN " +
			"('played_games', 'idx_played_games_started_at', 'player_stats', 'player_recent_places', 'player_achievements', 'player_ranks') ORDER BY rowid",
		"SELECT 'INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (' || " +
			"quote(id) || ', ' || quote(started_at) || ', ' || quote(ended_at) || ', ' || quote(end_reason) || ', ' || " +
			"quote(data) || ');' FROM played_games ORDER BY id",
		"SELECT 'INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES (' || " +
			"quote(user_id) || ', ' || quote(game_type) || ', ' || quote(opponents) || ', ' || quote(data) || ');' FROM player_stats ORDER BY user_id, game_type",
		"SELECT 'INSERT INTO player_recent_places (user_id, game_type, places) VALUES (' || " +
			"quote(user_id) || ', ' || quote(game_type) || ', ' || quote(places) || ');' FROM player_recent_places ORDER BY user_id, game_type",
		"SELECT 'INSERT INTO player_achievements (user_id, progress, days) VALUES (' || " +
			"quote(user_id) || ', ' || quote(progress) || ', ' || quote(days) || ');' FROM player_achievements ORDER BY user_id",
		"SELECT 'INSERT INTO player_ranks (user_id, seats, rank, total, lasts_in_a_row, solo_games, solo_places, people_games, people_places) VALUES (' || " +
			"quote(user_id) || ', ' || seats || ', ' || quote(rank) || ', ' || total || ', ' || lasts_in_a_row || ', ' || " +
			"solo_games || ', ' || solo_places || ', ' || people_games || ', ' || people_places || ');' FROM player_ranks ORDER BY user_id, seats",
	} {
		for _, statement := range queryStrings(t, conn, q) {
			dump.WriteString(statement + "\n")
		}
	}

	if *update {
		err = os.WriteFile(gameServerRowsPath, []byte(dump.String()), 0o600)
		if err != nil {
			t.Fatalf("write %s: %v", gameServerRowsPath, err)
		}
	}

	committed, err := os.ReadFile(gameServerRowsPath)
	if err != nil {
		t.Fatalf("read %s: %v", gameServerRowsPath, err)
	}

	if diff := cmp.Diff(string(committed), dump.String()); diff != "" {
		t.Errorf("%s, the lobby's copy of what this server writes, is stale; rerun with -update (-committed +written):\n%s",
			gameServerRowsPath, diff)
	}
}

func queryStrings(t *testing.T, conn *sql.DB, q string) []string {
	t.Helper()
	rows, err := conn.QueryContext(t.Context(), q)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	defer closeChecked(t, rows)

	var values []string
	for rows.Next() {
		var value string
		err = rows.Scan(&value)
		if err != nil {
			t.Fatalf("%s: %v", q, err)
		}

		values = append(values, value)
	}

	if rows.Err() != nil {
		t.Fatalf("%s: %v", q, rows.Err())
	}

	return values
}

func withPlaces(data string) string {
	place := 0
	return scoredStandingEnd.ReplaceAllStringFunc(data, func(end string) string {
		place++
		return strings.TrimSuffix(end, "}") + `,"place":` + strconv.Itoa(place) + "}"
	})
}

func TestRecordStart_WhenTheGameIsAlreadyRecorded_ShouldRefuseItWithErrGameRecordedAndKeepTheFirstRow(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	first := fixtureStart("game-twice", fixtureStartedAt)
	second := fixtureStart("game-twice", fixtureWholeSecond)
	second.Seats = fixtureSeats[:1]

	err := db.RecordStart(t.Context(), first)
	if err != nil {
		t.Fatalf("first RecordStart: %v", err)
	}

	err = db.RecordStart(t.Context(), second)
	if !errors.Is(err, store.ErrGameRecorded) {
		t.Errorf("second RecordStart error = %v, want ErrGameRecorded", err)
	}

	row := rowOf(t, path, "game-twice")
	if row.StartedAt != "2026-11-19T10:00:00.123456+00:00" || !strings.Contains(row.Data, `"Tsumogiri 2"`) {
		t.Errorf("row = %+v, want the first start's", row)
	}
}

func TestRecordFinish_WhenTheGameAlreadyFinished_ShouldKeepTheFirstFinishAndItsTotalsAndWarn(t *testing.T) {
	var logs bytes.Buffer
	db, path := openDB(t, &logs)
	migrateLobbyAccounts(t, path, map[string]string{fixtureSeats[0].UserID: "human"})
	start := fixtureStart("game-done", fixtureStartedAt)
	result := fixtureResult
	result.SeatStats = []playerstats.Stats{{Places: [4]int{0, 1, 0, 0}, Rounds: 9}, {}, {}, {}}
	result.Achievements = []achievements.Game{{Place: 2}, {Place: 4}, {Place: 1}, {Place: 3}}

	err := errors.Join(
		db.RecordStart(t.Context(), start),
		recordCompleted(t.Context(), db, start, fixtureEndedAt, result),
		recordCompleted(t.Context(), db, start, fixtureEndedAt, result),
		db.RecordFailed(t.Context(), start, fixtureWholeSecond),
	)
	if err != nil {
		t.Fatalf("record: %v", err)
	}

	want := map[string]string{
		fixtureSeats[0].UserID + " hanchan vs mixed": storedStats(t, playerstats.Stats{Places: [4]int{0, 1, 0, 0}, Rounds: 9}),
	}
	if diff := cmp.Diff(want, playerStatsRows(t, path)); diff != "" {
		t.Errorf("player_stats differ (-want +got):\n%s", diff)
	}

	wantAchievements := map[string]string{fixtureSeats[0].UserID: storedAchievements(datedGame{result.Achievements[0], fixtureEndedAt})}
	if diff := cmp.Diff(wantAchievements, playerAchievementsRows(t, path)); diff != "" {
		t.Errorf("player_achievements differ (-want +got):\n%s", diff)
	}

	row := rowOf(t, path, "game-done")
	if row.EndReason == nil || *row.EndReason != "completed" || !strings.Contains(row.Data, `"final_score":523`) {
		t.Errorf("row = %+v, want the completed finish", row)
	}
	if got := strings.Count(logs.String(), `msg="game already finished, keeping its first finish" game_id=game-done`); got != 2 {
		t.Errorf("logs = %q, want the warning once for each ignored finish, got %d", logs.String(), got)
	}
}

func TestRecordCompleted_WhenSeatsHoldAHumanAGuestABotAndAnAI_ShouldAddOnlyTheAccountsCountersOnceTheLobbyMigrated(t *testing.T) {
	var logs bytes.Buffer
	db, path := openDB(t, &logs)
	start := fixtureStart("game-mixed", fixtureStartedAt)
	start.Seats = []store.Player{
		{Name: "bot", UserID: "bot-id"},
		{Name: "human", UserID: "human-id"},
		{Name: "Tsumogiri 1"},
		{Name: "guest", UserID: "6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d"},
	}
	result := fixtureResult
	result.SeatStats = []playerstats.Stats{
		{Places: [4]int{1, 0, 0, 0}},
		{
			Places: [4]int{0, 0, 0, 1}, Negative: 1, WinsRiichi: 1, WinPoints: 3900, MaxDealerRepeats: 3,
			Yaku: map[int]int{1: 1, 22: 1}, ExhaustiveDraws: 4, TenpaiAtDraw: 2, DealInPoints: 8000, RiichiDealIns: 1,
			CalledDealIns: 2, ScoreDelta: -12300, WinsBelowMangan: 2, WinHan: 9,
			DealerRounds: 5, DealerWins: 4, RiichiChasing: 3, RiichiChased: 5, RiichiTurns: 7, WinsUradora: 6,
			RiichiMultiWait: 1, RiichiFuriten: 7,
			Yakuman: []playerstats.YakumanWin{{GameID: "game-mixed", Seat: 1, Round: 4, Yaku: []int{102, 107}}},
		},
		{Places: [4]int{0, 1, 0, 0}},
		{Places: [4]int{0, 0, 1, 0}},
	}
	result.Achievements = []achievements.Game{{Place: 1}, {Place: 4}, {Place: 2}, {Place: 3}}

	next := fixtureStart("game-mixed-next", fixtureWholeSecond)
	next.Seats = start.Seats
	nextResult := fixtureResult
	nextResult.SeatStats = []playerstats.Stats{
		{},
		{
			Places: [4]int{1, 0, 0, 0}, MaxDealerRepeats: 2, Yaku: map[int]int{1: 1, 7: 2}, ExhaustiveDraws: 3,
			TenpaiAtDraw: 3, DealInPoints: 3900, RiichiDealIns: 1, CalledDealIns: 2, ScoreDelta: 4500,
			WinHan: 12, DealerRounds: 6, DealerWins: 2,
			RiichiChasing: 5, RiichiChased: 4, RiichiTurns: 6, WinsUradora: 4, RiichiMultiWait: 2, RiichiFuriten: 5,
			Yakuman: []playerstats.YakumanWin{{GameID: "game-mixed-next", Seat: 1, Round: 0}},
		},
		{},
		{},
	}
	nextResult.Achievements = []achievements.Game{{Place: 2}, {Place: 1}, {Place: 3}, {Place: 4}}
	nextEndedAt := fixtureEndedAt.Add(24 * time.Hour)

	early := fixtureStart("game-before-the-lobby", fixtureStartedAt)
	early.Seats = start.Seats
	err := errors.Join(db.RecordStart(t.Context(), early), recordCompleted(t.Context(), db, early, fixtureEndedAt, result))
	if err != nil {
		t.Fatalf("record before the lobby migrated: %v", err)
	}

	if got := playerStatsRows(t, path); len(got) != 0 {
		t.Errorf("player_stats before the lobby migrated = %v, want none", got)
	}
	if got := playerAchievementsRows(t, path); len(got) != 0 {
		t.Errorf("player_achievements before the lobby migrated = %v, want none", got)
	}
	if row := rowOf(t, path, early.GameID); row.EndReason == nil || *row.EndReason != "completed" {
		t.Errorf("row before the lobby migrated = %+v, want it completed", row)
	}
	if !strings.Contains(logs.String(), "level=WARN") || !strings.Contains(logs.String(), "game_id="+early.GameID) {
		t.Errorf("logs = %q, want a warning naming %s", logs.String(), early.GameID)
	}

	migrateLobbyAccounts(t, path, map[string]string{"human-id": "human", "bot-id": "bot"})
	err = errors.Join(
		db.RecordStart(t.Context(), start),
		recordCompleted(t.Context(), db, start, fixtureEndedAt, result),
		db.RecordStart(t.Context(), next),
		recordCompleted(t.Context(), db, next, nextEndedAt, nextResult),
	)
	if err != nil {
		t.Fatalf("record: %v", err)
	}

	want := map[string]string{
		"bot-id hanchan vs mixed": storedStats(t, playerstats.Stats{Places: [4]int{1, 0, 0, 0}}),
		"human-id hanchan vs mixed": `[[1,0,0,1,0,1,0,0,0,0,0,-7800,1,0,3900,0,3,7,5,11900,2,4,2,0,21,11,6,8,9,13,10,3,12],` +
			`{"1":2,"22":1,"7":2},` +
			`[{"game_id":"game-mixed","seat":1,"round":4,"yaku":[102,107]},{"game_id":"game-mixed-next","seat":1,"round":0}]]`,
	}
	if diff := cmp.Diff(want, playerStatsRows(t, path)); diff != "" {
		t.Errorf("player_stats differ (-want +got):\n%s", diff)
	}

	wantAchievements := map[string]string{
		"human-id": storedAchievements(
			datedGame{result.Achievements[1], fixtureEndedAt}, datedGame{nextResult.Achievements[1], nextEndedAt}),
	}
	if diff := cmp.Diff(wantAchievements, playerAchievementsRows(t, path)); diff != "" {
		t.Errorf("player_achievements differ (-want +got):\n%s", diff)
	}
}

func TestRecordCompleted_WhenGamesDifferInOpponentsAndTournament_ShouldCountEachInOneSliceAndInItsTournament(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	migrateLobbyAccounts(t, path, map[string]string{"alice": "human", "bob": "human", "hard bot": "bot", "unknown bot": "bot"})
	saveBotLevel(t, path, "hard bot", "hard")
	insertTournamentGames(t, path, map[string]string{"cup-with-bot": "cup", "cup-of-humans": "cup", "league-of-humans": "league", "hard": "bot-cup"})

	alice, bob := store.Player{Name: "alice", UserID: "alice"}, store.Player{Name: "bob", UserID: "bob"}
	guest, otherGuest := store.Player{Name: "Nanashi-1", UserID: "guest"}, store.Player{Name: "Nanashi-2", UserID: "other guest"}
	hardBot, unknownBot := store.Player{Name: "ai-zeus", UserID: "hard bot"}, store.Player{Name: "ai-fox", UserID: "unknown bot"}
	hardByName := store.Player{Name: "ai-hard-1", UserID: "unknown bot"}
	easy, medium := store.Player{Name: "ai-easy-1"}, store.Player{Name: "ai-medium-1"}
	for i, game := range []struct {
		id    string
		seats []store.Player
	}{
		{"with-bot", []store.Player{alice, bob, guest, hardBot}},
		{"of-humans", []store.Player{alice, bob, guest, otherGuest}},
		{"cup-with-bot", []store.Player{alice, bob, guest, unknownBot}},
		{"cup-of-humans", []store.Player{alice, guest, bob, otherGuest}},
		{"league-of-humans", []store.Player{alice, guest, bob, otherGuest}},
		{"easy", []store.Player{alice, easy, easy, easy}},
		{"medium", []store.Player{alice, medium, medium, medium}},
		{"hard", []store.Player{alice, hardBot, hardByName, hardBot}},
		{"two-levels", []store.Player{alice, easy, medium, easy}},
		{"unknown", []store.Player{alice, unknownBot, unknownBot, unknownBot}},
	} {
		start := fixtureStart(game.id, fixtureStartedAt)
		start.Seats = game.seats

		result := fixtureResult
		result.SeatStats = []playerstats.Stats{{Rounds: 1 << i, Places: [4]int{1}}, {Tsumo: 1 << i}, {Riichi: 1 << i}, {}}
		err := errors.Join(db.RecordStart(t.Context(), start), recordCompleted(t.Context(), db, start, fixtureEndedAt, result))
		if err != nil {
			t.Fatalf("record %s: %v", game.id, err)
		}
	}

	want := map[string]string{
		"alice hanchan vs people": storedStats(t, playerstats.Stats{Rounds: 26, Places: [4]int{3}}),
		"alice hanchan vs easy":   storedStats(t, playerstats.Stats{Rounds: 32, Places: [4]int{1}}),
		"alice hanchan vs medium": storedStats(t, playerstats.Stats{Rounds: 64, Places: [4]int{1}}),
		"alice hanchan vs hard":   storedStats(t, playerstats.Stats{Rounds: 128, Places: [4]int{1}}),
		"alice hanchan vs mixed":  storedStats(t, playerstats.Stats{Rounds: 773, Places: [4]int{4}}),
	}
	got := playerStatsRows(t, path)
	wantLevels := map[string]string{
		"ai-easy hanchan vs mixed":   storedStats(t, playerstats.Stats{Tsumo: 288, Riichi: 32}),
		"ai-medium hanchan vs mixed": storedStats(t, playerstats.Stats{Tsumo: 64, Riichi: 320}),
		"ai-hard hanchan vs mixed":   storedStats(t, playerstats.Stats{Tsumo: 128, Riichi: 128}),
		"ai-hard hanchan vs people":  storedStats(t, playerstats.Stats{}),
	}
	gotLevels := maps.Clone(got)
	maps.DeleteFunc(gotLevels, func(key, _ string) bool {
		return !strings.HasPrefix(key, "ai-") && !strings.HasPrefix(key, "hard bot ")
	})
	if diff := cmp.Diff(wantLevels, gotLevels); diff != "" {
		t.Errorf("player_stats of the levelled bots differ (-want +got):\n%s", diff)
	}

	maps.DeleteFunc(got, func(key, _ string) bool { return !strings.HasPrefix(key, "alice ") })
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("alice's player_stats differ (-want +got):\n%s", diff)
	}

	places := dataByKey(t, path, "SELECT user_id, places FROM player_recent_places")["alice"]
	if places != "qaqaamieqq" {
		t.Errorf("alice's latest places = %q, want a 1st against each game's opponents in order, qaqaamieqq", places)
	}

	wantTournaments := map[string]string{
		"cup alice":       storedStats(t, playerstats.Stats{Rounds: 12, Places: [4]int{2}}),
		"cup bob":         storedStats(t, playerstats.Stats{Tsumo: 4, Riichi: 8}),
		"cup unknown bot": storedStats(t, playerstats.Stats{}),
		"bot-cup alice":   storedStats(t, playerstats.Stats{Rounds: 128, Places: [4]int{1}}),
		"league alice":    storedStats(t, playerstats.Stats{Rounds: 16, Places: [4]int{1}}),
		"league bob":      storedStats(t, playerstats.Stats{Riichi: 16}),
	}
	got = dataByKey(t, path, "SELECT tournament_id || ' ' || user_id, data FROM tournament_player_stats")
	if diff := cmp.Diff(wantTournaments, got); diff != "" {
		t.Errorf("tournament_player_stats differ (-want +got):\n%s", diff)
	}
}

func saveBotLevel(t *testing.T, path, userID, level string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	_, err = conn.ExecContext(t.Context(), "UPDATE players SET bot_level = ? WHERE id = ?", level, userID)
	if err != nil {
		t.Fatalf("save the level of %s: %v", userID, err)
	}
}

func insertTournamentGames(t *testing.T, path string, tournamentByGame map[string]string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	for gameID, tournamentID := range tournamentByGame {
		_, err = conn.ExecContext(t.Context(),
			"INSERT INTO tournament_games (game_id, tournament_id, players, created_at) VALUES (?, ?, '[]', 1)", gameID, tournamentID)
		if err != nil {
			t.Fatalf("insert tournament game %s: %v", gameID, err)
		}
	}
}

func recordCompleted(
	ctx context.Context, db *store.DB, start store.GameStart, endedAt time.Time, result store.Result,
) error {
	_, err := db.RecordCompleted(ctx, start, endedAt, result)
	return err
}

type datedGame struct {
	game    achievements.Game
	endedAt time.Time
}

func storedAchievements(games ...datedGame) string {
	var record achievements.Record
	for _, played := range games {
		record, _ = record.Add(played.game, int(played.endedAt.Unix()/86400))
	}

	progress, days := record.Encode()
	return fmt.Sprintf("%X %X", progress, days)
}

func migrateLobbyAccounts(t *testing.T, path string, accountTypeByID map[string]string) {
	t.Helper()
	schema, err := os.ReadFile(lobbyAccountsPath)
	if err != nil {
		t.Fatalf("read %s: %v", lobbyAccountsPath, err)
	}

	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	_, err = conn.ExecContext(t.Context(), string(schema))
	if err != nil {
		t.Fatalf("load %s: %v", lobbyAccountsPath, err)
	}

	for id, accountType := range accountTypeByID {
		_, err = conn.ExecContext(t.Context(), "INSERT INTO players (id, username, account_type) VALUES (?, ?, ?)",
			id, id, accountType)
		if err != nil {
			t.Fatalf("insert account %s: %v", id, err)
		}
	}
}

func playerStatsRows(t *testing.T, path string) map[string]string {
	t.Helper()
	return dataByKey(t, path, "SELECT user_id || ' ' || game_type || ' vs ' || opponents, data FROM player_stats")
}

func playerAchievementsRows(t *testing.T, path string) map[string]string {
	t.Helper()
	return dataByKey(t, path, "SELECT user_id, hex(progress) || ' ' || hex(days) FROM player_achievements")
}

func dataByKey(t *testing.T, path, query string) map[string]string {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	rows, err := conn.QueryContext(t.Context(), query)
	if err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	defer closeChecked(t, rows)

	byKey := map[string]string{}
	for rows.Next() {
		var key, data string
		err = rows.Scan(&key, &data)
		if err != nil {
			t.Fatalf("%s: scan: %v", query, err)
		}
		byKey[key] = data
	}

	if rows.Err() != nil {
		t.Fatalf("%s: read: %v", query, rows.Err())
	}

	return byKey
}

func rowOf(t *testing.T, path, gameID string) playedGameRow {
	t.Helper()
	row, ok := readRows(t, path)[gameID]
	if !ok {
		t.Fatalf("no row for %s", gameID)
	}

	return row
}

func TestCloseUnfinished_ShouldFinishOnlyTheUnfinishedRowsAsRecordFailedWould(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	failedDB, failedPath := openDB(t, &bytes.Buffer{})
	started := fixtureStart("game-started", fixtureStartedAt)
	completed := fixtureStart("game-completed", fixtureWholeSecond)
	oneAccount := fixtureStart("game-one-account", fixtureStartedAt)
	oneAccount.Seats = []store.Player{fixtureSeats[0], fixtureSeats[1], {Name: "Tsumogiri 3"}, fixtureSeats[3]}
	err := errors.Join(
		db.RecordStart(t.Context(), started),
		db.RecordStart(t.Context(), completed),
		db.RecordStart(t.Context(), oneAccount),
		recordCompleted(t.Context(), db, completed, fixtureEndedAt, fixtureResult),
		failedDB.RecordFailed(t.Context(), started, fixtureEndedAt),
		failedDB.RecordFailed(t.Context(), oneAccount, fixtureEndedAt),
	)
	if err != nil {
		t.Fatalf("record: %v", err)
	}

	completedBefore := rowOf(t, path, "game-completed")

	closed, err := db.CloseUnfinished(t.Context(), fixtureEndedAt, nil)
	if err != nil || closed != 2 {
		t.Errorf("CloseUnfinished = %d, %v, want 2, nil", closed, err)
	}
	for _, id := range []string{started.GameID, oneAccount.GameID} {
		if diff := cmp.Diff(rowOf(t, failedPath, id), rowOf(t, path, id)); diff != "" {
			t.Errorf("closed row of %s differs from RecordFailed's (-failed +closed):\n%s", id, diff)
		}
	}
	if diff := cmp.Diff(completedBefore, rowOf(t, path, "game-completed")); diff != "" {
		t.Errorf("completed row changed (-before +after):\n%s", diff)
	}
}

func storedStats(t *testing.T, stats playerstats.Stats) string {
	t.Helper()
	data, err := json.Marshal(playerstats.Stored(stats))
	if err != nil {
		t.Fatalf("encode stats: %v", err)
	}

	return string(data)
}
