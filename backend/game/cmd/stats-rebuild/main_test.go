package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	rewrittenDir      = "../../internal/wire/testdata/rewritten/"
	lobbyAccountsPath = "../../../internal/testdata/lobby_accounts.sql"
	humanID           = "human-id"
	humanKey          = humanID + " hanchan vs mixed"
	humanSanmaKey     = humanID + " sanma_hanchan vs mixed"
	sanmaReplayPath   = "../../../../frontend/game_v2/src/fixtures/replays-sanma/game_end.msgpack"
)

var firstStart = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

type fixture struct {
	db        *store.DB
	path      string
	replayDir string
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "games.db")
	db, err := store.Open(t.Context(), path, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("Open(%s): %v", path, err)
	}

	t.Cleanup(func() {
		closeErr := db.Close()
		if closeErr != nil {
			t.Errorf("Close: %v", closeErr)
		}
	})

	schema, err := os.ReadFile(lobbyAccountsPath)
	if err != nil {
		t.Fatalf("read %s: %v", lobbyAccountsPath, err)
	}

	conn := openConn(t, path)
	_, err = conn.ExecContext(t.Context(), string(schema))
	if err != nil {
		t.Fatalf("load %s: %v", lobbyAccountsPath, err)
	}

	_, err = conn.ExecContext(t.Context(), "INSERT INTO players (id, username, account_type) VALUES (?, ?, 'human')",
		humanID, "human")
	if err != nil {
		t.Fatalf("insert account: %v", err)
	}

	return fixture{db: db, path: path, replayDir: filepath.Join(dir, "replays")}
}

func openConn(t *testing.T, path string) *sql.DB {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}

	t.Cleanup(func() {
		closeErr := conn.Close()
		if closeErr != nil {
			t.Errorf("close %s: %v", path, closeErr)
		}
	})
	return conn
}

type playedReplay struct {
	content []byte
	folded  stats.Game
	facts   []achievements.Game
}

func readFixture(t *testing.T, name string) playedReplay {
	t.Helper()
	return readReplay(t, rewrittenDir+name+".msgpack")
}

func readReplay(t *testing.T, path string) playedReplay {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	return decodeReplay(t, content)
}

func decodeReplay(t *testing.T, content []byte) playedReplay {
	t.Helper()
	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("decode the replay: %v", err)
	}

	folded, err := stats.Fold(records[1:])
	if err != nil {
		t.Fatalf("fold the replay: %v", err)
	}

	facts, err := stats.ReadAchievements(records[1:])
	if err != nil {
		t.Fatalf("read the replay's achievements: %v", err)
	}

	return playedReplay{content: content, folded: folded, facts: facts}
}

func (r playedReplay) withGameID(t *testing.T, gameID string) playedReplay {
	t.Helper()
	records, err := wire.DecodeReplay(r.content)
	if err != nil {
		t.Fatalf("decode the replay: %v", err)
	}

	gameStart := records[1]
	for i := range gameStart {
		if gameStart[i].Key == wire.KeyGameID {
			gameStart[i].Value = wire.Str(gameID)
		}
	}

	content, err := messaging.EncodeReplayRecords(records[1:])
	if err != nil {
		t.Fatalf("encode the replay of %s: %v", gameID, err)
	}

	return decodeReplay(t, content)
}

func (r playedReplay) seatAtPlace(t *testing.T, place int) int {
	t.Helper()
	seat := slices.IndexFunc(r.facts, func(game achievements.Game) bool { return game.Place == place })
	if seat < 0 {
		t.Fatalf("no seat took place %d", place)
	}

	return seat
}

func (f fixture) saveReplay(t *testing.T, r playedReplay) {
	t.Helper()
	err := replayfile.New(f.replayDir).Save(r.folded.GameID, r.content)
	if err != nil {
		t.Fatalf("save replay %s: %v", r.folded.GameID, err)
	}
}

func (f fixture) recordLive(t *testing.T, r playedReplay) {
	t.Helper()
	f.recordLiveAs(t, store.GameTypeHanchan, r, 0, firstStart)
}

