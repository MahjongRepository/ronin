package account_test

import (
	"fmt"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func TestVisits_WhenTheSessionIsReadOnSeveralDays_ShouldCountEachCookieDayOnce(t *testing.T) {
	start := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	l := lobbytest.New(t, lobbytest.Options{Start: start})
	c := l.NewClient(t)
	c.Register("visitor", "visitor-password")
	token, _ := c.PostJSON("/api/lobby/api-token", map[string]any{}).JSON(t)["token"].(string)

	for _, at := range []time.Duration{0, 14 * time.Hour, day, 3 * day} {
		l.Clock.Set(start.Add(at))
		c.Get("/api/lobby/session", nil)
	}

	l.Clock.Set(start.Add(4 * day))
	byToken := l.NewClient(t).Get("/api/lobby/session", http.Header{"X-Api-Key": {token}})
	if byToken.JSON(t)["user"] == nil {
		t.Fatalf("session by the API token = %d %s, want the user", byToken.Status, byToken.Body)
	}

	var got [4]int64
	err := l.DB.QueryRowContext(t.Context(),
		"SELECT last_visit_day, visit_days, best_visit_streak, visit_streak FROM achievement_marks").
		Scan(&got[0], &got[1], &got[2], &got[3])
	if err != nil {
		t.Fatal(err)
	}

	if want := [4]int64{start.Add(3*day).Unix() / 86400, 3, 2, 1}; got != want {
		t.Errorf("last day, days, best and current streak = %v, want %v", got, want)
	}
}

func TestAchievements_WhenSeenIDsArePosted_ShouldKeepOnlyTheOtherUnlockedOnesNew(t *testing.T) {
	path := filepath.Join(t.TempDir(), "game-first.db")
	loadDump(t, path, filepath.Join("..", "..", "..", "internal", "testdata", "game_server_rows.sql"))
	l := lobbytest.New(t, lobbytest.Options{DatabasePath: path})
	c := l.NewClient(t)
	c.Register("collector", "collector-password")
	_, err := l.DB.ExecContext(t.Context(), "UPDATE player_achievements SET user_id = ?", l.UserID(t, "collector"))
	if err != nil {
		t.Fatal(err)
	}

	checkNew := func(when string, want ...int) {
		t.Helper()
		user, _ := c.Get("/api/lobby/session", nil).JSON(t)["user"].(map[string]any)
		if flag := user["has_new_achievements"] == true; flag != (len(want) > 0) {
			t.Errorf("%s: has_new_achievements = %t, want %t", when, flag, len(want) > 0)
		}

		if diff := cmp.Diff(want, newAchievementIDs(t, c)); diff != "" {
			t.Errorf("%s: new ids (-want +got):\n%s", when, diff)
		}
	}
	postSeen := func(wantFlag bool, ids ...int) {
		t.Helper()
		answer := c.PostJSON("/api/lobby/achievements/seen", map[string]any{"ids": ids})
		if diff := cmp.Diff(map[string]any{"has_new_achievements": wantFlag}, answer.JSON(t)); diff != "" {
			t.Errorf("answer to seen %v (-want +got):\n%s", ids, diff)
		}
	}

	const lockedID, unknownIDSharingTheBitOf2001 = 2002, 1129
	checkNew("at first", 2001, 4009, 4015, 4030, 5001)

	postSeen(true, 4009, lockedID, unknownIDSharingTheBitOf2001, -1)
	checkNew("after one was seen", 2001, 4015, 4030, 5001)

	postSeen(false, 2001, 4015, 4030, 5001)
	checkNew("after all were seen")

	_, err = l.DB.ExecContext(t.Context(), "UPDATE player_achievements SET data = json_set(data, ?, 50)",
		fmt.Sprintf("$[%d]", achievements.SlotRiichi))
	if err != nil {
		t.Fatal(err)
	}

	checkNew("after another was unlocked", lockedID)
}

func TestAchievements_WhenTheCallerIsAGuest_ShouldShowEveryAchievementLocked(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	guest := l.NewClient(t)
	guest.LoginAsGuest()

	answer := guest.Get("/api/lobby/achievements", nil).JSON(t)
	if answer["guest"] != true || answer["unlocked"] != 0.0 || answer["total"] == 0.0 {
		t.Errorf("a guest's achievements = guest %v, %v of %v unlocked, want a guest's 0 of all",
			answer["guest"], answer["unlocked"], answer["total"])
	}
}

func newAchievementIDs(t *testing.T, c *lobbytest.Client) []int {
	t.Helper()
	var ids []int
	collect := func(entry any) {
		if fields := entry.(map[string]any); fields["new"] == true {
			ids = append(ids, int(fields["id"].(float64)))
		}
	}

	var secrets []any
	for _, group := range c.Get("/api/lobby/achievements", nil).JSON(t)["groups"].([]any) {
		for _, series := range group.(map[string]any)["series"].([]any) {
			for _, grade := range series.(map[string]any)["grades"].([]any) {
				collect(grade)
			}
		}

		for _, single := range group.(map[string]any)["singles"].([]any) {
			collect(single)
			if single.(map[string]any)["secret"] != nil {
				secrets = append(secrets, single)
			}
		}
	}

	if diff := cmp.Diff([]any{map[string]any{"secret": true}, map[string]any{"secret": true}}, secrets); diff != "" {
		t.Errorf("locked secret singles (-want +got):\n%s", diff)
	}

	return ids
}
