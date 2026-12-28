package session_test

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

func playOneWallGame(t *testing.T, h *harness) *fakeConn {
	t.Helper()
	h.create("Alice", "Bob")
	alice := h.join("Alice")
	sleep(session.DefaultTiming().PendingGame)
	sleep(3 * time.Hour)
	return alice
}

func oneWallHarness(t *testing.T, options ...option) *harness {
	t.Helper()
	seed := seedSeating(t, 0, 1)
	return newHarness(t, append([]option{withSeed(seed), withWalls(shuffledWall(seed, 0))}, options...)...)
}

func TestGameEnd_WhenTheLastWallIsDealt_ShouldSaveTheReplayRecordTheFinishAndItsStatsAndClose1000(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t)
		h.createHumanPlayers(t, "user-Alice")
		alice := playOneWallGame(t, h)
		if code, closed := alice.closeCode(); !closed || code != session.CloseGameEnded {
			t.Fatalf("alice close = %v, %v, want 1000", code, closed)
		}
		if got := len(ofEvent(alice.messages(), wire.EventGameEnd)); got != 1 {
			t.Errorf("alice got %d game ends, want 1", got)
		}
		if got := h.m.GameCounts(); got != (session.GameCounts{}) {
			t.Errorf("GameCounts = %+v, want none", got)
		}

		reason, data := h.playedGame(t)
		if reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}

		type standing struct {
			Seat   int    `json:"seat"`
			UserID string `json:"user_id"`
			Score  *int   `json:"score"`
		}
		var row struct {
			Rounds    int        `json:"num_rounds_played"`
			Standings []standing `json:"standings"`
		}
		err := json.Unmarshal([]byte(data), &row)
		if err != nil {
			t.Fatalf("data %s: %v", data, err)
		}
		if row.Rounds != 1 || len(row.Standings) != 4 || row.Standings[0].Score == nil {
			t.Errorf("data = %s, want one round and four scored standings", data)
		}

		folded, err := stats.Fold(h.replay(t)[1:])
		if err != nil {
			t.Fatalf("stats.Fold of the saved replay: %v", err)
		}

		if !slices.ContainsFunc(row.Standings, func(s standing) bool { return s.Seat == 0 && s.UserID == "user-Alice" }) {
			t.Fatalf("data = %s, want user-Alice at seat 0", data)
		}

		wantStats := map[string]playerstats.Stats{"user-Alice": folded.Seats[0]}
		if diff := cmp.Diff(wantStats, h.playerStats(t)); diff != "" {
			t.Errorf("player_stats differ from the saved replay's fold (-want +got):\n%s", diff)
		}

		facts, err := stats.ReadAchievements(h.replay(t)[1:])
		if err != nil {
			t.Fatalf("stats.ReadAchievements of the saved replay: %v", err)
		}

		wantProgress := map[string]achievements.Progress{"user-Alice": achievements.Progress{}.Add(facts[0])}
		if diff := cmp.Diff(wantProgress, h.playerAchievements(t)); diff != "" {
			t.Errorf("player_achievements differ from the saved replay's facts (-want +got):\n%s", diff)
		}

		wantUnlocked := messaging.AchievementsUnlocked(
			achievements.NewlyUnlocked(achievements.Progress{}, wantProgress["user-Alice"]))
		messages := alice.messages()
		if diff := cmp.Diff(wantUnlocked, messages[len(messages)-1]); diff != "" {
			t.Errorf("alice's last message is not what the game unlocked (-want +got):\n%s", diff)
		}

		var kinds []wire.EventType
		for _, record := range h.replay(t)[1:5] {
			typ, _ := eventType(record)
			kinds = append(kinds, typ)
		}

		want := []wire.EventType{wire.EventGameStarted, wire.EventRoundStarted, wire.EventSeatControl, wire.EventDraw}
		if diff := cmp.Diff(want, kinds); diff != "" {
			t.Errorf("replay start differs (-want +got):\n%s", diff)
		}
	})
}

func TestGameEnd_WhenOnePlayerFacedOnlyAIPlayers_ShouldKeepItsRowReplayAndStats(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t)
		h.createHumanPlayers(t, "user-Alice")
		alice := h.start("Alice")[0]
		sleep(3 * time.Hour)
		if code, closed := alice.closeCode(); !closed || code != session.CloseGameEnded {
			t.Fatalf("alice close = %v, %v, want 1000", code, closed)
		}

		h.assertCompletedWithStats(t, "user-Alice")
	})
}

