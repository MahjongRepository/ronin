package main

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"
)

const (
	gameID                = "d1ca5155-cf2a-467c-bcea-7c2d9253fb79"
	realtimeMicroseconds  = "1797391816720000"
	systemdAnalyzeOutput  = "  Original form: 2h ago\nNormalized form: Wed 2026-12-16 02:38:55 GMT\n       (in UTC): Wed 2026-12-16 02:38:55 UTC\n   UNIX seconds: @1797388735.459795\n       From now: 2h 0min ago\n"
	absentFromServerState = "unfinished in the database, absent from the game server's games (starting, ending, or lost)"
)

func journalEntry(t *testing.T, containerField, message string) string {
	t.Helper()

	entry, err := json.Marshal(map[string]string{
		"MESSAGE":              message,
		"__REALTIME_TIMESTAMP": realtimeMicroseconds,
		containerField:         "ronin-game-1",
	})
	if err != nil {
		t.Fatal(err)
	}

	return string(entry)
}

func TestParseJournalLine_WhenGameServerLogsUpperCaseLevels_ShouldReportOnlyTheErrorWithItsGameID(t *testing.T) {
	errorLine := `{"level": "ERROR", "msg": "game failed", "game_id": "` + gameID + `", "error": "boom"}`
	warningLine := `{"level": "WARN", "msg": "session error sent to client", "game_id": "` + gameID + `", "error_code": "x"}`
	want := time.Date(2026, 12, 16, 3, 30, 16, 720000000, time.UTC)

	for _, containerField := range []string{"CONTAINER_NAME", "SYSLOG_IDENTIFIER"} {
		t.Run(containerField, func(t *testing.T) {
			got, ok := parseJournalLine(journalEntry(t, containerField, errorLine))
			if !ok {
				t.Fatal("parseJournalLine skipped the error line")
			}
			if diff := cmp.Diff([]any{want, "ronin-game-1", gameID}, []any{got.at, got.container, got.gameID}); diff != "" {
				t.Errorf("parseJournalLine mismatch (-want +got):\n%s", diff)
			}

			_, ok = parseJournalLine(journalEntry(t, containerField, warningLine))
			if ok {
				t.Error("parseJournalLine reported the warning line")
			}

			_, ok = parseJournalLine(journalEntry(t, containerField, "panic: assignment to entry in nil map"))
			if !ok {
				t.Error("parseJournalLine skipped the Go panic line")
			}
		})
	}
}

func TestParseCutoff_WhenSystemdAnalyzeResolvesSince_ShouldBoundJournalAndRowsAtTheSameInstant(t *testing.T) {
	fractional, err := parseCutoff(systemdAnalyzeOutput)
	if err != nil {
		t.Fatal(err)
	}
	whole, err := parseCutoff("   UNIX seconds: @1772323200\n")
	if err != nil {
		t.Fatal(err)
	}

	want := []cutoff{
		{journalSince: "@1797388735.459795", utcISO: "2026-12-16T02:38:55.459795+00:00"},
		{journalSince: "@1772323200", utcISO: "2026-03-01T00:00:00+00:00"},
	}
	if diff := cmp.Diff(want, []cutoff{fractional, whole}, cmp.AllowUnexported(cutoff{})); diff != "" {
		t.Errorf("parseCutoff mismatch (-want +got):\n%s", diff)
	}
}

func TestDescribeState_WhenRowHasNoEndReason_ShouldFollowTheGameServersList(t *testing.T) {
	row := &gameRow{gameID: gameID, startedAt: "s", readable: true}
	tests := []struct {
		name string
		live liveGames
		want string
	}{
		{name: "listed", live: liveGames{known: true, ids: map[string]bool{gameID: true}}, want: "live"},
		{name: "not listed", live: liveGames{known: true, ids: map[string]bool{}}, want: absentFromServerState},
		{name: "unknown", live: liveGames{}, want: "unfinished in the database, live state unknown"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := describeState(row, tc.live); got != tc.want {
				t.Errorf("describeState = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLiveGamesOf_WhenAnswerHasNoGamesList_ShouldLeaveLiveStateUnknown(t *testing.T) {
	got := []liveGames{
		liveGamesOf(map[string]any{"playing_user_ids": []any{}}),
		liveGamesOf(map[string]any{"games": []any{map[string]any{"game_id": gameID}}}),
	}

	want := []liveGames{{}, {known: true, ids: map[string]bool{gameID: true}}}
	if diff := cmp.Diff(want, got, cmp.AllowUnexported(liveGames{})); diff != "" {
		t.Errorf("liveGamesOf mismatch (-want +got):\n%s", diff)
	}
}

func TestReadReportedGames_WhenRowsSpanTheCutoff_ShouldReportUnfinishedAndNamedRowsWithUnreadableData(t *testing.T) {
	databasePath := filepath.Join(t.TempDir(), "ronin.db")
	conn, err := sql.Open("sqlite", databasePath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		closeErr := conn.Close()
		if closeErr != nil {
			t.Error(closeErr)
		}
	})

	standings := `{"standings": [{"name": "MZQ"}, {"name": "ai-tolstoy"}]}`
	_, err = conn.ExecContext(t.Context(),
		"CREATE TABLE played_games (id TEXT, started_at TEXT, ended_at TEXT, end_reason TEXT, data TEXT);"+
			"INSERT INTO played_games VALUES "+
			"('old-error', '2026-12-16T02:38:55+00:00', 't', 'error', ?1),"+
			"('old-named', '2026-11-22T23:06:14.317228+00:00', 't', 'completed', ?1),"+
			"('new-completed', '2026-12-16T03:00:00+00:00', 't', 'completed', ?1),"+
			"('new-unfinished', '2026-12-16T03:10:00.000001+00:00', NULL, NULL, 'not json'),"+
			"('new-abandoned', '2026-12-16T02:38:56+00:00', 't', 'abandoned', ?1),"+
			"('at-cutoff', '2026-12-16T02:38:55.459795+00:00', 't', 'error', ?1)",
		standings)
	if err != nil {
		t.Fatal(err)
	}

	since, err := parseCutoff(systemdAnalyzeOutput)
	if err != nil {
		t.Fatal(err)
	}

	rows, err := readReportedGames(t.Context(), databasePath, since, map[string]bool{"old-named": true})
	if err != nil {
		t.Fatal(err)
	}

	type reported struct {
		GameID   string
		Players  []string
		Readable bool
	}
	got := make([]reported, 0, len(rows))
	for _, row := range rows {
		got = append(got, reported{GameID: row.gameID, Players: row.players, Readable: row.readable})
	}
	players := []string{"MZQ", "ai-tolstoy"}
	want := []reported{
		{GameID: "old-named", Players: players, Readable: true},
		{GameID: "at-cutoff", Players: players, Readable: true},
		{GameID: "new-abandoned", Players: players, Readable: true},
		{GameID: "new-unfinished"},
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("readReportedGames mismatch (-want +got):\n%s", diff)
	}
}

func TestDescribeReplay_WhenTheReplayCannotBeReached_ShouldNotCallItMissing(t *testing.T) {
	dir := t.TempDir()
	if got := describeReplay(dir, gameID); got != "no replay" {
		t.Errorf("describeReplay with nothing stored = %q, want no replay", got)
	}

	err := os.WriteFile(filepath.Join(dir, gameID[:2]), nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	if got := describeReplay(dir, gameID); !strings.HasPrefix(got, "replay unreadable: ") {
		t.Errorf("describeReplay behind a broken directory = %q, want replay unreadable", got)
	}
}
