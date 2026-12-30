package main

import (
	"bytes"
	"database/sql"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	replayPath            = "../../internal/wire/testdata/rewritten/full_game.msgpack"
	lobbyAccountsPath     = "../../../internal/testdata/lobby_accounts.sql"
	playedGamePlayersPath = "../../../lobby/internal/db/migrations/0002_played_game_players.sql"
	insertAccountsSQL     = `INSERT INTO players (id, username, account_type, bot_level) VALUES
		('human-id', 'human', 'human', NULL), ('tolstoy-id', 'ai-tolstoy', 'bot', 'hard'), ('zeus-id', 'ai-zeus', 'bot', 'hard')`
)

var startedAt = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

type fixture struct {
	db        *store.DB
	conn      *sql.DB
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

	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}

	t.Cleanup(func() {
		for _, closer := range []io.Closer{conn, db} {
			closeErr := closer.Close()
			if closeErr != nil {
				t.Errorf("Close: %v", closeErr)
			}
		}
	})

	f := fixture{db: db, conn: conn, path: path, replayDir: filepath.Join(dir, "replays")}
	f.exec(t, string(readFile(t, lobbyAccountsPath)))
	f.exec(t, string(readFile(t, playedGamePlayersPath)))
	f.exec(t, insertAccountsSQL)
	return f
}

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	return content
}

func (f fixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	_, err := f.conn.ExecContext(t.Context(), query, args...)
	if err != nil {
		t.Fatalf("%s: %v", query, err)
	}
}

func seatsNamed(names [4]string) []store.Player {
	return []store.Player{
		{Name: names[0], UserID: "zeus-id"},
		{Name: names[1], UserID: "human-id"},
		{Name: names[2]},
		{Name: names[3], UserID: "tolstoy-id"},
	}
}

func replayOf(t *testing.T, gameID string, names [4]string) []byte {
	t.Helper()
	records, err := wire.DecodeReplay(readFile(t, replayPath))
	if err != nil {
		t.Fatalf("decode %s: %v", replayPath, err)
	}

	players, _ := records[1].Get(wire.KeyPlayers)
	for seat, entry := range players.(wire.Array) {
		setField(entry.(wire.Map), wire.KeyName, names[seat])
	}

	setField(records[1], wire.KeyGameID, gameID)
	content, err := messaging.EncodeReplayRecords(records[1:])
	if err != nil {
		t.Fatalf("encode the replay of %s: %v", gameID, err)
	}

	return content
}

func setField(m wire.Map, key wire.Key, value string) {
	for i := range m {
		if m[i].Key == key {
			m[i].Value = wire.Str(value)
		}
	}
}

func (f fixture) playCompleted(t *testing.T, gameID string, names [4]string) {
	t.Helper()
	err := replayfile.New(f.replayDir).Save(gameID, replayOf(t, gameID, names))
	if err != nil {
		t.Fatalf("Save(%s): %v", gameID, err)
	}

	start := store.GameStart{GameID: gameID, StartedAt: startedAt, GameType: store.GameTypeHanchan, Seats: seatsNamed(names)}
	_, err = f.db.RecordCompleted(t.Context(), start, startedAt.Add(time.Hour), store.Result{
		RoundsPlayed: 8,
		Placements: []store.Placement{
			{Seat: 3, Place: 1, Score: 40000, FinalScore: 500},
			{Seat: 1, Place: 2, Score: 30000, FinalScore: 100},
			{Seat: 0, Place: 3, Score: 20000, FinalScore: -200},
			{Seat: 2, Place: 4, Score: 10000, FinalScore: -400},
		},
	})
	if err != nil {
		t.Fatalf("RecordCompleted(%s): %v", gameID, err)
	}

	f.exec(t, "UPDATE played_games SET data = json_set(data, '$.unknown', 'kept') WHERE id = ?", gameID)
}

func (f fixture) run(t *testing.T, flags ...string) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	args := append([]string{"-replay-dir", f.replayDir, "-database", f.path}, flags...)
	code = run(t.Context(), args, func(string) string { return "" }, &out, &errOut)
	return code, out.String(), errOut.String()
}

type storedGame struct {
	Row     string
	Players string
	Replay  string
}

func (f fixture) stored(t *testing.T, gameID string) storedGame {
	t.Helper()
	var game storedGame
	err := f.conn.QueryRowContext(t.Context(), "SELECT data, (SELECT group_concat(user_id || '=' || name, ' ' ORDER BY user_id) "+
		"FROM played_game_players WHERE game_id = played_games.id) FROM played_games WHERE id = ?", gameID).
		Scan(&game.Row, &game.Players)
	if err != nil {
		t.Fatalf("read game %s: %v", gameID, err)
	}

	path := filepath.Join(f.replayDir, replayfile.Path(gameID))
	if _, statErr := os.Stat(path); statErr == nil {
		game.Replay = string(readFile(t, path))
	}

	return game
}

