package session_test

import (
	"encoding/json"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

func playerEntries(t *testing.T, conn *fakeConn, event wire.EventType) []wire.Map {
	t.Helper()
	sent := ofEvent(conn.messages(), event)
	if len(sent) == 0 {
		t.Fatalf("%s got no event %d", conn.id, event)
	}

	raw, _ := sent[0].Get(wire.KeyPlayers)
	listed, ok := raw.(wire.Array)
	if !ok {
		t.Fatalf("players of event %d = %v, want an array", event, raw)
	}

	entries := make([]wire.Map, 0, len(listed))
	for _, entry := range listed {
		entries = append(entries, entry.(wire.Map))
	}

	return entries
}

func (h *harness) requireSanmaRow(t *testing.T, wantEnd string) {
	t.Helper()
	reason, data := h.playedGame(t)
	var row struct {
		GameType  string            `json:"game_type"`
		Standings []json.RawMessage `json:"standings"`
	}
	err := json.Unmarshal([]byte(data), &row)
	if err != nil {
		t.Fatalf("data %s: %v", data, err)
	}
	if reason.String != wantEnd || row.GameType != "sanma_hanchan" || len(row.Standings) != 3 {
		t.Errorf("row = end %q, %s, want end %q and a sanma_hanchan of three standings", reason.String, data, wantEnd)
	}
}

func TestSanmaGame_WhenASeatNeverJoins_ShouldPlayItWithTheAIToARecordedEndOfThreeSeats(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSeed(seedSeatingUnder(t, play.RulesetRonin3P, 0, 1, 2)))
		h.createHumanPlayers(t, "user-Alice")
		h.createUnder(play.RulesetRonin3P, "Alice", "Bob")
		alice := h.join("Alice")
		sleep(session.DefaultTiming().PendingGame)

		var names []wire.Value
		for _, player := range playerEntries(t, alice, wire.EventGameStarted) {
			name, _ := player.Get(wire.KeyName)
			names = append(names, name)
		}
		if want := []wire.Value{wire.Str("Alice"), wire.Str("Bob"), wire.Str("ai-tsumogiri-1")}; !slices.Equal(names, want) {
			t.Errorf("players of the game start = %v, want %v", names, want)
		}

		var dealt []int
		for _, player := range playerEntries(t, alice, wire.EventRoundStarted) {
			dealt = append(dealt, intOf(t, player, wire.KeySeat))
		}
		if want := []int{0, 1, 2}; !slices.Equal(dealt, want) {
			t.Errorf("seats of the deal = %v, want %v", dealt, want)
		}

		h.requireSanmaRow(t, "")

		sleep(12 * time.Hour)
		if code, closed := alice.closeCode(); !closed || code != session.CloseGameEnded {
			t.Fatalf("alice close = %v, %v, want 1000", code, closed)
		}

		h.requireSanmaRow(t, "completed")
		folded, err := stats.Fold(h.replay(t)[1:])
		if err != nil {
			t.Fatalf("stats.Fold of the saved replay: %v", err)
		}
		if diff := cmp.Diff(map[string]playerstats.Stats{"user-Alice": folded.Seats[0]}, h.playerStats(t)); diff != "" {
			t.Errorf("player_stats differ from the saved replay's fold (-want +got):\n%s", diff)
		}
	})
}

func TestDiscardHold_WhenASeatSetsANorthAside_ShouldHoldTheNextDrawAlikeWhetherOrNotItCanBeWon(t *testing.T) {
	const floor = 150 * time.Millisecond
	for _, tc := range []struct {
		name       string
		waitingBob string
		canWin     bool
	}{
		{name: "nobody can win for lack of a yaku", waitingBob: "234678p234678s4z"},
		{name: "bob can win and passes", waitingBob: "234678p234s4555z", canWin: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				wall := sanmaWall(t, [tile.MaxSeats][]tile.TileID{
					copies(t, 1, "19m13579p2468s24z"), copies(t, 0, tc.waitingBob), copies(t, 2, "19m13579p2468s23z"),
				}, copies(t, 3, "3z"))
				h := newHarness(t, withSeed(seedSeatingUnder(t, play.RulesetRonin3P, 0, 1, 2)), withSanmaWall(wall),
					withTiming(noWaits), withDiscardHold(floor))
				conns := h.startUnder(play.RulesetRonin3P, "Alice", "Bob", "Carol")
				alice, bob, carol := conns[0], conns[1], conns[2]
				north := copies(t, 1, "4z")[0]
				dealt := len(carol.messages())

				h.act(alice, messaging.GameActionMessage{
					Action: messaging.GameActionNuki, WaitID: intOf(t, lastDraw(t, alice), wire.KeyWaitID),
					Play: play.Some(play.NukiAction(north)),
				})
				sleep(50 * time.Millisecond)
				if tc.canWin {
					h.act(bob, answer(intOf(t, callPrompt(t, bob), wire.KeyWaitID), play.PassAction()))
				}

				sleep(100*time.Millisecond - time.Millisecond)
				if got, want := eventTypes(carol.messages()[dealt:]), []wire.EventType{wire.EventNuki}; !slices.Equal(got, want) {
					t.Fatalf("events carol saw before the floor = %v, want the nuki alone", got)
				}
				if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 1 {
					t.Errorf("alice's draws before the floor = %d, want her first only", got)
				}

				bobSaw := eventTypes(bob.messages())
				nukiAt, furitenAt := slices.Index(bobSaw, wire.EventNuki), slices.Index(bobSaw, wire.EventFuriten)
				if nukiAt < 0 || furitenAt < nukiAt {
					t.Errorf("events bob saw = %v, want his furiten after the nuki that brought it", bobSaw)
				}

				sleep(time.Millisecond)
				if got, want := eventTypes(carol.messages()[dealt:]), []wire.EventType{wire.EventNuki, wire.EventDrawNotice}; !slices.Equal(got, want) {
					t.Errorf("events carol saw at the floor = %v, want %v", got, want)
				}
				if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 2 {
					t.Errorf("alice's draws at the floor = %d, want her replacement too", got)
				}
			})
		})
	}
}