func TestGameEnd_WhenEveryPlayerLeftAnAllHumanGame_ShouldKeepThemPlayingAndCompleteItWithItsReplayAndStats(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1, 2, 3)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0), shuffledWall(seed, 1)))
		userIDs := []string{"user-Alice", "user-Bob", "user-Carol", "user-Dave"}
		h.createHumanPlayers(t, userIDs...)
		for _, conn := range h.start("Alice", "Bob", "Carol", "Dave") {
			h.m.Disconnect(conn, session.DropClientClosed)
		}

		sleep(90 * time.Second)
		for _, userID := range userIDs {
			if _, playing := h.m.PlayingGame(userID); !playing {
				t.Errorf("%s no longer plays the unfinished game they left", userID)
			}
		}

		sleep(time.Hour)
		if got := h.m.GameCounts(); got != (session.GameCounts{}) {
			t.Fatalf("GameCounts = %+v, want none", got)
		}
		if got := len(ofEvent(h.replay(t), wire.EventRoundStarted)); got != 2 {
			t.Errorf("rounds in the replay = %d, want 2", got)
		}
		h.assertCompletedWithStats(t, userIDs...)
	})
}

func (h *harness) assertCompletedWithStats(t *testing.T, userIDsBySeat ...string) {
	t.Helper()
	if reason, _ := h.playedGame(t); reason.String != "completed" {
		t.Errorf("end_reason = %q, want completed", reason.String)
	}

	folded, err := stats.Fold(h.replay(t)[1:])
	if err != nil {
		t.Fatalf("stats.Fold of the saved replay: %v", err)
	}

	want := map[string]playerstats.Stats{}
	for seat, userID := range userIDsBySeat {
		want[userID] = folded.Seats[seat]
	}
	if diff := cmp.Diff(want, h.playerStats(t)); diff != "" {
		t.Errorf("player_stats differ from the saved replay's fold (-want +got):\n%s", diff)
	}
}

func TestGameEnd_WhenTheReplayCannotBeSaved_ShouldEndAsAFailureAndClose1011(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t)
		h.allowErrs = true
		err := os.WriteFile(h.replayDir, nil, 0o600)
		if err != nil {
			t.Fatal(err)
		}

		alice := playOneWallGame(t, h)
		if code, closed := alice.closeCode(); !closed || code != session.CloseInternalError {
			t.Errorf("alice close = %v, %v, want 1011", code, closed)
		}
		if got := len(ofSession(alice.messages(), "session_error")); got != 1 {
			t.Errorf("alice got %d session errors, want the internal error", got)
		}
		if reason, _ := h.playedGame(t); reason.String != "error" {
			t.Errorf("end_reason = %q, want error", reason.String)
		}
	})
}

func TestGameEnd_WhenTheFinishCannotBeRecorded_ShouldEndAsAFailureAndClose1011(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t)
		h.allowErrs = true
		_, err := h.openDB(t).ExecContext(t.Context(),
			"CREATE TRIGGER block_finish BEFORE UPDATE ON played_games BEGIN SELECT RAISE(ABORT, 'finish blocked'); END")
		if err != nil {
			t.Fatal(err)
		}

		alice := playOneWallGame(t, h)

		assertClosedWithInternalError(t, alice)
		if got := sessionErrorCode(t, alice); got != wire.Str(messaging.SessionInternalError) {
			t.Errorf("alice session error = %v, want internal_error", got)
		}
	})
}

func assertClosedWithInternalError(t *testing.T, conn *fakeConn) {
	t.Helper()
	if code, closed := conn.closeCode(); !closed || code != session.CloseInternalError {
		t.Errorf("%s close = %v, %v, want 1011", conn.id, code, closed)
	}
}

func TestGameFailure_WhenASendPanicsMidGameAndAgainInTheFinalizer_ShouldEndOnceAsAnError(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))
		h.allowErrs = true
		draw := lastDraw(t, alice)
		bob.breakSends(100)

		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		assertClosedWithInternalError(t, alice)
		assertClosedWithInternalError(t, bob)
		if got := sessionErrorCode(t, alice); got != wire.Str(messaging.SessionInternalError) {
			t.Errorf("alice session error = %v, want internal_error", got)
		}

		logs := h.logs.String()
		if got := strings.Count(logs, "game failed"); got != 1 {
			t.Errorf("logged %d game failures, want 1", got)
		}
		if !strings.Contains(logs, "close a connection of an ended game") {
			t.Error("the finalizer's close met no fault")
		}
		if reason, _ := h.playedGame(t); reason.String != "error" {
			t.Errorf("end_reason = %q, want error", reason.String)
		}
		if got := len(h.replay(t)); got == 0 {
			t.Error("the failed game saved an empty replay")
		}
		if got := h.m.GameCounts(); got != (session.GameCounts{}) {
			t.Errorf("GameCounts = %+v, want none", got)
		}
	})
}

