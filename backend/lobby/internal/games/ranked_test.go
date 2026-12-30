package games_test

import (
	"encoding/json"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func TestRanked_WhenAsked_ShouldTellAnAccountItsProgressAndAGuestOnlyTheSchedule(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	account, guest := lobby.NewClient(t), lobby.NewClient(t)
	account.Register("alice", "alice-password")
	guest.LoginAsGuest()
	lobby.Exec(t, "INSERT INTO player_ranks (user_id, seats, rank, points, lasts_in_a_row, "+
		"solo_games, solo_places, people_games, people_places) VALUES (?, 4, '1d', 320, 0, 0, 0, 0, 0), (?, 3, '7d', 1350, 0, 0, 0, 0, 0)",
		lobby.UserID(t, "alice"), lobby.UserID(t, "alice"))

	for _, tc := range []struct {
		who    string
		client *lobbytest.Client
		want   string
	}{
		{"an account at 1 dan in 4p and 7 dan in 3p", account, `{"is_guest": false, "modes": [
			{"seats": 4, "progress": {"rank": "1d", "points": 320, "needed": 400}, "games": [
				{"game_type": "hanchan", "schedule": [200, 100, 0, -100]},
				{"game_type": "tonpusen", "schedule": [100, 50, 0, -50]}]},
			{"seats": 3, "progress": {"rank": "7d", "points": 1350, "needed": null}, "games": [
				{"game_type": "sanma_hanchan", "schedule": [200, 100, -200]},
				{"game_type": "sanma_tonpusen", "schedule": [100, 50, -100]}]}]}`},
		{"a guest", guest, `{"is_guest": true, "modes": [
			{"seats": 4, "games": [
				{"game_type": "hanchan", "schedule": [200, 100, 50, 0]},
				{"game_type": "tonpusen", "schedule": [100, 50, 25, 0]}]},
			{"seats": 3, "games": [
				{"game_type": "sanma_hanchan", "schedule": [200, 100, 0]},
				{"game_type": "sanma_tonpusen", "schedule": [100, 50, 0]}]}]}`},
	} {
		var want map[string]any
		if err := json.Unmarshal([]byte(tc.want), &want); err != nil {
			t.Fatal(err)
		}

		if diff := cmp.Diff(want, tc.client.Get("/api/lobby/ranked", nil).JSON(t)); diff != "" {
			t.Errorf("ranked answer to %s (-want +got):\n%s", tc.who, diff)
		}
	}
}
