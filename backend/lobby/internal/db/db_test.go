package db_test

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
)

const (
	schemaQuery        = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
	accountsSchemaPath = "../../../internal/testdata/lobby_accounts.sql"
	gameRowsPath       = "../../../internal/testdata/game_server_rows.sql"
)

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
	checkAccountsSchema(t, freshSchema)

	conn = open(t, fresh)
	if diff := cmp.Diff(ledger, query(t, conn, "SELECT name, applied_at FROM schema_migrations ORDER BY name")); diff != "" {
		t.Errorf("ledger after a reopen (-first +reopened):\n%s", diff)
	}
	closeDB(t, conn)

	gameFirst := filepath.Join(t.TempDir(), "game-first.db")
	loadSQL(t, gameFirst, gameRowsPath)
	conn = open(t, gameFirst)
	if diff := cmp.Diff(freshSchema, query(t, conn, schemaQuery)); diff != "" {
		t.Errorf("schema of the migrated game server's data (-fresh +game-first):\n%s", diff)
	}
	standings := query(t, conn, "SELECT sum(json_array_length(data, '$.standings')) FROM played_games")
	if diff := cmp.Diff(standings, query(t, conn, "SELECT count(*) FROM played_game_players")); diff != "" {
		t.Errorf("played_game_players of the game server's standings (-standings +indexed):\n%s", diff)
	}
	closeDB(t, conn)

	python := filepath.Join(t.TempDir(), "python.db")
	loadSQL(t, python, filepath.Join("testdata", "python_lobby.sql"))
	conn = open(t, python)
	defer closeDB(t, conn)

	if diff := cmp.Diff(freshSchema, query(t, conn, schemaQuery)); diff != "" {
		t.Errorf("schema of the migrated Python data (-fresh +python):\n%s", diff)
	}

	s := readSecrets(t)
	accountIDs := []any{s.Human.UserID, s.Bot.UserID, s.OtherBots[0].UserID, s.OtherBots[1].UserID}
	slices.SortFunc(accountIDs, func(a, b any) int { return strings.Compare(a.(string), b.(string)) })
	want := map[string][][]any{
		"SELECT name FROM schema_migrations ORDER BY name": rowsOf(
			"0000_initial", "0001_tournaments_finished_at", "0002_played_game_players", "0003_player_stats",
			"0004_played_game_players_delete", "0005_ronin_settings", "0006_players_flattened",
			"0007_registered_accounts", "0008_count_indexes", "0009_tournaments_table_settings",
			"0010_player_achievements", "0011_achievement_marks", "0012_player_emails", "0013_learn_progress",
			"0014_player_stats_slices", "0015_timer_5_20", "0016_player_stats_by_opponents",
			"0017_achievement_days", "0018_tournaments_start", "0019_player_ranks",
		),
		"SELECT id FROM registered_accounts ORDER BY id":        rowsOf(accountIDs...),
		"SELECT id FROM registered_accounts WHERE NOT is_bot":   {{s.Human.UserID}},
		"SELECT game_id, tournament_id FROM tournament_of_game": {{s.GameID, s.TournamentID}},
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

func TestMigrate_WhenPlayersHaveCompletedGames_ShouldSeedTheirVisitDaysFromThem(t *testing.T) {
	path := filepath.Join(t.TempDir(), "python.db")
	loadSQL(t, path, filepath.Join("testdata", "python_lobby.sql"))
	conn := openUnmigrated(t, path)
	games := [][]any{
		{"day-14", "2026-12-14T23:59:59.5+00:00", "completed"},
		{"day-15", "2026-12-15T00:10:00+00:00", "completed"},
		{"day-15-again", "2026-12-15T20:00:00+00:00", "completed"},
		{"day-16", "2026-12-16T20:00:00+00:00", "completed"},
		{"day-19", "2026-12-19T20:00:00+00:00", "completed"},
		{"day-20-abandoned", "2026-12-20T20:00:00+00:00", "abandoned"},
	}
	for _, game := range games {
		exec(t, conn, "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) "+
			"SELECT ?1, ?2, ?2, ?3, data FROM played_games WHERE id = 'e16642c3-cfb6-42dd-9986-89800375aa30'", game...)
	}
	closeDB(t, conn)

	conn = open(t, path)
	defer closeDB(t, conn)

	dec19 := time.Date(2026, 12, 19, 0, 0, 0, 0, time.UTC).Unix() / 86400
	want := [][]any{{readSecrets(t).Human.UserID, dec19, int64(5), int64(2), int64(3), int64(0)}}
	got := query(t, conn, "SELECT user_id, last_visit_day, visit_days, visit_streak, best_visit_streak, length(seen) FROM achievement_marks")
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("seeded visits (-want +got):\n%s", diff)
	}
}

