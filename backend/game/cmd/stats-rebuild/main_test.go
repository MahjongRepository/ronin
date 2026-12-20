package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	rewrittenDir      = "../../internal/wire/testdata/rewritten/"
	lobbyAccountsPath = "../../../internal/testdata/lobby_accounts.sql"
	humanID           = "human-id"
	humanKey          = humanID + " hanchan"
	humanSanmaKey     = humanID + " sanma_hanchan"
	sanmaReplayPath   = "../../../../frontend/game_v2/src/fixtures/replays-sanma/game_end.msgpack"
)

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

func foldFixture(t *testing.T, name string) ([]byte, stats.Game) {
	t.Helper()
	return foldReplay(t, rewrittenDir+name+".msgpack")
}

func foldReplay(t *testing.T, path string) ([]byte, stats.Game) {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("decode %s: %v", path, err)
	}

	folded, err := stats.Fold(records[1:])
	if err != nil {
		t.Fatalf("fold %s: %v", path, err)
	}

	return content, folded
}

func (f fixture) saveReplay(t *testing.T, gameID string, content []byte) {
	t.Helper()
	err := replayfile.New(f.replayDir).Save(gameID, content)
	if err != nil {
		t.Fatalf("save replay %s: %v", gameID, err)
	}
}

func (f fixture) recordLive(t *testing.T, folded stats.Game) {
	t.Helper()
	f.recordLiveAs(t, store.GameTypeHanchan, folded)
}

func (f fixture) recordLiveAs(t *testing.T, gameType string, folded stats.Game) {
	t.Helper()
	seats := len(folded.Seats)
	start := store.GameStart{
		GameID:    folded.GameID,
		StartedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
		GameType:  gameType,
		Seats: []store.Player{
			{Name: "human", UserID: humanID},
			{Name: "Tsumogiri 1"},
			{Name: "guest", UserID: "guest-id"},
			{Name: "Tsumogiri 2"},
		}[:seats],
	}
	result := store.Result{
		RoundsPlayed: 8,
		Placements: []store.Placement{
			{Seat: 0, Place: 1, Score: 40000, FinalScore: 500},
			{Seat: 1, Place: 2, Score: 30000, FinalScore: 100},
			{Seat: 2, Place: 3, Score: 20000, FinalScore: -200},
			{Seat: 3, Place: 4, Score: 10000, FinalScore: -400},
		}[:seats],
		SeatStats: folded.Seats,
	}

	err := f.db.RecordStart(t.Context(), start)
	if err != nil {
		t.Fatalf("RecordStart(%s): %v", folded.GameID, err)
	}

	err = f.db.RecordCompleted(t.Context(), start, start.StartedAt.Add(time.Hour), result)
	if err != nil {
		t.Fatalf("RecordCompleted(%s): %v", folded.GameID, err)
	}
}

func (f fixture) run(t *testing.T, flags ...string) (int, string) {
	t.Helper()
	var out bytes.Buffer
	args := append([]string{"-replay-dir", f.replayDir, "-database", f.path}, flags...)
	code := run(t.Context(), args, func(string) string { return "" }, &out, &out)
	return code, out.String()
}

func (f fixture) clearPlayerStats(t *testing.T) {
	t.Helper()
	_, err := openConn(t, f.path).ExecContext(t.Context(), "DELETE FROM player_stats")
	if err != nil {
		t.Fatalf("clear player_stats: %v", err)
	}
}

func (f fixture) playerStatsRows(t *testing.T) map[string]string {
	t.Helper()
	rows, err := openConn(t, f.path).QueryContext(t.Context(), "SELECT user_id, game_type, data FROM player_stats")
	if err != nil {
		t.Fatalf("select player_stats: %v", err)
	}
	defer func() {
		closeErr := rows.Close()
		if closeErr != nil {
			t.Errorf("close rows: %v", closeErr)
		}
	}()

	byKey := map[string]string{}
	for rows.Next() {
		var userID, gameType, data string
		err = rows.Scan(&userID, &gameType, &data)
		if err != nil {
			t.Fatalf("scan player_stats: %v", err)
		}
		byKey[userID+" "+gameType] = data
	}

	if rows.Err() != nil {
		t.Fatalf("read player_stats: %v", rows.Err())
	}

	return byKey
}

func TestRun_WhenRebuildingALiveRecordedGame_ShouldWriteByteEqualRows(t *testing.T) {
	f := newFixture(t)
	content, folded := foldFixture(t, "full_game")
	f.saveReplay(t, folded.GameID, content)
	f.recordLive(t, folded)
	live := f.playerStatsRows(t)
	if len(live) != 1 || len(live[humanKey]) <= len("{}") {
		t.Fatalf("live player_stats = %v, want one non-empty row of %s", live, humanKey)
	}

	f.clearPlayerStats(t)

	code, out := f.run(t)
	if code != 0 {
		t.Fatalf("run = %d, want 0; output:\n%s", code, out)
	}

	if diff := cmp.Diff(live, f.playerStatsRows(t)); diff != "" {
		t.Errorf("rebuilt player_stats differ from the live ones (-live +rebuilt):\n%s", diff)
	}
}