func (f fixture) recordLiveAs(t *testing.T, gameType string, r playedReplay, humanSeat int, startedAt time.Time) {
	t.Helper()
	players := slices.Insert([]store.Player{
		{Name: "Tsumogiri 1"},
		{Name: "guest", UserID: "guest-id"},
		{Name: "Tsumogiri 2"},
	}, humanSeat, store.Player{Name: "human", UserID: humanID})
	f.recordLiveWith(t, gameType, r, players, startedAt)
}

func (f fixture) recordLiveWith(
	t *testing.T, gameType string, r playedReplay, players []store.Player, startedAt time.Time,
) {
	t.Helper()
	seats := len(r.folded.Seats)
	start := store.GameStart{
		GameID:    r.folded.GameID,
		StartedAt: startedAt,
		GameType:  gameType,
		Seats:     players[:seats],
	}
	result := store.Result{
		RoundsPlayed: 8,
		Placements: []store.Placement{
			{Seat: 0, Place: 1, Score: 40000, FinalScore: 500},
			{Seat: 1, Place: 2, Score: 30000, FinalScore: 100},
			{Seat: 2, Place: 3, Score: 20000, FinalScore: -200},
			{Seat: 3, Place: 4, Score: 10000, FinalScore: -400},
		}[:seats],
		SeatStats:    r.folded.Seats,
		Achievements: r.facts,
	}

	err := f.db.RecordStart(t.Context(), start)
	if err != nil {
		t.Fatalf("RecordStart(%s): %v", start.GameID, err)
	}

	_, err = f.db.RecordCompleted(t.Context(), start, start.StartedAt.Add(time.Hour), result)
	if err != nil {
		t.Fatalf("RecordCompleted(%s): %v", start.GameID, err)
	}
}

func (f fixture) run(t *testing.T, flags ...string) (int, string) {
	t.Helper()
	var out bytes.Buffer
	args := append([]string{"-replay-dir", f.replayDir, "-database", f.path}, flags...)
	code := run(t.Context(), args, func(string) string { return "" }, &out, &out)
	return code, out.String()
}

func (f fixture) clearTotals(t *testing.T) {
	t.Helper()
	_, err := openConn(t, f.path).ExecContext(t.Context(),
		"DELETE FROM player_stats; DELETE FROM player_recent_places; DELETE FROM tournament_player_stats; DELETE FROM player_achievements")
	if err != nil {
		t.Fatalf("clear player_stats and player_achievements: %v", err)
	}
}

func (f fixture) dropEndTimeOffset(t *testing.T, gameID string) {
	t.Helper()
	updated, err := openConn(t, f.path).ExecContext(t.Context(),
		"UPDATE played_games SET data = json_set(data, '$.ended_at', rtrim(data ->> '$.ended_at', 'Z')) "+
			"WHERE id = ? AND data ->> '$.ended_at' LIKE '%Z'", gameID)
	if err != nil {
		t.Fatalf("drop the offset of %s's ended_at: %v", gameID, err)
	}

	if rows, rowsErr := updated.RowsAffected(); rowsErr != nil || rows != 1 {
		t.Fatalf("dropped the offset of %d games, %v; want 1", rows, rowsErr)
	}
}

func (f fixture) playerStatsRows(t *testing.T) map[string]string {
	t.Helper()
	return f.dataByKey(t, "SELECT user_id || ' ' || game_type || ' vs ' || opponents, data FROM player_stats")
}

func (f fixture) recentPlacesRows(t *testing.T) map[string]string {
	t.Helper()
	return f.dataByKey(t, "SELECT user_id || ' ' || game_type, places FROM player_recent_places")
}

func (f fixture) tournamentStatsRows(t *testing.T) map[string]string {
	t.Helper()
	return f.dataByKey(t, "SELECT tournament_id || ' ' || user_id, data FROM tournament_player_stats")
}

func (f fixture) addToTournament(t *testing.T, gameID, tournamentID string) {
	t.Helper()
	_, err := openConn(t, f.path).ExecContext(t.Context(),
		"INSERT INTO tournament_games (game_id, tournament_id, players, created_at) VALUES (?, ?, '[]', 1)", gameID, tournamentID)
	if err != nil {
		t.Fatalf("add %s to tournament %s: %v", gameID, tournamentID, err)
	}
}

