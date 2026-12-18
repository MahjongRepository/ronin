package db_test

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
)

const schemaQuery = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"

type pythonSecrets struct {
	Human struct {
		UserID       string `json:"user_id"`
		APIToken     string `json:"api_token"`
		SessionToken string `json:"session_token"`
	} `json:"human"`
	Bot struct {
		UserID string `json:"user_id"`
		APIKey string `json:"api_key"`
	} `json:"bot"`
	OtherBots []struct {
		Username string `json:"username"`
		UserID   string `json:"user_id"`
		APIKey   string `json:"api_key"`
	} `json:"other_bots"`
	Guest struct {
		UserID       string `json:"user_id"`
		SessionToken string `json:"session_token"`
	} `json:"guest"`
	TournamentID string `json:"tournament_id"`
	GameID       string `json:"game_id"`
}

func TestMigrate_WhenOpeningFreshOrPythonData_ShouldMigrateForwardAndKeepTheData(t *testing.T) {
	fresh := filepath.Join(t.TempDir(), "fresh.db")
	conn := open(t, fresh)
	ledger := query(t, conn, "SELECT name, applied_at FROM schema_migrations ORDER BY name")
	freshSchema := query(t, conn, schemaQuery)
	closeDB(t, conn)

	conn = open(t, fresh)
	if diff := cmp.Diff(ledger, query(t, conn, "SELECT name, applied_at FROM schema_migrations ORDER BY name")); diff != "" {
		t.Errorf("ledger after a reopen (-first +reopened):\n%s", diff)
	}
	closeDB(t, conn)

	python := filepath.Join(t.TempDir(), "python.db")
	loadFixture(t, python)
	conn = open(t, python)
	defer closeDB(t, conn)

	if diff := cmp.Diff(freshSchema, query(t, conn, schemaQuery)); diff != "" {
		t.Errorf("schema of the migrated Python data (-fresh +python):\n%s", diff)
	}

	s := readSecrets(t)
	want := map[string][][]any{
		"SELECT name FROM schema_migrations ORDER BY name": rowsOf(
			"0000_initial", "0001_tournaments_finished_at", "0002_played_game_players", "0003_player_stats",
			"0004_played_game_players_delete", "0005_ronin_settings", "0006_players_flattened",
		),
		"SELECT id, username, password_hash IS NULL, account_type, api_key_hash, is_admin, character FROM players ORDER BY username": {
			{s.OtherBots[0].UserID, s.OtherBots[0].Username, int64(1), "bot", sha(s.OtherBots[0].APIKey), int64(0), nil},
			{s.OtherBots[1].UserID, s.OtherBots[1].Username, int64(1), "bot", sha(s.OtherBots[1].APIKey), int64(0), nil},
			{s.Bot.UserID, "ai-fixture-bot", int64(1), "bot", sha(s.Bot.APIKey), int64(0), nil},
			{s.Human.UserID, "fixture_human", int64(0), "human", sha(s.Human.APIToken), int64(1), int64(1)},
		},
		"SELECT token_hash, user_id, is_guest FROM sessions ORDER BY is_guest": {
			{sha(s.Human.SessionToken), s.Human.UserID, int64(0)},
			{sha(s.Guest.SessionToken), s.Guest.UserID, int64(1)},
		},
		"SELECT id, owner_user_id FROM tournaments": {{s.TournamentID, s.Human.UserID}},
		"SELECT game_id, tournament_id, end_reason FROM tournament_games": {
			{s.GameID, s.TournamentID, "completed"},
		},
		"SELECT id, end_reason FROM played_games":                            {{s.GameID, "completed"}},
		"SELECT game_id, count(*) FROM played_game_players GROUP BY game_id": {{s.GameID, int64(4)}},
		"SELECT maintenance_mode FROM ronin_settings":                        {{int64(1)}},
		"SELECT count(*) FROM player_stats":                                  {{int64(0)}},
	}
	for q, rows := range want {
		if diff := cmp.Diff(rows, query(t, conn, q)); diff != "" {
			t.Errorf("%s (-want +got):\n%s", q, diff)
		}
	}
}

func open(t *testing.T, path string) *sql.DB {
	t.Helper()
	conn, err := db.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Open(%s) error = %v", path, err)
	}

	return conn
}

func closeDB(t *testing.T, conn *sql.DB) {
	t.Helper()
	err := conn.Close()
	if err != nil {
		t.Errorf("close: %v", err)
	}
}

func loadFixture(t *testing.T, path string) {
	t.Helper()
	dump, err := os.ReadFile(filepath.Join("testdata", "python_lobby.sql"))
	if err != nil {
		t.Fatal(err)
	}

	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer closeDB(t, conn)

	_, err = conn.ExecContext(t.Context(), string(dump))
	if err != nil {
		t.Fatalf("load the Python dump: %v", err)
	}
}

func readSecrets(t *testing.T) pythonSecrets {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", "python_lobby_secrets.json"))
	if err != nil {
		t.Fatal(err)
	}

	var s pythonSecrets
	err = json.Unmarshal(data, &s)
	if err != nil {
		t.Fatal(err)
	}

	return s
}

func query(t *testing.T, conn *sql.DB, q string) [][]any {
	t.Helper()
	rows, err := conn.QueryContext(t.Context(), q)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	defer func() {
		closeErr := rows.Close()
		if closeErr != nil {
			t.Errorf("close rows: %v", closeErr)
		}
	}()

	columns, err := rows.Columns()
	if err != nil {
		t.Fatal(err)
	}

	var got [][]any
	for rows.Next() {
		row := make([]any, len(columns))
		pointers := make([]any, len(columns))
		for i := range row {
			pointers[i] = &row[i]
		}
		err = rows.Scan(pointers...)
		if err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		got = append(got, row)
	}
	if err = rows.Err(); err != nil {
		t.Fatalf("%s: %v", q, err)
	}

	return got
}

func rowsOf(values ...any) [][]any {
	rows := make([][]any, 0, len(values))
	for _, v := range values {
		rows = append(rows, []any{v})
	}

	return rows
}

func sha(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