func TestRun_WhenASanmaGameIsStoredToo_ShouldFillItsOwnRowAndLeaveTheFourPlayerOneAsWithoutIt(t *testing.T) {
	f := newFixture(t)
	content, folded := foldFixture(t, "full_game")
	f.saveReplay(t, folded.GameID, content)
	f.recordLive(t, folded)
	code, out := f.run(t)
	if code != 0 {
		t.Fatalf("run = %d, want 0; output:\n%s", code, out)
	}

	fourPlayerRow := f.playerStatsRows(t)[humanKey]
	sanmaContent, sanmaFolded := foldReplay(t, sanmaReplayPath)
	f.saveReplay(t, sanmaFolded.GameID, sanmaContent)
	f.recordLiveAs(t, store.GameTypeSanmaHanchan, sanmaFolded)
	f.clearPlayerStats(t)

	code, out = f.run(t)
	if code != 0 {
		t.Fatalf("run with a sanma game = %d, want 0; output:\n%s", code, out)
	}

	sanmaRow, err := json.Marshal(sanmaFolded.Seats[0])
	if err != nil {
		t.Fatalf("encode the sanma game's stats: %v", err)
	}

	want := map[string]string{humanKey: fourPlayerRow, humanSanmaKey: string(sanmaRow)}
	if diff := cmp.Diff(want, f.playerStatsRows(t)); diff != "" {
		t.Errorf("rebuilt player_stats mismatch (-want +got):\n%s", diff)
	}
}

func TestRun_WhenTheLobbyHasNotMigratedTheAccountsView_ShouldFailAndKeepTheStoredRows(t *testing.T) {
	f := newFixture(t)
	content, folded := foldFixture(t, "full_game")
	f.saveReplay(t, folded.GameID, content)
	f.recordLive(t, folded)
	stored := f.playerStatsRows(t)
	_, err := openConn(t, f.path).ExecContext(t.Context(), "DROP VIEW registered_accounts")
	if err != nil {
		t.Fatalf("drop the accounts view: %v", err)
	}

	code, out := f.run(t)
	if code != exitFailed || !strings.Contains(out, store.ErrNoAccountsView.Error()) {
		t.Errorf("run = %d, want %d naming the missing view; output:\n%s", code, exitFailed, out)
	}
	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed without the accounts view (-before +after):\n%s", diff)
	}
}

func TestRun_WhenTheReplayDirOrAGamesReplayIsMissing_ShouldFailAndKeepTheStoredRows(t *testing.T) {
	f := newFixture(t)
	_, folded := foldFixture(t, "full_game")
	f.recordLive(t, folded)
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
	if code != exitFailed || !strings.Contains(out, "game "+folded.GameID+":") {
		t.Errorf("run without the game's replay = %d, want %d naming game %s; output:\n%s",
			code, exitFailed, folded.GameID, out)
	}

	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed without the game's replay (-before +after):\n%s", diff)
	}
}

func TestReplacePlayerStats_WhenAGameCompletesAfterTheSnapshot_ShouldCountItExactlyOnce(t *testing.T) {
	f := newFixture(t)
	contentA, foldedA := foldFixture(t, "full_game")
	contentB, foldedB := foldFixture(t, "eager_game")
	f.saveReplay(t, foldedA.GameID, contentA)
	f.saveReplay(t, foldedB.GameID, contentB)
	f.recordLive(t, foldedA)

	r := stats.Rebuilder{Replays: replayfile.New(f.replayDir), Out: io.Discard}
	snapshot, err := f.db.CompletedGames(t.Context())
	if err != nil {
		t.Fatalf("CompletedGames: %v", err)
	}

	totals, err := r.Fold(t.Context(), snapshot)
	if err != nil {
		t.Fatalf("fold the snapshot: %v", err)
	}

	f.clearPlayerStats(t)
	f.recordLive(t, foldedB)
	foldLate := func(late []store.CompletedGame) (store.StatsTotals, error) { return r.Fold(t.Context(), late) }
	written, err := f.db.ReplacePlayerStats(t.Context(), stats.GameIDs(snapshot), totals, foldLate)
	if err != nil || written != 1 {
		t.Fatalf("ReplacePlayerStats = %d, %v; want 1 row", written, err)
	}

	want, err := json.Marshal(foldedA.Seats[0].Merge(foldedB.Seats[0]))
	if err != nil {
		t.Fatalf("encode A+B: %v", err)
	}

	if diff := cmp.Diff(map[string]string{humanKey: string(want)}, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats differ from A+B (-want +got):\n%s", diff)
	}
}

func TestReplacePlayerStats_WhenASnapshotGameIsDeletedBeforeTheReplace_ShouldRefuseAndKeepTheRows(t *testing.T) {
	f := newFixture(t)
	content, folded := foldFixture(t, "full_game")
	f.saveReplay(t, folded.GameID, content)
	f.recordLive(t, folded)
	stored := f.playerStatsRows(t)

	r := stats.Rebuilder{Replays: replayfile.New(f.replayDir), Out: io.Discard}
	snapshot, err := f.db.CompletedGames(t.Context())
	if err != nil {
		t.Fatalf("CompletedGames: %v", err)
	}

	totals, err := r.Fold(t.Context(), snapshot)
	if err != nil {
		t.Fatalf("fold the snapshot: %v", err)
	}

	err = f.db.DeleteGames(t.Context(), []string{folded.GameID})
	if err != nil {
		t.Fatalf("DeleteGames: %v", err)
	}

	foldLate := func(late []store.CompletedGame) (store.StatsTotals, error) { return r.Fold(t.Context(), late) }
	_, err = f.db.ReplacePlayerStats(t.Context(), stats.GameIDs(snapshot), totals, foldLate)
	if !errors.Is(err, store.ErrSnapshotChanged) {
		t.Errorf("ReplacePlayerStats error = %v, want ErrSnapshotChanged", err)
	}
	if diff := cmp.Diff(stored, f.playerStatsRows(t)); diff != "" {
		t.Errorf("player_stats changed (-before +after):\n%s", diff)
	}
}
