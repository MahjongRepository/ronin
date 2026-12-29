package account_test

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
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

		var tabs sync.WaitGroup
		for range 8 {
			tabs.Go(func() { c.Get("/api/lobby/session", nil) })
		}

		tabs.Wait()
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
	l := lobbytest.New(t, lobbytest.Options{})
	c := l.NewClient(t)
	c.Register("collector", "collector-password")
	insertGameServerAchievements(t, l, "collector")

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

	addGame(t, l, "collector", achievements.SlotRiichi, 49, time.Date(2026, 12, 24, 0, 0, 0, 0, time.UTC))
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

func TestLearnProgress_WhenLessonsArePosted_ShouldKeepKnownOnesAndUnlockTheCourseWithTheLast(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{DevMode: true})
	c := l.NewClient(t)
	c.Register("student", "student-password")

	post := func(posted []string, wantCompleted []any, wantNew ...int) {
		t.Helper()
		answer := c.PostJSON("/api/lobby/learn/progress", map[string]any{"completed": posted})
		if answer.Status != http.StatusOK {
			t.Errorf("status of the answer to %v = %d, want 200", posted, answer.Status)
		}

		want := map[string]any{"completed": wantCompleted, "has_new_achievements": len(wantNew) > 0}
		if diff := cmp.Diff(want, answer.JSON(t)); diff != "" {
			t.Errorf("answer to %v (-want +got):\n%s", posted, diff)
		}

		if diff := cmp.Diff(wantNew, newAchievementIDs(t, c)); diff != "" {
			t.Errorf("new ids after %v (-want +got):\n%s", posted, diff)
		}
	}

	post([]string{}, []any{})
	post([]string{"defense", "how-to-win", "unknown"}, []any{"how-to-win", "defense"})
	post([]string{}, []any{"how-to-win", "defense"})

	allLessons := []any{"how-to-win", "yaku", "riichi", "calls", "furiten", "scoring", "defense"}
	post([]string{"yaku", "riichi", "calls", "furiten", "scoring"}, allLessons, 6001)

	guest := l.NewClient(t)
	guest.LoginAsGuest()
	refused := guest.PostJSON("/api/lobby/learn/progress", map[string]any{"completed": []string{}})
	if refused.Status != http.StatusForbidden || refused.JSON(t)["error"] != "guest_account" {
		t.Errorf("a guest's progress = %d %s, want 403 guest_account", refused.Status, refused.Body)
	}
}

func TestLearn_WhenTheBuildIsAReleaseOne_ShouldNotBeServedOrOffered(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	c := l.NewClient(t)
	c.Register("student", "student-password")

	for _, path := range []string{"/learn", "/learn/basics", "/learn/basics/how-to-win"} {
		if status := c.Get(path, nil).Status; status != http.StatusNotFound {
			t.Errorf("status of %s = %d, want 404", path, status)
		}
	}

	posted := c.PostJSON("/api/lobby/learn/progress", map[string]any{"completed": []string{"how-to-win"}})
	if posted.Status != http.StatusNotFound {
		t.Errorf("status of posted progress = %d, want 404", posted.Status)
	}

	for _, locale := range []string{"en", "ja", "ru"} {
		for _, path := range []string{"/man", "/privacy"} {
			page := c.Get(path, http.Header{"Accept-Language": {locale}})
			linksLearn := strings.Contains(page.Body, "/learn")
			if page.Status != http.StatusOK || linksLearn {
				t.Errorf("%s in %s = %d, linking Learn: %t, want 200 without the link",
					path, locale, page.Status, linksLearn)
			}
		}
	}

	groups, _ := c.Get("/api/lobby/achievements", nil).JSON(t)["groups"].([]any)
	for _, group := range groups {
		if id := group.(map[string]any)["id"]; id == float64(achievements.LearningGroupID) {
			t.Error("the achievements list holds the Learning group")
		}
	}
}

