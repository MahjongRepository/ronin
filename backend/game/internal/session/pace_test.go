package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func defaultAnswer(t *testing.T, opening wire.Map) messaging.GameActionMessage {
	t.Helper()
	waitID := intOf(t, opening, wire.KeyWaitID)
	if typ, _ := eventType(opening); typ == wire.EventCallPrompt {
		return answer(waitID, play.PassAction())
	}

	return discard(waitID, drawnTile(t, opening))
}

func TestTurnTimeout_WhenBaseAndBankRunOut_ShouldDiscardTheDrawnTileAndEmptyTheBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))
		drawn := drawnTile(t, lastDraw(t, alice))

		sleep(30*time.Second - time.Millisecond)
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != 0 {
			t.Fatalf("the seat timed out before its base and bank ran out")
		}

		sleep(time.Millisecond)

		discards := ofEvent(alice.messages(), wire.EventDiscard)
		if len(discards) == 0 {
			t.Fatal("the timeout discarded nothing")
		}

		move, err := wire.UnpackDiscard(intOf(t, discards[0], wire.KeyPackedMove))
		if err != nil || move.Tile != drawn || !move.Tsumogiri {
			t.Errorf("timeout discard = %+v (%v), want tsumogiri of %d", move, err, drawn.Index())
		}
		if got, _ := lastOpening(t, alice).Get(wire.KeyBankSeconds); got != wire.Int(0) {
			t.Errorf("next opening bank = %v, want whole 0", got)
		}
		if got := h.m.Stats().TurnTimeouts; got != 1 {
			t.Errorf("TurnTimeouts = %d, want 1", got)
		}
		h.assertSeatLogged(t, "turn timeout, auto-discarding")
	})
}

func TestTimeout_WhenAWinIsOffered_ShouldDeclareIt(t *testing.T) {
	for _, tc := range []struct {
		name string
		wall func(*testing.T) [tile.TileIDCount]tile.TileID
		want wire.Value
	}{
		{name: "tsumo on a turn", wall: secondSeatTsumoWall, want: wire.Int(wire.ResultTsumo)},
		{name: "ron on a call", wall: ronAndPonWall, want: wire.Int(wire.ResultRon)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h, seats := threeHumans(t, tc.wall(t))
				alice := seats[0]
				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

				sleep(30 * time.Second)
				if got := roundEndResult(t, alice); got != tc.want {
					t.Errorf("round end result once the winner timed out = %v, want %v", got, tc.want)
				}
			})
		})
	}
}

func TestBank_WhenTheSeatActsPastItsBaseTime_ShouldKeepWhatIsLeftWholeOrFractional(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))

		for _, tc := range []struct {
			name  string
			after time.Duration
			want  wire.Value
		}{
			{name: "whole seconds", after: 15 * time.Second, want: wire.Int(15)},
			{name: "fractional seconds", after: 12500 * time.Millisecond, want: wire.Float(12.5)},
		} {
			opening := lastOpening(t, alice)
			sleep(tc.after)
			h.act(alice, defaultAnswer(t, opening))
			if got, _ := lastOpening(t, alice).Get(wire.KeyBankSeconds); got != tc.want {
				t.Errorf("bank after acting at %v (%s) = %v, want %v", tc.after, tc.name, got, tc.want)
			}
		}
	})
}

func TestBank_WhenTheNextHandIsDealt_ShouldResetToFull(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, alice := soloDealer(t, withTiming(noWaits))

		sleep(time.Hour)

		messages := alice.messages()
		deals := 0
		for _, m := range messages {
			typ, _ := eventType(m)
			if typ == wire.EventRoundStarted {
				deals++
			}

			if typ == wire.EventDraw && deals == 2 {
				if got, _ := m.Get(wire.KeyBankSeconds); got != wire.Int(20) {
					t.Errorf("first draw of the second hand bank = %v, want whole 20", got)
				}

				return
			}
		}
		t.Fatalf("no draw in a second hand (%d deals)", deals)
	})
}

