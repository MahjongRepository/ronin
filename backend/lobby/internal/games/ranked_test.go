package games_test

import (
	"encoding/json"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func TestRanked_WhenAsked_ShouldTellAnAccountItsProgressAndStakesAndAGuestOnlyThePoints(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	account, guest := lobby.NewClient(t), lobby.NewClient(t)
	account.Register("alice", "alice-password")
	guest.LoginAsGuest()
	_, err := lobby.DB.ExecContext(t.Context(), "INSERT INTO player_ranks (user_id, seats, rank, total, lasts_in_a_row, "+
		"solo_games, solo_places, people_games, people_places) VALUES (?, 4, '1d', 620, 0, 0, 0, 0, 0)", lobby.UserID(t, "alice"))
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		who    string
		client *lobbytest.Client
		want   string
	}{
		{"an account at 1 dan in 4p", account, `{"is_guest": false, "modes": [
			{"seats": 4, "progress": {"rank": "1d", "total": 620, "bar": {"start": 100, "end": 700}}, "games": [
				{"game_type": "hanchan", "schedule": [200, 100, 0, -100],
					"outcomes": [
						{"rank": "2d", "total": 820, "change": "up"}, {"rank": "2d", "total": 720, "change": "up"},
						{"rank": "1d", "total": 620}, {"rank": "1d", "total": 520}],
					"next_step": {"rank": "2d", "points_missing": 80, "first_pays": 200, "worst_place": 2}},
				{"game_type": "tonpusen", "schedule": [100, 50, 0, -50],
					"outcomes": [
						{"rank": "2d", "total": 720, "change": "up"}, {"rank": "1d", "total": 670},
						{"rank": "1d", "total": 620}, {"rank": "1d", "total": 570}],
					"next_step": {"rank": "2d", "points_missing": 80, "first_pays": 100, "worst_place": 1}}]},
			{"seats": 3, "progress": {"rank": "2k", "total": 0, "bar": {"start": 0, "end": 100}}, "games": [
				{"game_type": "sanma_hanchan", "schedule": [200, 100, 0],
					"outcomes": [
						{"rank": "1k", "total": 200, "change": "up"}, {"rank": "1k", "total": 100, "change": "up"},
						{"rank": "2k", "total": 0}],
					"next_step": {"rank": "1k", "points_missing": 100, "first_pays": 200, "worst_place": 2}},
				{"game_type": "sanma_tonpusen", "schedule": [100, 50, 0],
					"outcomes": [
						{"rank": "1k", "total": 100, "change": "up"}, {"rank": "2k", "total": 50}, {"rank": "2k", "total": 0}],
					"next_step": {"rank": "1k", "points_missing": 100, "first_pays": 100, "worst_place": 1}}]}]}`},
		{"a guest", guest, `{"is_guest": true, "modes": [
			{"seats": 4, "games": [
				{"game_type": "hanchan", "schedule": [200, 100, 50, 0]},
				{"game_type": "tonpusen", "schedule": [100, 50, 25, 0]}]},
			{"seats": 3, "games": [
				{"game_type": "sanma_hanchan", "schedule": [200, 100, 0]},
				{"game_type": "sanma_tonpusen", "schedule": [100, 50, 0]}]}]}`},
	} {
		var want map[string]any
		if err = json.Unmarshal([]byte(tc.want), &want); err != nil {
			t.Fatal(err)
		}

		if diff := cmp.Diff(want, tc.client.Get("/api/lobby/ranked", nil).JSON(t)); diff != "" {
			t.Errorf("ranked answer to %s (-want +got):\n%s", tc.who, diff)
		}
	}
}