func TestPlayerAchievements_WhenAnotherPlayerLooks_ShouldHideVisitsNewMarksAndSecretTexts(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	owner := l.NewClient(t)
	owner.Register("collector", "collector-password")
	owner.Get("/api/lobby/session", nil)
	insertGameServerAchievements(t, l, "collector")
	addGame(t, l, "collector", achievements.SlotFinishedAtZero, 1, time.Date(2026, 12, 24, 0, 0, 0, 0, time.UTC))

	viewer := l.NewClient(t)
	viewer.Register("viewer", "viewer-password")

	const visitsGroup, secretsGroup = 5.0, 4.0
	look := func(c *lobbytest.Client) (answer map[string]any, groups map[float64]map[string]any) {
		t.Helper()
		answer = c.Get("/api/lobby/stats/players/COLLECTOR/achievements", nil).JSON(t)
		groups = map[float64]map[string]any{}
		for _, group := range answer["groups"].([]any) {
			groups[group.(map[string]any)["id"].(float64)] = group.(map[string]any)
		}

		card := c.Get("/api/lobby/stats/players/collector", nil).JSON(t)
		if diff := cmp.Diff(answer["medals"], card["medals"]); diff != "" {
			t.Errorf("medals of the page and of the stats card (-page +card):\n%s", diff)
		}

		return answer, groups
	}

	own, ownGroups := look(owner)
	seen, seenGroups := look(viewer)
	if own["own"] != true || seen["own"] != false || seen["username"] != "collector" {
		t.Errorf("own = %v for the owner, %v for the viewer of %v", own["own"], seen["own"], seen["username"])
	}

	if ownGroups[visitsGroup] == nil || seenGroups[visitsGroup] != nil {
		t.Errorf("visits group: owner %v, viewer %v; want it for the owner alone", ownGroups[visitsGroup], seenGroups[visitsGroup])
	}

	const visitGrades, unlockedVisitGrades = 14.0, 1.0
	if own["total"].(float64)-seen["total"].(float64) != visitGrades ||
		own["unlocked"].(float64)-seen["unlocked"].(float64) != unlockedVisitGrades {
		t.Errorf("owner's %v of %v, viewer's %v of %v; want them to differ by the visits alone",
			own["unlocked"], own["total"], seen["unlocked"], seen["total"])
	}

	const finishedAtZero = 4079.0
	secretsOf := func(groups map[float64]map[string]any) (secrets []any) {
		for _, single := range groups[secretsGroup]["singles"].([]any) {
			if fields := single.(map[string]any); fields["secret"] != nil || fields["id"] == finishedAtZero {
				secrets = append(secrets, single)
			}
		}

		return secrets
	}

	want := []any{map[string]any{"secret": true, "tier": "bronze"}, map[string]any{"secret": true}}
	if diff := cmp.Diff(want, secretsOf(seenGroups)); diff != "" {
		t.Errorf("secrets another player sees (-want +got):\n%s", diff)
	}

	want = []any{
		map[string]any{"id": finishedAtZero, "target": 1.0, "tier": "bronze", "unlocked": true, "day": "2026-12-24", "new": true, "value": 1.0},
		map[string]any{"secret": true},
	}
	if diff := cmp.Diff(want, secretsOf(ownGroups)); diff != "" {
		t.Errorf("secrets their owner sees (-want +got):\n%s", diff)
	}

	if body, _ := json.Marshal(seen); strings.Contains(string(body), `"new":true`) {
		t.Errorf("another player sees new marks: %s", body)
	}
}

