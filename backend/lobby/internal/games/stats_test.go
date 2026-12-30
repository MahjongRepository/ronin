package games_test

import (
	"net/http"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func TestStats_WhenBotsHaveALevel_ShouldServeTheLevelInPlaceOfItsAccounts(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	_, err := lobby.DB.ExecContext(t.Context(), `
		INSERT INTO players (id, username, account_type, bot_level) VALUES
			('zeus-id', 'ai-zeus', 'bot', 'hard'), ('author-id', 'ai-author', 'bot', NULL);
		INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES
			('yakuman-game', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'completed', '{"game_id": "yakuman-game", "standings": []}');
		INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES
			('ai-hard', 'hanchan', 'mixed', '[[4,3,2,1,100],{"39":1},[{"game_id":"yakuman-game","seat":2,"round":5,"yaku":[39]}]]'),
			('ai-hard', 'hanchan', 'people', '[[1,0,0,0,10],{}]'),
			('author-id', 'hanchan', 'mixed', '[[0,1,0,0,9],{}]');`)
	if err != nil {
		t.Fatalf("insert the bots' stats: %v", err)
	}

	viewer := lobby.NewClient(t)
	viewer.Register("viewer", "viewer-password")

	for _, name := range []string{"ai-hard", "ai-zeus"} {
		card := viewer.Get("/api/lobby/stats/players/"+name, nil).JSON(t)
		categories := card["categories"].([]any)
		if len(categories) != 1 {
			t.Fatalf("categories of %s = %v, want the level's hanchan alone", name, categories)
		}

		got := map[string]any{
			"username": card["username"], "is_bot": card["is_bot"], "medals": card["medals"],
			"rounds": categories[0].(map[string]any)["rounds"],
		}
		want := map[string]any{
			"username": "ai-hard", "is_bot": true, "medals": map[string]any{"gold": 0.0, "silver": 0.0, "bronze": 0.0}, "rounds": 110.0,
		}
		if diff := cmp.Diff(want, got); diff != "" {
			t.Errorf("card of %s (-want +got):\n%s", name, diff)
		}
	}

	type botRow struct {
		Name   any
		IsBot  any
		Rounds any
	}
	var table []botRow
	for _, player := range viewer.Get("/api/lobby/stats/players", nil).JSON(t)["players"].([]any) {
		row := player.(map[string]any)
		table = append(table, botRow{row["username"], row["is_bot"], row["rounds"]})
	}
	if diff := cmp.Diff([]botRow{{"ai-author", true, 9.0}, {"ai-hard", true, 110.0}}, table); diff != "" {
		t.Errorf("players table (-want +got):\n%s", diff)
	}

	wantWins := []any{map[string]any{
		"username": "ai-hard", "is_bot": true, "game_type": "hanchan", "started_at": "2026-12-01T10:00:00Z",
		"yaku": []any{39.0}, "replay_url": "/play/history/yakuman-game?seat=2&round=5",
	}}
	if diff := cmp.Diff(wantWins, viewer.Get("/api/lobby/stats/yakuman", nil).JSON(t)["wins"]); diff != "" {
		t.Errorf("yakuman wins (-want +got):\n%s", diff)
	}

	refused := viewer.Get("/api/lobby/stats/players/ai-author/achievements", nil)
	if refused.Status != http.StatusNotFound || refused.JSON(t)["error"] != "player_not_found" {
		t.Errorf("a bot's achievements = %d %s, want 404 player_not_found", refused.Status, refused.Body)
	}
}