func (f fixture) playerAchievementsRows(t *testing.T) map[string]string {
	t.Helper()
	return f.dataByKey(t, "SELECT user_id, hex(progress) || ' ' || hex(days) FROM player_achievements")
}

func (f fixture) achievementRecord(t *testing.T) achievements.Record {
	t.Helper()
	var progress, days []byte
	err := openConn(t, f.path).QueryRowContext(t.Context(),
		"SELECT progress, days FROM player_achievements WHERE user_id = ?", humanID).Scan(&progress, &days)
	if err != nil {
		t.Fatalf("read player_achievements: %v", err)
	}

	record, err := achievements.DecodeRecord(progress, days)
	if err != nil {
		t.Fatalf("DecodeRecord: %v", err)
	}

	return record
}

func (f fixture) dataByKey(t *testing.T, query string) map[string]string {
	t.Helper()
	rows, err := openConn(t, f.path).QueryContext(t.Context(), query)
	if err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	defer func() {
		closeErr := rows.Close()
		if closeErr != nil {
			t.Errorf("close rows: %v", closeErr)
		}
	}()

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

func TestRun_WhenRebuildingALiveRecordedGame_ShouldWriteByteEqualRows(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "full_game")
	f.saveReplay(t, played)
	f.addToTournament(t, played.folded.GameID, "cup")
	f.recordLive(t, played)

	_, err := openConn(t, f.path).ExecContext(t.Context(),
		"INSERT INTO players (id, username, account_type, bot_level) VALUES ('bot-id', 'bot', 'bot', 'hard')")
	if err != nil {
		t.Fatalf("insert the bot account: %v", err)
	}

	for i, game := range []struct {
		id     string
		others []store.Player
	}{
		{"people", []store.Player{{Name: "guest", UserID: "guest-id"}, {Name: "other guest", UserID: "other-guest"}, {Name: "third", UserID: "third-guest"}}},
		{"mixed", []store.Player{{Name: "guest", UserID: "guest-id"}, {Name: "other guest", UserID: "other-guest"}, {Name: "bot", UserID: "bot-id"}}},
		{"easy-bots", []store.Player{{Name: "ai-easy-1"}, {Name: "ai-easy-2"}, {Name: "ai-easy-3"}}},
		{"hard-bots", []store.Player{{Name: "ai-hard-1"}, {Name: "ai-hard-2"}, {Name: "bot", UserID: "bot-id"}}},
	} {
		replay := played.withGameID(t, game.id)
		f.saveReplay(t, replay)
		seats := append([]store.Player{{Name: "human", UserID: humanID}}, game.others...)
		f.recordLiveWith(t, store.GameTypeHanchan, replay, seats, firstStart.Add(time.Duration(i+1)*2*time.Hour))
	}

	live, liveTournament := f.playerStatsRows(t), f.tournamentStatsRows(t)
	livePlaces, liveAchievements := f.recentPlacesRows(t), f.playerAchievementsRows(t)
	wantRows := []string{
		"ai-easy hanchan vs mixed", "ai-hard hanchan vs mixed", "ai-hard hanchan vs people",
		humanID + " hanchan vs easy", humanID + " hanchan vs hard",
		humanID + " hanchan vs mixed", humanID + " hanchan vs people",
	}
	if diff := cmp.Diff(wantRows, slices.Sorted(maps.Keys(live))); diff != "" {
		t.Fatalf("live player_stats rows mismatch (-want +got):\n%s", diff)
	}
	if len(liveTournament) != 1 {
		t.Fatalf("live tournament_player_stats = %v, want one row", liveTournament)
	}
	if diff := cmp.Diff([]string{humanID + " hanchan"}, slices.Sorted(maps.Keys(livePlaces))); diff != "" {
		t.Fatalf("live player_recent_places rows mismatch (-want +got):\n%s", diff)
	}
	if diff := cmp.Diff([]string{humanID}, slices.Sorted(maps.Keys(liveAchievements))); diff != "" {
		t.Fatalf("live player_achievements rows mismatch (-want +got):\n%s", diff)
	}

	f.clearTotals(t)

	code, out := f.run(t)
	if code != 0 {
		t.Fatalf("run = %d, want 0; output:\n%s", code, out)
	}

	if diff := cmp.Diff(live, f.playerStatsRows(t)); diff != "" {
		t.Errorf("rebuilt player_stats differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if diff := cmp.Diff(liveTournament, f.tournamentStatsRows(t)); diff != "" {
		t.Errorf("rebuilt tournament_player_stats differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if diff := cmp.Diff(livePlaces, f.recentPlacesRows(t)); diff != "" {
		t.Errorf("rebuilt player_recent_places differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if diff := cmp.Diff(liveAchievements, f.playerAchievementsRows(t)); diff != "" {
		t.Errorf("rebuilt player_achievements differ from the live ones (-live +rebuilt):\n%s", diff)
	}
}

func TestRun_WhenASanmaGameIsStoredToo_ShouldFillItsOwnRowAndLeaveTheFourPlayerOneAsWithoutIt(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "full_game")
	f.saveReplay(t, played)
	f.recordLive(t, played)
	code, out := f.run(t)
	if code != 0 {
		t.Fatalf("run = %d, want 0; output:\n%s", code, out)
	}

	fourPlayerRow := f.playerStatsRows(t)[humanKey]
	sanma := readReplay(t, sanmaReplayPath)
	f.saveReplay(t, sanma)
	f.recordLiveAs(t, store.GameTypeSanmaHanchan, sanma, 0, firstStart)
	f.clearTotals(t)

	code, out = f.run(t)
	if code != 0 {
		t.Fatalf("run with a sanma game = %d, want 0; output:\n%s", code, out)
	}

	sanmaRow, err := json.Marshal(playerstats.Stored(sanma.folded.Seats[0]))
	if err != nil {
		t.Fatalf("encode the sanma game's stats: %v", err)
	}

	want := map[string]string{humanKey: fourPlayerRow, humanSanmaKey: string(sanmaRow)}
	if diff := cmp.Diff(want, f.playerStatsRows(t)); diff != "" {
		t.Errorf("rebuilt player_stats mismatch (-want +got):\n%s", diff)
	}
}

func TestRun_WhenTheLobbyHasNotMigratedTheTournamentView_ShouldFailAndKeepTheStoredRows(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "full_game")
	f.saveReplay(t, played)
	f.recordLive(t, played)
	stored := f.playerStatsRows(t)
	_, err := openConn(t, f.path).ExecContext(t.Context(), "DROP VIEW tournament_of_game")
	if err != nil {
		t.Fatalf("drop the tournament view: %v", err)
	}

	code, out := f.run(t)
	if code != exitFailed || !strings.Contains(out, store.ErrNoLobbyViews.Error()) {
		t.Errorf("run = %d, want %d naming the missing view; output:\n%s", code, exitFailed, out)
	}
	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed without the tournament view (-before +after):\n%s", diff)
	}
}

