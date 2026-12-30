package games

import (
	"log/slog"
	"net/url"
	"path/filepath"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
)

func TestHistory_WhenABotPlaysUnderItsLevel_ShouldFindTheGamesOfTheExactAccountOrLevel(t *testing.T) {
	conn, err := db.Open(t.Context(), filepath.Join(t.TempDir(), "lobby.db"), slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { closeChecked(t, conn) })

	_, err = conn.ExecContext(t.Context(), `
		INSERT INTO players (id, username, account_type, bot_level) VALUES ('bot-1', 'ai-chekhov', 'bot', 'hard');
		INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES
			('own-name', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'completed',
			 '{"game_id": "own-name", "standings": [{"name": "ai-chekhov", "seat": 0, "user_id": "bot-1"}]}'),
			('level-name', '2026-12-02T10:00:00Z', '2026-12-02T11:00:00Z', 'completed',
			 '{"game_id": "level-name", "standings": [{"name": "ai-hard-1", "seat": 0, "user_id": "bot-1"}]}'),
			('guest', '2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z', 'completed',
			 '{"game_id": "guest", "standings": [{"name": "Nanashi-1234", "seat": 0, "user_id": "guest-1"}]}'),
			('server-run', '2026-12-04T10:00:00Z', '2026-12-04T11:00:00Z', 'completed',
			 '{"game_id": "server-run", "standings": [{"name": "ai-easy-1", "seat": 0, "user_id": ""}]}'),
			('earlier-level', '2026-12-05T10:00:00Z', '2026-12-05T11:00:00Z', 'completed',
			 '{"game_id": "earlier-level", "standings": [{"name": "ai-medium-1", "seat": 0, "user_id": "bot-1"}]}');`)
	if err != nil {
		t.Fatalf("insert the games: %v", err)
	}

	for player, want := range map[string][]string{
		"AI-Chekhov":   {"earlier-level", "level-name", "own-name"},
		"ai-hard":      {"level-name", "own-name"},
		"ai-medium":    {"earlier-level"},
		"ai-easy":      {"server-run"},
		"Nanashi-1234": {"guest"},
	} {
		query := url.Values{"player": {player}, "exact": {"1"}, "scope": {"all"}}
		page, listErr := listHistoryGames(t.Context(), conn, historyFilterOf(query, ""), "")
		if listErr != nil {
			t.Fatalf("listHistoryGames(%s): %v", player, listErr)
		}

		var found []string
		for _, entry := range page.games {
			found = append(found, entry.game.GameID)
		}
		if diff := cmp.Diff(want, found); diff != "" {
			t.Errorf("games of %s (-want +got):\n%s", player, diff)
		}
	}
}