func TestJoin_WhenServingAnUnseatedConnectionPanics_ShouldFailTheGameAndCloseTheConnection1011(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, _ := twoHumans(t)
		h.allowErrs = true
		late := h.connect()
		late.breakSends(1)

		h.m.Join(late, "ticket-Alice", noClaim)
		synctest.Wait()

		assertClosedWithInternalError(t, late)
		if got := sessionErrorCode(t, late); got != wire.Str(messaging.SessionInternalError) {
			t.Errorf("late connection session error = %v, want internal_error", got)
		}
		assertClosedWithInternalError(t, alice)
		if reason, _ := h.playedGame(t); reason.String != "error" {
			t.Errorf("end_reason = %q, want error", reason.String)
		}
	})
}

func TestGameStart_WhenTheEngineGameCannotStart_ShouldFailTheGameWithNoRecord(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(engine.Seed, play.Ruleset) engine.Setup
		start func(h *harness) *fakeConn
	}{
		{
			name:  "setup panics on the pending timeout",
			setup: func(engine.Seed, play.Ruleset) engine.Setup { panic("no setup") },
			start: func(h *harness) *fakeConn {
				h.create("Alice", "Bob")
				alice := h.join("Alice")
				sleep(session.DefaultTiming().PendingGame)
				return alice
			},
		},
		{
			name:  "no wall at the last join",
			setup: func(engine.Seed, play.Ruleset) engine.Setup { return engine.Setup{Walls: play.Fixed{}} },
			start: func(h *harness) *fakeConn { return h.start("Alice")[0] },
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, func(c *session.Config) { c.Setup = tc.setup })
				h.allowErrs = true

				alice := tc.start(h)

				assertClosedWithInternalError(t, alice)
				if h.hasPlayedGame(t) {
					t.Error("a game that never started wrote a played_games row")
				}
				if _, playing := h.m.PlayingGame("user-Alice"); playing {
					t.Error("Alice still plays the failed game")
				}
			})
		})
	}
}

func TestGameStart_WhenAFinishedGameHoldsTheID_ShouldFailTheSecondGameAndLeaveTheFirstsRowAndReplayUntouched(
	t *testing.T,
) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t)
		h.allowErrs = true
		playOneWallGame(t, h)
		firstRow := h.playedGameRow(t)
		firstReplay := h.replayBytes(t)

		carol := h.start("Carol")[0]
		sleep(3 * time.Hour)

		assertClosedWithInternalError(t, carol)
		if got := ofEvent(carol.messages(), wire.EventGameStarted); len(got) != 0 {
			t.Errorf("carol got %d game starts, want none", len(got))
		}
		if diff := cmp.Diff(firstRow, h.playedGameRow(t)); diff != "" {
			t.Errorf("the first game's row changed (-first +after):\n%s", diff)
		}
		if !bytes.Equal(firstReplay, h.replayBytes(t)) {
			t.Error("the second game rewrote the first game's replay file")
		}
	})
}

func TestShutdown_WhenAGameIsStillPending_ShouldEndItUnrecordedAndRefuseNewGames(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		idle := h.connect()

		err := h.m.Shutdown(t.Context())
		if err != nil {
			t.Fatalf("Shutdown error = %v", err)
		}

		sleep(time.Hour)
		if _, closed := idle.closeCode(); closed {
			t.Error("the unauthenticated connection was closed after Shutdown")
		}
		if _, closed := alice.closeCode(); closed {
			t.Error("Shutdown closed the pending game's connection")
		}
		if h.hasPlayedGame(t) {
			t.Error("the vanished pending game wrote a played_games row")
		}
		if counts := h.m.GameCounts(); counts != (session.GameCounts{}) {
			t.Fatalf("GameCounts after Shutdown = %+v, want none", counts)
		}
		if _, playing := h.m.PlayingGame("user-Alice"); playing {
			t.Fatal("Alice still plays the vanished game after Shutdown")
		}
		if !h.m.WithdrawGame(testGameID) {
			t.Error("WithdrawGame after Shutdown kept the vanished game")
		}

		err = h.m.CreatePendingGame("game-0002", specs("Carol"), easyBots(3), session.SeatingShuffled, play.RulesetRonin4P, session.GameSettings{})
		if !errors.Is(err, session.ErrShuttingDown) {
			t.Errorf("CreatePendingGame after Shutdown error = %v, want ErrShuttingDown", err)
		}
	})
}