func TestMigrate_WhenATournamentStoresTheRemovedTimer_ShouldMoveItAndItsGamesToTheStandardOne(t *testing.T) {
	path := filepath.Join(t.TempDir(), "python.db")
	loadSQL(t, path, filepath.Join("testdata", "python_lobby.sql"))
	conn := open(t, path)
	for _, statement := range []string{
		`UPDATE tournaments SET table_settings = '{"timer":"10+20","hints":false}'`,
		`UPDATE tournament_games SET table_settings = '{"timer":"10+20","hints":false}'`,
		"INSERT INTO tournaments (id, name, owner_user_id, created_at, table_settings) " +
			`SELECT 'quick', 'Quick', owner_user_id, created_at, '{"timer":"3+5"}' FROM tournaments`,
		"INSERT INTO tournaments (id, name, owner_user_id, created_at) SELECT 'unset', 'Unset', owner_user_id, created_at FROM tournaments WHERE id != 'quick'",
		"DELETE FROM schema_migrations WHERE name = '0015_timer_5_20'",
	} {
		exec(t, conn, statement)
	}
	closeDB(t, conn)

	conn = open(t, path)
	defer closeDB(t, conn)

	for q, want := range map[string][][]any{
		"SELECT table_settings FROM tournaments ORDER BY table_settings": {{nil}, {`{"timer":"3+5"}`}, {`{"timer":"5+20","hints":false}`}},
		"SELECT table_settings FROM tournament_games":                    {{`{"timer":"5+20","hints":false}`}},
	} {
		if diff := cmp.Diff(want, query(t, conn, q)); diff != "" {
			t.Errorf("%s (-want +got):\n%s", q, diff)
		}
	}
}

func TestMigrate_WhenStatsAreKeptByBotsAtTheTable_ShouldKeepEveryRowUnderItsOpponentsAndLevelTheBotsThatPlayed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "stats.db")
	conn := open(t, path)
	for _, statement := range []string{
		"DELETE FROM schema_migrations WHERE name = '0016_player_stats_by_opponents'",
		"DROP VIEW registered_accounts",
		"ALTER TABLE players DROP COLUMN bot_level",
		"CREATE VIEW registered_accounts (id, is_bot) AS SELECT id, account_type = 'bot' FROM players",
		"DROP TABLE player_stats",
		"CREATE TABLE player_stats (user_id TEXT NOT NULL, game_type TEXT NOT NULL, with_bots INTEGER NOT NULL, " +
			"data TEXT NOT NULL, PRIMARY KEY (user_id, game_type, with_bots)) WITHOUT ROWID",
		"INSERT INTO players (id, username, account_type) VALUES ('1', 'ai-vega', 'bot'), ('2', 'ai-teffi', 'bot'), " +
			"('3', 'ai-other', 'bot'), ('4', 'ai-zeus', 'human')",
		"INSERT INTO player_stats VALUES ('alice', 'hanchan', 0, '[[1]]'), ('alice', 'hanchan', 1, '[[2]]')",
	} {
		exec(t, conn, statement)
	}
	closeDB(t, conn)

	conn = open(t, path)
	defer closeDB(t, conn)

	want := [][]any{{"alice", "hanchan", "mixed", "[[2]]"}, {"alice", "hanchan", "people", "[[1]]"}}
	if diff := cmp.Diff(want, query(t, conn, "SELECT user_id, game_type, opponents, data FROM player_stats")); diff != "" {
		t.Errorf("player_stats (-want +got):\n%s", diff)
	}

	wantLevels := [][]any{{"1", "hard"}, {"2", "medium"}, {"3", nil}, {"4", nil}}
	if diff := cmp.Diff(wantLevels, query(t, conn, "SELECT id, bot_level FROM registered_accounts ORDER BY id")); diff != "" {
		t.Errorf("bot levels (-want +got):\n%s", diff)
	}
}

func open(t *testing.T, path string) *database.DB {
	t.Helper()
	conn, err := db.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Open(%s) error = %v", path, err)
	}

	return conn
}

func closeDB(t *testing.T, conn io.Closer) {
	t.Helper()
	err := conn.Close()
	if err != nil {
		t.Errorf("close: %v", err)
	}
}

func checkAccountsSchema(t *testing.T, schema [][]any) {
	t.Helper()
	var statements []string
	for _, row := range schema {
		switch row[1] {
		case "players", "tournament_games", "tournament_player_stats", "registered_accounts", "tournament_of_game":
			statements = append(statements, row[2].(string)+";\n")
		}
	}

	committed, err := os.ReadFile(accountsSchemaPath)
	if err != nil {
		t.Fatal(err)
	}

	if diff := cmp.Diff(string(committed), strings.Join(statements, "\n")); diff != "" {
		t.Errorf("%s differs from the migrated accounts schema the game server's tests load (-committed +migrated):\n%s",
			accountsSchemaPath, diff)
	}
}

func loadSQL(t *testing.T, path, dumpPath string) {
	t.Helper()
	dump, err := os.ReadFile(dumpPath)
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
		t.Fatalf("load %s: %v", dumpPath, err)
	}
}

func openUnmigrated(t *testing.T, path string) *database.DB {
	t.Helper()
	conn, err := database.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}

	return conn
}

func exec(t *testing.T, conn *database.DB, query string, args ...any) {
	t.Helper()
	err := conn.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), query, args...)
		return err
	})
	if err != nil {
		t.Fatalf("%s: %v", query, err)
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

func query(t *testing.T, conn *database.DB, q string) [][]any {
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