func TestRun_WhenAnOldGameHasLevelledBots_ShouldRenameThemInItsRowAndReplayOnce(t *testing.T) {
	f := newFixture(t)
	old := [4]string{"ai-zeus", "human", "ai-hard-1", "ai-tolstoy"}
	f.playCompleted(t, "old-game", old)
	f.playCompleted(t, "cup-game", old)
	f.exec(t, "INSERT INTO tournament_games (game_id, tournament_id, players, created_at) VALUES ('cup-game', 'cup', '[]', 1)")
	before, cupBefore := f.stored(t, "old-game"), f.stored(t, "cup-game")

	code, out, errOut := f.run(t, "-dry-run")
	if code != 0 || !strings.HasSuffix(out, "would rename 2 bot seats in 1 games\n") {
		t.Errorf("run -dry-run = %d; output:\n%s%s", code, out, errOut)
	}
	if diff := cmp.Diff(before, f.stored(t, "old-game")); diff != "" {
		t.Errorf("a dry run changed the game (-before +after):\n%s", diff)
	}

	code, out, errOut = f.run(t)
	if code != 0 || !strings.HasSuffix(out, "\nrenamed 2 bot seats in 1 games\n") {
		t.Errorf("run = %d; output:\n%s%s", code, out, errOut)
	}

	after := f.stored(t, "old-game")
	replay, err := replayfile.Decompress([]byte(after.Replay), wire.MaxReplayBytes)
	if err != nil {
		t.Fatalf("Decompress: %v", err)
	}
	if !bytes.Equal(replay, replayOf(t, "old-game", [4]string{"ai-hard-2", "human", "ai-hard-1", "ai-hard-3"})) {
		t.Error("the replay is not the old one with only the bots' names changed")
	}

	want := storedGame{
		Row:     strings.NewReplacer("ai-zeus", "ai-hard-2", "ai-tolstoy", "ai-hard-3").Replace(before.Row),
		Players: "=ai-hard-1 human-id=human tolstoy-id=ai-hard-3 zeus-id=ai-hard-2",
		Replay:  after.Replay,
	}
	if diff := cmp.Diff(want, after); diff != "" {
		t.Errorf("renamed game mismatch (-want +got):\n%s", diff)
	}

	f.exec(t, "UPDATE played_games SET data = ? WHERE id = 'old-game'", before.Row)
	code, out, errOut = f.run(t)
	if code != 0 {
		t.Errorf("run after one stopped between the replay and the row = %d; output:\n%s%s", code, out, errOut)
	}
	if diff := cmp.Diff(after, f.stored(t, "old-game")); diff != "" {
		t.Errorf("the rerun did not finish the stopped run (-want +got):\n%s", diff)
	}

	code, out, errOut = f.run(t)
	if code != 0 || out != "renamed 0 bot seats in 0 games\n" {
		t.Errorf("run with nothing left = %d; output:\n%s%s", code, out, errOut)
	}
	if diff := cmp.Diff(after, f.stored(t, "old-game")); diff != "" {
		t.Errorf("a run with nothing left changed the game (-before +after):\n%s", diff)
	}
	if diff := cmp.Diff(cupBefore, f.stored(t, "cup-game")); diff != "" {
		t.Errorf("the tournament game changed (-before +after):\n%s", diff)
	}
}

func TestRun_WhenAReplayIsUnreadable_ShouldKeepItsGameRenameTheOthersAndFail(t *testing.T) {
	f := newFixture(t)
	names := [4]string{"ai-zeus", "human", "guest", "ai-tolstoy"}
	f.playCompleted(t, "broken-game", names)
	err := os.WriteFile(filepath.Join(f.replayDir, replayfile.Path("broken-game")), []byte("broken"), 0o600)
	if err != nil {
		t.Fatalf("break the replay: %v", err)
	}

	start := store.GameStart{GameID: "dropped-game", StartedAt: startedAt, GameType: store.GameTypeHanchan, Seats: seatsNamed(names)}
	err = f.db.RecordAbandoned(t.Context(), start, startedAt.Add(time.Hour))
	if err != nil {
		t.Fatalf("RecordAbandoned: %v", err)
	}

	before := f.stored(t, "broken-game")
	code, out, errOut := f.run(t)
	if code != exitFailed || !strings.Contains(errOut, "game broken-game:") {
		t.Errorf("run = %d, want %d naming broken-game; output:\n%s%s", code, exitFailed, out, errOut)
	}
	if diff := cmp.Diff(before, f.stored(t, "broken-game")); diff != "" {
		t.Errorf("the game of the unreadable replay changed (-before +after):\n%s", diff)
	}

	const want = "=guest human-id=human tolstoy-id=ai-hard-2 zeus-id=ai-hard-1"
	if got := f.stored(t, "dropped-game").Players; got != want {
		t.Errorf("players of the abandoned game without a replay = %q, want %q", got, want)
	}
}
