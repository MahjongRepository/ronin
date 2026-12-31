package games

import (
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
)

const gameServerRowsPath = "../../../internal/testdata/game_server_rows.sql"

func TestGameServerRows_WhenTheLobbyMigratedOverThem_ShouldReadTheGamesAndStatsAsWritten(t *testing.T) {
	path := filepath.Join(t.TempDir(), "game-first.db")
	loadGameServerRows(t, path)
	conn, err := db.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Open(%s): %v", path, err)
	}
	t.Cleanup(func() { closeChecked(t, conn) })

	restoreStatsRows(t, conn)

	aliceID := "5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f"
	exec(t, conn, "INSERT INTO players (id, username, account_type) VALUES (?, 'alice', 'human')", aliceID)

	game, err := playedGameByID(t.Context(), conn, "game-completed")
	if err != nil {
		t.Fatalf("playedGameByID: %v", err)
	}

	endedAt := "2026-11-19T10:42:07.000005Z"
	wantGame := &playedGame{
		GameID: "game-completed", StartedAt: "2026-11-19T10:00:00.123456Z", EndedAt: &endedAt, EndReason: "completed", GameType: "hanchan",
		RoundsPlayed: new(9),
		Standings: []standing{
			{Name: "Алиса <&>", Seat: 2, UserID: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", Score: new(42300), FinalScore: new(523), Place: new(1)},
			{Name: "alice", Seat: 0, UserID: aliceID, Score: new(28100), FinalScore: new(81), Place: new(2)},
			{Name: "Tsumogiri 2", Seat: 3, Score: new(18600), FinalScore: new(-214), Place: new(3)},
			{Name: "Tsumogiri 1", Seat: 1, Score: new(11000), FinalScore: new(-390), Place: new(4)},
		},
	}
	if diff := cmp.Diff(wantGame, game); diff != "" {
		t.Errorf("completed game (-want +got):\n%s", diff)
	}

	sanmaPage, err := listHistoryGames(t.Context(), conn, historyFilterOf(url.Values{"type": {"sanma_hanchan"}}, aliceID), "")
	if err != nil || len(sanmaPage.games) != 1 {
		t.Fatalf("sanma history = %+v, %v; want the one sanma game", sanmaPage, err)
	}

	if sanmaPage.total != 1 || sanmaPage.scopeTotal != 3 {
		t.Errorf("alice's sanma games = %d of %d, want 1 of 3", sanmaPage.total, sanmaPage.scopeTotal)
	}

	exec(t, conn, "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) "+
		"SELECT 'game-sanma-tonpusen', started_at, ended_at, end_reason, replace(replace(data, 'sanma_hanchan', 'sanma_tonpusen'), 'game-sanma', 'game-sanma-tonpusen') "+
		"FROM played_games WHERE id = 'game-sanma'")

	for gameType, want := range map[string]int{"hanchan": 2, "sanma_hanchan": 2} {
		filtered, filterErr := listHistoryGames(t.Context(), conn, historyFilterOf(url.Values{"type": {gameType}, "scope": {"all"}}, aliceID), "")
		if filterErr != nil || filtered.total != want {
			t.Errorf("history of %s's player count = %d games, %v; want %d, both lengths", gameType, filtered.total, filterErr, want)
		}
	}

	for query, want := range map[string]int{"length=tonpusen": 1, "length=hanchan": 3, "type=sanma_hanchan&length=hanchan": 1, "type=hanchan&length=tonpusen": 0} {
		asked, parseErr := url.ParseQuery(query + "&scope=all")
		if parseErr != nil {
			t.Fatal(parseErr)
		}

		filtered, filterErr := listHistoryGames(t.Context(), conn, historyFilterOf(asked, aliceID), "")
		if filterErr != nil || filtered.total != want {
			t.Errorf("history of %s = %d games, %v; want %d", query, filtered.total, filterErr, want)
		}
	}

	exec(t, conn, "DELETE FROM played_games WHERE id = 'game-sanma-tonpusen'")

	strangerPage, err := listHistoryGames(t.Context(), conn, historyFilterOf(url.Values{"type": {"sanma_hanchan"}}, "stranger"), "")
	if err != nil || strangerPage.total != 0 || strangerPage.scopeTotal != 0 {
		t.Errorf("a stranger's sanma games = %d of %d, %v; want 0 of 0", strangerPage.total, strangerPage.scopeTotal, err)
	}

	exec(t, conn, "INSERT INTO tournament_games (game_id, tournament_id, players, created_at, ended_at) VALUES "+
		"('game-completed', 'cup', '[]', 1, 2), ('game-abandoned', 'cup', '[]', 1, 2), ('game-failed', 'cup', '[]', 1, NULL)")

	cupPage, err := listHistoryGames(t.Context(), conn, historyFilterOf(url.Values{"scope": {"all"}, "tournament_id": {"cup"}}, aliceID), "")
	if err != nil {
		t.Fatalf("tournament history: %v", err)
	}

	cupEnds := map[string]string{}
	for _, entry := range cupPage.games {
		cupEnds[entry.game.GameID] = entry.game.EndReason
	}

	wantEnds := map[string]string{"game-completed": "completed", "game-abandoned": "abandoned"}
	if diff := cmp.Diff(wantEnds, cupEnds); diff != "" || cupPage.total != len(wantEnds) {
		t.Errorf("cup history counts %d, want its ended games however they ended (-want +got):\n%s", cupPage.total, diff)
	}

	sanmaEntry, err := historyEntryOf(sanmaPage.games[0], aliceID)
	if err != nil {
		t.Fatalf("historyEntryOf: %v", err)
	}

	wantEntry := historyEntry{
		GameID: "game-sanma", StartedAt: "2026-11-19T10:00:00.123456Z", EndReason: "completed", RoundsPlayed: new(7), DurationSeconds: new(2526.876549),
		GameType: "sanma_hanchan", Turbo: true, Wind: new("南"),
		Players: []historyPlayer{
			{Name: "alice", Place: 1, Score: new(52300), FinalScore: new(473), IsWinner: true, IsViewer: true},
			{Name: "Алиса <&>", Place: 2, Score: new(34700), FinalScore: new(-53)},
			{Name: "Tsumogiri 1", Place: 3, Score: new(18000), FinalScore: new(-420)},
		},
		ReplayURL: "/play/history/game-sanma", ViewerReplayURL: "/play/history/game-sanma?seat=0",
		AIReviewURL: "/api/replays/game-sanma/tenhou.json",
	}
	if diff := cmp.Diff(wantEntry, sanmaEntry); diff != "" {
		t.Errorf("sanma history entry (-want +got):\n%s", diff)
	}

	card, err := statsCardWhere(t.Context(), conn, "id = ?", aliceID)
	if err != nil {
		t.Fatalf("statsCardWhere: %v", err)
	}

	stats := playerstats.Stats{
		Places: [4]int{0, 1, 0, 0}, Rounds: 9, Riichi: 2, WinsRiichi: 1, Yaku: map[int]int{1: 1},
	}
	sanmaStats := playerstats.Stats{
		Places: [4]int{1, 0, 0, 0}, Rounds: 7, WinsDama: 1, Yaku: map[int]int{100: 1, 123: 2},
		WinsYakuman: 2,
		Yakuman:     []playerstats.YakumanWin{{GameID: "game-sanma", Seat: 0, Round: 5, Yaku: []int{100}}, {GameID: "game-sanma", Seat: 0, Round: 6}},
	}
	onlyMixed := func(gameType string, slice statsSlice) statsCategory {
		return statsCategory{
			GameType: gameType, statsSlice: slice, ByOpponents: map[playerstats.Opponents]*statsSlice{playerstats.MixedOpponents: &slice},
		}
	}
	wantCard := &statsCard{userID: aliceID, Username: "alice", Categories: []statsCategory{
		onlyMixed("hanchan", statsSlice{Stats: stats, Recent: []int{2}}),
		onlyMixed("sanma_hanchan", statsSlice{Stats: sanmaStats, Recent: []int{1}}),
	}, Ranks: []rankedRecord{{Seats: 4, Rank: "1k", Points: 0, Needed: new(300), PeopleGames: 1, PeoplePlaceSum: 2}}}
	if diff := cmp.Diff(wantCard, card, cmp.AllowUnexported(statsCard{}, statsCategory{})); diff != "" {
		t.Errorf("alice's stats card (-want +got):\n%s", diff)
	}

	yakuman, err := yakumanEntries(t.Context(), conn)
	if err != nil {
		t.Fatalf("yakumanEntries: %v", err)
	}

	wantYakuman := []yakumanEntry{
		{
			Username: "alice", GameType: "sanma_hanchan", StartedAt: "2026-11-19T10:00:00.123456Z", Yaku: []int{},
			ReplayURL: "/play/history/game-sanma?seat=0&round=6",
		},
		{
			Username: "alice", GameType: "sanma_hanchan", StartedAt: "2026-11-19T10:00:00.123456Z", Yaku: []int{100},
			ReplayURL: "/play/history/game-sanma?seat=0&round=5",
		},
	}
	if diff := cmp.Diff(wantYakuman, yakuman); diff != "" {
		t.Errorf("yakuman wins (-want +got):\n%s", diff)
	}

	counters := playersTableCounters{
		Places: [4]int{2, 4, 6, 8}, Rounds: 10, WinsRiichi: 12, WinsOpen: 14, WinsDama: 16, DealIns: 18, Riichi: 20, Called: 22, ScoreDelta: 24,
	}
	written, err := json.Marshal(playerstats.Stored{
		Places: [4]int{1, 2, 3, 4}, Rounds: 5, WinsRiichi: 6, WinsOpen: 7, WinsDama: 8, DealIns: 9, Riichi: 10, Called: 11, ScoreDelta: 12,
	})
	if err != nil {
		t.Fatal(err)
	}

	exec(t, conn, "UPDATE player_stats SET data = ? WHERE user_id = ? AND game_type = 'hanchan'", string(written), aliceID)

	exec(t, conn, "INSERT INTO player_stats (user_id, game_type, opponents, data) "+
		"SELECT user_id, game_type, 'people', data FROM player_stats WHERE game_type = 'hanchan'")

	exec(t, conn, "UPDATE player_recent_places SET places = ? WHERE game_type = 'hanchan'",
		"r"+strings.Repeat("d", playerstats.RecentGamesPerKind-1)+"t")

	card, err = statsCardWhere(t.Context(), conn, "id = ?", aliceID)
	if err != nil {
		t.Fatalf("statsCardWhere of two slices: %v", err)
	}
	if len(card.Categories) != 2 || card.Categories[0].Places != counters.Places || card.Categories[0].Rounds != counters.Rounds {
		t.Errorf("alice's categories = %+v, want one hanchan total of both slices and the sanma one", card.Categories)
	}

	hanchan := card.Categories[0]
	if got := hanchan.ByOpponents[playerstats.MixedOpponents].Recent; !slices.Equal(got, []int{2, 4}) {
		t.Errorf("alice's latest places against mixed opponents = %v, want 2 and 4", got)
	}
	if got := hanchan.Recent; len(got) != playerstats.RecentGamesPerKind || got[0] != 4 {
		t.Errorf("alice's latest places = %v, want %d with the oldest, a 2nd, gone", got, playerstats.RecentGamesPerKind)
	}

	table, err := playersTableRows(t.Context(), conn)
	if err != nil {
		t.Fatalf("playersTableRows: %v", err)
	}

	sanmaCounters := playersTableCounters{Places: [4]int{1, 0, 0, 0}, Rounds: 7, WinsDama: 1}
	wantTable := []playersTableRow{
		{Username: "alice", GameType: "hanchan", Rank: "1k", Points: new(0), playersTableCounters: counters},
		{Username: "alice", GameType: "sanma_hanchan", playersTableCounters: sanmaCounters},
	}
	if diff := cmp.Diff(wantTable, table, cmp.AllowUnexported(playersTableRow{})); diff != "" {
		t.Errorf("players table (-want +got):\n%s", diff)
	}
}

func loadGameServerRows(t *testing.T, path string) {
	t.Helper()
	dump, err := os.ReadFile(gameServerRowsPath)
	if err != nil {
		t.Fatalf("read %s: %v", gameServerRowsPath, err)
	}

	conn, err := database.Open(t.Context(), path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	exec(t, conn, string(dump))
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

func closeChecked(t *testing.T, conn *database.DB) {
	t.Helper()
	err := conn.Close()
	if err != nil {
		t.Errorf("close: %v", err)
	}
}

func restoreStatsRows(t *testing.T, conn *database.DB) {
	t.Helper()
	rows, err := os.ReadFile(gameServerRowsPath)
	if err != nil {
		t.Fatal(err)
	}

	for line := range strings.Lines(string(rows)) {
		if !strings.HasPrefix(line, "INSERT INTO player_stats ") {
			continue
		}

		exec(t, conn, line)
	}
}
