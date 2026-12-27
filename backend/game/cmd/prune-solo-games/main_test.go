package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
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
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	rewrittenDir      = "../../internal/wire/testdata/rewritten/"
	lobbyAccountsPath = "../../../internal/testdata/lobby_accounts.sql"
	humanID           = "human-id"
	friendID          = "friend-id"
	abandonedSoloID   = "solo-abandoned"
	failedSoloID      = "solo-failed"
)

type fixture struct {
	db        *store.DB
	path      string
	replayDir string
	replays   replayfile.Dir
	startedAt time.Time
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

	for _, id := range []string{humanID, friendID} {
		_, err = conn.ExecContext(t.Context(), "INSERT INTO players (id, username, account_type) VALUES (?, ?, 'human')", id, id)
		if err != nil {
			t.Fatalf("insert account %s: %v", id, err)
		}
	}

	replayDir := filepath.Join(dir, "replays")
	return fixture{
		db: db, path: path, replayDir: replayDir, replays: replayfile.New(replayDir),
		startedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
	}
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

func (f fixture) start(t *testing.T, gameID string, userIDs ...string) store.GameStart {
	t.Helper()
	seats := []store.Player{{Name: "ai-tsumogiri-1"}, {Name: "ai-tsumogiri-2"}, {Name: "ai-tsumogiri-3"}, {Name: "ai-tsumogiri-4"}}
	for seat, id := range userIDs {
		seats[seat] = store.Player{Name: id, UserID: id}
	}

	start := store.GameStart{GameID: gameID, StartedAt: f.startedAt, GameType: "hanchan", Seats: seats}
	err := f.db.RecordStart(t.Context(), start)
	if err != nil {
		t.Fatalf("RecordStart(%s): %v", gameID, err)
	}

	return start
}

func (f fixture) complete(t *testing.T, fixtureName string, userIDs ...string) stats.Game {
	t.Helper()
	content, err := os.ReadFile(rewrittenDir + fixtureName + ".msgpack")
	if err != nil {
		t.Fatalf("read %s: %v", fixtureName, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("decode %s: %v", fixtureName, err)
	}

	folded, err := stats.Fold(records[1:])
	if err != nil {
		t.Fatalf("fold %s: %v", fixtureName, err)
	}

	err = f.replays.Save(folded.GameID, content)
	if err != nil {
		t.Fatalf("save replay %s: %v", folded.GameID, err)
	}

	start := f.start(t, folded.GameID, userIDs...)
	result := store.Result{RoundsPlayed: 1, SeatStats: folded.Seats}
	for seat := range start.Seats {
		result.Placements = append(result.Placements, store.Placement{Seat: seat, Place: seat + 1})
	}

	_, err = f.db.RecordCompleted(t.Context(), start, f.startedAt.Add(time.Hour), result)
	if err != nil {
		t.Fatalf("RecordCompleted(%s): %v", folded.GameID, err)
	}

	return folded
}

func (f fixture) run(t *testing.T, flags ...string) (int, string) {
	t.Helper()
	var out bytes.Buffer
	args := append([]string{"-replay-dir", f.replayDir, "-database", f.path}, flags...)
	code := run(t.Context(), args, func(string) string { return "" }, &out, &out)
	return code, out.String()
}

func (f fixture) gameIDs(t *testing.T) []string {
	t.Helper()
	rows, err := openConn(t, f.path).QueryContext(t.Context(), "SELECT id FROM played_games ORDER BY id")
	if err != nil {
		t.Fatalf("select played_games: %v", err)
	}
	defer func() {
		closeErr := rows.Close()
		if closeErr != nil {
			t.Errorf("close rows: %v", closeErr)
		}
	}()

	var ids []string
	for rows.Next() {
		var id string
		err = rows.Scan(&id)
		if err != nil {
			t.Fatalf("scan played_games: %v", err)
		}
		ids = append(ids, id)
	}

	if rows.Err() != nil {
		t.Fatalf("read played_games: %v", rows.Err())
	}

	return ids
}

func (f fixture) humanStats(t *testing.T) string {
	t.Helper()
	var data string
	err := openConn(t, f.path).QueryRowContext(t.Context(),
		"SELECT data FROM player_stats WHERE user_id = ?", humanID).Scan(&data)
	if err != nil {
		t.Fatalf("read %s's player_stats: %v", humanID, err)
	}

	return data
}

func TestRun_WhenSoloGamesAreStored_ShouldListThemAndDeleteThemWithTheirReplaysAndStatsOnlyWithApply(t *testing.T) {
	f := newFixture(t)
	solo := f.complete(t, "full_game", humanID)
	shared := f.complete(t, "eager_game", humanID, friendID)
	start := f.start(t, abandonedSoloID, humanID)
	err := f.db.RecordAbandoned(t.Context(), start, f.startedAt)
	if err != nil {
		t.Fatalf("RecordAbandoned: %v", err)
	}

	start = f.start(t, failedSoloID, humanID)
	err = f.db.RecordFailed(t.Context(), start, f.startedAt)
	if err != nil {
		t.Fatalf("RecordFailed: %v", err)
	}

	before := f.gameIDs(t)
	code, out := f.run(t)
	if code != 0 || !strings.Contains(out, "solo games: 3 (1 completed, 2 not completed)") {
		t.Fatalf("dry run = %d, want 0 listing 3 solo games; output:\n%s", code, out)
	}
	if diff := cmp.Diff(before, f.gameIDs(t)); diff != "" {
		t.Errorf("the dry run changed played_games (-before +after):\n%s", diff)
	}

	code, out = f.run(t, "-apply")
	if code != 0 {
		t.Fatalf("run -apply = %d, want 0; output:\n%s", code, out)
	}

	if diff := cmp.Diff([]string{shared.GameID}, f.gameIDs(t)); diff != "" {
		t.Errorf("played_games after -apply (-want +got):\n%s", diff)
	}

	_, err = f.replays.Read(solo.GameID)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("Read(%s) error = %v, want the solo game's replay removed", solo.GameID, err)
	}

	_, err = f.replays.Read(shared.GameID)
	if err != nil {
		t.Errorf("Read(%s) error = %v, want the shared game's replay kept", shared.GameID, err)
	}

	wantStats, err := json.Marshal(playerstats.Stored(shared.Seats[0]))
	if err != nil {
		t.Fatalf("encode the shared game's stats: %v", err)
	}
	if diff := cmp.Diff(string(wantStats), f.humanStats(t)); diff != "" {
		t.Errorf("%s's player_stats differ from the shared game's alone (-want +got):\n%s", humanID, diff)
	}
}

func TestRun_WhenTheReplayDirIsMissing_ShouldFailBeforeChangingAnything(t *testing.T) {
	f := newFixture(t)
	f.complete(t, "full_game", humanID)
	f.complete(t, "eager_game", humanID, friendID)
	rows, stats := f.gameIDs(t), f.humanStats(t)

	code, out := f.run(t, "-replay-dir", filepath.Join(f.replayDir, "missing"), "-apply", "-skip-unreadable")
	if code != exitFailed {
		t.Errorf("run with a missing replay dir = %d, want %d; output:\n%s", code, exitFailed, out)
	}
	if diff := cmp.Diff(rows, f.gameIDs(t)); diff != "" {
		t.Errorf("played_games changed (-before +after):\n%s", diff)
	}
	if diff := cmp.Diff(stats, f.humanStats(t)); diff != "" {
		t.Errorf("player_stats changed (-before +after):\n%s", diff)
	}
}

func TestRun_WhenAReplayCannotBeRemoved_ShouldKeepTheRowsForARerunThatFinishesTheJob(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root removes a file from a read-only directory, so the removal cannot be made to fail")
	}

	f := newFixture(t)
	solo := f.complete(t, "full_game", humanID)
	shard := filepath.Dir(filepath.Join(f.replayDir, replayfile.Path(solo.GameID)))
	err := os.Chmod(shard, 0o500)
	if err != nil {
		t.Fatalf("lock %s: %v", shard, err)
	}

	code, out := f.run(t, "-apply")
	if code != exitFailed {
		t.Errorf("run -apply with a locked replay = %d, want %d; output:\n%s", code, exitFailed, out)
	}
	if diff := cmp.Diff([]string{solo.GameID}, f.gameIDs(t)); diff != "" {
		t.Errorf("played_games after the failed removal (-want +got):\n%s", diff)
	}

	err = os.Chmod(shard, 0o700)
	if err != nil {
		t.Fatalf("unlock %s: %v", shard, err)
	}

	code, out = f.run(t, "-apply")
	if code != 0 || len(f.gameIDs(t)) != 0 {
		t.Errorf("rerun -apply = %d leaving %v, want 0 and no rows; output:\n%s", code, f.gameIDs(t), out)
	}
}