func TestAchievements_WhenUnlockedByGamesVisitsAndLessons_ShouldShowTheDayOfEachAndDateOldVisitsOnTheNextOne(t *testing.T) {
	start := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	l := lobbytest.New(t, lobbytest.Options{Start: start, DevMode: true})
	c := l.NewClient(t)
	c.Register("collector", "collector-password")
	insertGameServerAchievements(t, l, "collector")
	c.Get("/api/lobby/session", nil)

	_, err := l.DB.ExecContext(t.Context(), "UPDATE achievement_marks SET unlock_days = x''")
	if err != nil {
		t.Fatal(err)
	}

	if day, isShown := achievementDays(t, c)[5001]; isShown {
		t.Errorf("a visit from before the days were kept shows %s, want no day", day)
	}

	for visit := 1; visit <= 2; visit++ {
		l.Clock.Set(start.Add(time.Duration(visit) * day))
		c.Get("/api/lobby/session", nil)
	}

	l.Clock.Set(start.Add(3 * day))
	c.PostJSON("/api/lobby/learn/progress", map[string]any{"completed": achievements.BasicsLessons()})
	c.PostJSON("/api/lobby/learn/progress", map[string]any{"completed": []string{}})

	want := map[int]string{
		2001: "2026-11-19", 4009: "2026-11-19", 4015: "2026-11-19", 4030: "2026-11-19",
		5001: "2026-12-02", 5002: "2026-12-03", 5014: "2026-12-03", 6001: "2026-12-04",
	}
	if diff := cmp.Diff(want, achievementDays(t, c)); diff != "" {
		t.Errorf("days by achievement (-want +got):\n%s", diff)
	}
}

func achievementDays(t *testing.T, c *lobbytest.Client) map[int]string {
	t.Helper()
	days := map[int]string{}
	for _, entry := range achievementEntries(t, c) {
		if shown, isShown := entry["day"].(string); isShown {
			days[int(entry["id"].(float64))] = shown
		}
	}

	return days
}

func insertGameServerAchievements(t *testing.T, l *lobbytest.Lobby, username string) {
	t.Helper()
	rows, err := os.ReadFile(filepath.Join("..", "..", "..", "internal", "testdata", "game_server_rows.sql"))
	if err != nil {
		t.Fatal(err)
	}

	for line := range strings.Lines(string(rows)) {
		if !strings.HasPrefix(line, "INSERT INTO player_achievements ") {
			continue
		}

		_, err = l.DB.ExecContext(t.Context(), line)
		if err != nil {
			t.Fatalf("%s: %v", line, err)
		}
	}

	_, err = l.DB.ExecContext(t.Context(), "UPDATE player_achievements SET user_id = ?", l.UserID(t, username))
	if err != nil {
		t.Fatal(err)
	}
}

func addGame(t *testing.T, l *lobbytest.Lobby, username string, slot achievements.Slot, count int, endedAt time.Time) {
	t.Helper()
	var progress, days []byte
	userID := l.UserID(t, username)
	err := l.DB.QueryRowContext(t.Context(), "SELECT progress, days FROM player_achievements WHERE user_id = ?", userID).
		Scan(&progress, &days)
	if err != nil {
		t.Fatal(err)
	}

	record, err := achievements.DecodeRecord(progress, days)
	if err != nil {
		t.Fatal(err)
	}

	game := achievements.Game{Place: 4}
	game.Counts[slot] = count
	record, _ = record.Add(game, int(endedAt.Unix()/86400))
	progress, days = record.Encode()
	_, err = l.DB.ExecContext(t.Context(), "UPDATE player_achievements SET progress = ?, days = ? WHERE user_id = ?",
		progress, days, userID)
	if err != nil {
		t.Fatal(err)
	}
}

func newAchievementIDs(t *testing.T, c *lobbytest.Client) []int {
	t.Helper()
	var ids []int
	var secrets []any
	for _, entry := range achievementEntries(t, c) {
		if entry["new"] == true {
			ids = append(ids, int(entry["id"].(float64)))
		}

		if entry["secret"] != nil {
			secrets = append(secrets, entry)
		}
	}

	if diff := cmp.Diff([]any{map[string]any{"secret": true}, map[string]any{"secret": true}}, secrets); diff != "" {
		t.Errorf("locked secret singles (-want +got):\n%s", diff)
	}

	return ids
}

func achievementEntries(t *testing.T, c *lobbytest.Client) []map[string]any {
	t.Helper()
	var entries []map[string]any
	for _, group := range c.Get("/api/lobby/achievements", nil).JSON(t)["groups"].([]any) {
		for _, series := range group.(map[string]any)["series"].([]any) {
			for _, grade := range series.(map[string]any)["grades"].([]any) {
				entries = append(entries, grade.(map[string]any))
			}
		}

		for _, single := range group.(map[string]any)["singles"].([]any) {
			entries = append(entries, single.(map[string]any))
		}
	}

	return entries
}