func TestRun_WhenTheReplayDirOrAGamesReplayIsMissing_ShouldFailAndKeepTheStoredRows(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "full_game")
	f.recordLive(t, played)
	stored := f.playerStatsRows(t)

	code, out := f.run(t, "-skip-unreadable")
	if code != exitFailed {
		t.Errorf("run -skip-unreadable without a replay dir = %d, want %d; output:\n%s", code, exitFailed, out)
	}

	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed without a replay dir (-before +after):\n%s", diff)
	}

	err := os.MkdirAll(f.replayDir, 0o750)
	if err != nil {
		t.Fatalf("create %s: %v", f.replayDir, err)
	}

	code, out = f.run(t)
	if code != exitFailed || !strings.Contains(out, "game "+played.folded.GameID+":") {
		t.Errorf("run without the game's replay = %d, want %d naming game %s; output:\n%s",
			code, exitFailed, played.folded.GameID, out)
	}

	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed without the game's replay (-before +after):\n%s", diff)
	}
}

func TestReplacePlayerTotals_WhenAStreakGoesOnAfterTheSnapshot_ShouldRebuildTheLiveRows(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "eager_game")
	loser, winner := played.seatAtPlace(t, 4), played.seatAtPlace(t, 1)
	r := stats.Rebuilder{Replays: replayfile.New(f.replayDir), Out: io.Discard}

	var snapshot []store.CompletedGame
	for i, game := range []struct {
		id   string
		seat int
	}{{"game-4", loser}, {"game-3", winner}, {"game-2", winner}, {"game-1", winner}} {
		if i == 3 {
			f.dropEndTimeOffset(t, "game-3")
			var err error
			snapshot, err = f.db.CompletedGames(t.Context())
			if err != nil {
				t.Fatalf("CompletedGames: %v", err)
			}
		}

		replay := played.withGameID(t, game.id)
		f.saveReplay(t, replay)
		f.addToTournament(t, game.id, "cup")
		f.recordLiveAs(t, store.GameTypeHanchan, replay, game.seat, firstStart.Add(time.Duration(i)*22*time.Hour))
	}

	totals, err := r.Fold(t.Context(), store.Totals{}, snapshot)
	if err != nil {
		t.Fatalf("fold the snapshot: %v", err)
	}

	liveStats, livePlaces, liveAchievements := f.playerStatsRows(t), f.recentPlacesRows(t), f.playerAchievementsRows(t)
	live := f.achievementRecord(t)
	const fourthPlaceGame, firstWin, thirdFirst = 4009, 4035, 1002
	firstDay := store.UTCDay(firstStart)
	if live.Progress[achievements.SlotFourPlayerFirstStreak] != 3 || live.Days[fourthPlaceGame] != firstDay ||
		live.Days[firstWin] != live.Days[thirdFirst] || live.Days[thirdFirst] <= firstDay+1 {
		t.Fatalf("live record = %+v, want a 1st streak of 3 reached days after the first game", live)
	}

	f.clearTotals(t)
	_, err = openConn(t, f.path).ExecContext(t.Context(), "DELETE FROM tournament_games")
	if err != nil {
		t.Fatalf("delete the tournament: %v", err)
	}

	foldLate := func(onto store.Totals, late []store.CompletedGame) (store.Totals, error) {
		return r.Fold(t.Context(), onto, late)
	}
	written, err := f.db.ReplacePlayerTotals(t.Context(), stats.GameIDs(snapshot), totals, foldLate)
	if err != nil || written != 1 {
		t.Fatalf("ReplacePlayerTotals = %d, %v; want 1 row", written, err)
	}

	if diff := cmp.Diff(liveStats, f.playerStatsRows(t)); diff != "" {
		t.Errorf("rebuilt player_stats differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if diff := cmp.Diff(livePlaces, f.recentPlacesRows(t)); diff != "" {
		t.Errorf("rebuilt player_recent_places differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if diff := cmp.Diff(liveAchievements, f.playerAchievementsRows(t)); diff != "" {
		t.Errorf("rebuilt player_achievements differ from the live ones (-live +rebuilt):\n%s", diff)
	}
	if got := f.tournamentStatsRows(t); len(got) != 0 {
		t.Errorf("tournament_player_stats of a tournament deleted since the snapshot = %v, want none", got)
	}
}

func TestReplacePlayerTotals_WhenASnapshotGameIsDeletedBeforeTheReplace_ShouldRefuseAndKeepTheRows(t *testing.T) {
	f := newFixture(t)
	played := readFixture(t, "full_game")
	f.saveReplay(t, played)
	f.recordLive(t, played)
	stored := f.playerStatsRows(t)

	r := stats.Rebuilder{Replays: replayfile.New(f.replayDir), Out: io.Discard}
	snapshot, err := f.db.CompletedGames(t.Context())
	if err != nil {
		t.Fatalf("CompletedGames: %v", err)
	}

	totals, err := r.Fold(t.Context(), store.Totals{}, snapshot)
	if err != nil {
		t.Fatalf("fold the snapshot: %v", err)
	}

	_, err = openConn(t, f.path).ExecContext(t.Context(), "DELETE FROM played_games WHERE id = ?", played.folded.GameID)
	if err != nil {
		t.Fatalf("delete the game: %v", err)
	}

	foldLate := func(onto store.Totals, late []store.CompletedGame) (store.Totals, error) {
		return r.Fold(t.Context(), onto, late)
	}
	_, err = f.db.ReplacePlayerTotals(t.Context(), stats.GameIDs(snapshot), totals, foldLate)
	if !errors.Is(err, store.ErrSnapshotChanged) {
		t.Errorf("ReplacePlayerTotals error = %v, want ErrSnapshotChanged", err)
	}
	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed (-before +after):\n%s", diff)
	}
}