func TestAITurns_WhenAIPlayersFollowAHuman_ShouldPlayOneTurnPerDelay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(func(timing *session.Timing) { timing.GameStartConfirm = 0 }))
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		for want := 1; want <= 3; want++ {
			if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != want {
				t.Fatalf("discards before AI turn %d = %d, want %d", want, got, want)
			}

			sleep(time.Second)
		}
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != 4 {
			t.Errorf("discards after three AI turns = %d, want 4", got)
		}
		if got := intOf(t, lastOpening(t, alice), wire.KeyWaitID); got != 2 {
			t.Errorf("alice's latest wait id = %d, want her second decision's", got)
		}
	})
}

func TestRoundAdvancePause_WhenADoubleRonEndsTheRound_ShouldWaitOncePerWinner(t *testing.T) {
	for _, tc := range []struct {
		name     string
		settings session.GameSettings
		want     time.Duration
	}{
		{name: "standard table", want: 30 * time.Second},
		{
			name:     "table with a turn longer than the round advance",
			settings: session.GameSettings{BaseTurn: play.Some(time.Minute), InitialBank: play.Some(time.Duration(0))},
			want:     2 * time.Minute,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(doubleRonWall(t)), withTiming(noWaits))
				err := h.m.CreatePendingGame(testGameID, specs("Alice", "Bob", "Carol"), session.SeatingShuffled,
					play.RulesetRonin4P, tc.settings)
				if err != nil {
					t.Fatalf("CreatePendingGame error = %v", err)
				}

				alice, bob, carol := h.join("Alice"), h.join("Bob"), h.join("Carol")
				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
				h.act(bob, answer(intOf(t, callPrompt(t, bob), wire.KeyWaitID), play.RonAction()))
				h.act(carol, answer(intOf(t, callPrompt(t, carol), wire.KeyWaitID), play.RonAction()))

				ends := ofEvent(alice.messages(), wire.EventRoundEnd)
				if len(ends) != 1 {
					t.Fatalf("alice got %d round ends, want 1", len(ends))
				}
				if got, _ := ends[0].Get(wire.KeyRoundAdvanceSeconds); got != wire.Int(int64(tc.want.Seconds())) {
					t.Errorf("round end pause timeout = %v, want %v", got, tc.want)
				}

				sleep(tc.want - time.Millisecond)
				if got := h.m.Stats().RoundAdvanceTimeouts; got != 0 {
					t.Fatalf("the pause timed out before %v", tc.want)
				}

				sleep(time.Millisecond)
				if got := h.m.Stats().RoundAdvanceTimeouts; got != 3 {
					t.Errorf("RoundAdvanceTimeouts = %d, want each of the three seats", got)
				}
			})
		})
	}
}

type leakyClock struct{}

func (leakyClock) Now() time.Time {
	return time.Now()
}

func (leakyClock) AfterFunc(d time.Duration, f func()) func() bool {
	time.AfterFunc(d, f)
	return func() bool { return false }
}

func TestTurnTimer_WhenItFiresAfterTheSeatActedAndItWasCancelled_ShouldBeDropped(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits), func(c *session.Config) { c.Clock = leakyClock{} })
		sleep(time.Second)
		h.act(alice, defaultAnswer(t, lastOpening(t, alice)))
		waitID := intOf(t, lastOpening(t, alice), wire.KeyWaitID)

		sleep(29*time.Second + 500*time.Millisecond)

		stats := h.m.Stats()
		if stats.TurnTimeouts+stats.MeldTimeouts != 0 {
			t.Errorf("timeouts = %+v, want the superseded timer dropped", stats)
		}
		if got := intOf(t, lastOpening(t, alice), wire.KeyWaitID); got != waitID {
			t.Errorf("alice's wait id = %d, want her open decision %d kept", got, waitID)
		}
	})
}