func TestRun_WhenTheReplayDirHoldsNoReplayOfACompletedGame_ShouldRefuseBeforeChangingAnything(t *testing.T) {
	f := newFixture(t)
	f.complete(t, "full_game", humanID)
	f.complete(t, "eager_game", humanID, friendID)
	rows, stats := f.gameIDs(t), f.humanStats(t)
	empty := t.TempDir()

	code, out := f.run(t, "-replay-dir", empty, "-apply", "-skip-unreadable")
	if code != exitFailed || !strings.Contains(out, "right -replay-dir") {
		t.Errorf("run with an empty replay dir = %d, want %d naming the dir; output:\n%s", code, exitFailed, out)
	}
	if diff := cmp.Diff(rows, f.gameIDs(t)); diff != "" {
		t.Errorf("played_games changed (-before +after):\n%s", diff)
	}
	if diff := cmp.Diff(stats, f.humanStats(t)); diff != "" {
		t.Errorf("player_stats changed (-before +after):\n%s", diff)
	}
}

func TestRun_WhenTheLobbyHasNotMigratedTheAccountsView_ShouldRefuseBeforeChangingAnything(t *testing.T) {
	f := newFixture(t)
	solo := f.complete(t, "full_game", humanID)
	f.complete(t, "eager_game", humanID, friendID)
	rows, stats := f.gameIDs(t), f.humanStats(t)
	_, err := openConn(t, f.path).ExecContext(t.Context(), "DROP VIEW registered_accounts")
	if err != nil {
		t.Fatalf("drop the registered_accounts view: %v", err)
	}

	code, out := f.run(t, "-apply")
	if code != exitFailed || !strings.Contains(out, "registered_accounts") {
		t.Errorf("run -apply with no accounts view = %d, want %d naming the view; output:\n%s", code, exitFailed, out)
	}
	_, err = f.replays.Read(solo.GameID)
	if err != nil {
		t.Errorf("Read(%s) error = %v, want the solo game's replay kept", solo.GameID, err)
	}
	if diff := cmp.Diff(rows, f.gameIDs(t)); diff != "" {
		t.Errorf("played_games changed (-before +after):\n%s", diff)
	}
	if diff := cmp.Diff(stats, f.humanStats(t)); diff != "" {
		t.Errorf("player_stats changed (-before +after):\n%s", diff)
	}
}
