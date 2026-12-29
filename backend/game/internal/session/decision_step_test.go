package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func (h *harness) decisionStep(conn *fakeConn, waitID int) {
	h.m.DecisionStep(conn, waitID)
	synctest.Wait()
}

func decisionStepReply(waitID, bank int) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str("decision_step")},
		{Key: wire.KeyWaitID, Value: wire.Int(waitID)},
		{Key: wire.KeyBankSeconds, Value: wire.Int(bank)},
	}
}

func turboTurnOfferingRiichi(t *testing.T) (*harness, *fakeConn) {
	t.Helper()
	wall := fixedWall(t, [tile.MaxSeats][]tile.TileID{
		copies(t, 0, "123456789m123p5s"),
		junkHand(t, 2),
		junkHand(t, 3),
		junkHand(t, 1),
	}, copies(t, 0, "1z"))
	h := newHarness(t, withSeed(seedSeating(t, 0)), withWalls(wall), withTiming(noWaits))
	return h, startTurbo(t, h, "Alice")[0]
}

func TestDecisionStep_WhenRiichiIsPressedInTurbo_ShouldGiveTheBaseTimeOnceMore(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := turboTurnOfferingRiichi(t)
		waitID := lastWaitID(t, alice)

		sleep(1500 * time.Millisecond)
		h.decisionStep(alice, waitID)
		sleep(time.Second)
		h.m.Resync(alice)
		synctest.Wait()
		if got, _ := lastOpening(t, alice).Get(wire.KeyWaitElapsed); got != wire.Float(1) {
			t.Errorf("elapsed time re-sent 1 s after the second step = %v, want 1", got)
		}

		h.decisionStep(alice, waitID)
		want := []wire.Map{decisionStepReply(waitID, 3)}
		if diff := cmp.Diff(want, ofSession(alice.messages(), "decision_step")); diff != "" {
			t.Errorf("replies to two steps of one decision differ (-want +got):\n%s", diff)
		}

		sleep(4*time.Second + timeoutAllowance - time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 0 {
			t.Fatal("the turn timed out before 2 s, the first turn's 3 s and the network allowance from its second step")
		}

		sleep(time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 1 {
			t.Errorf("TurnTimeouts = %d at 2 s, the first turn's 3 s and the network allowance from the second step, want 1", got)
		}
	})
}

func TestDecisionStep_WhenRiichiIsCancelledAndATileIsDiscardedFast_ShouldEarnNoBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := turboTurnOfferingRiichi(t)
		turn := lastDraw(t, alice)

		sleep(1500 * time.Millisecond)
		h.decisionStep(alice, intOf(t, turn, wire.KeyWaitID))
		sleep(200 * time.Millisecond)
		h.act(alice, defaultAnswer(t, turn))
		if settings := h.reconnectedTimer(t, alice); settings != [2]wire.Value{wire.Float(0), wire.Float(5)} {
			t.Errorf("alice's bank and its most after a 1.7 s turn = %v, want 0 of 5", settings)
		}
	})
}

func TestDecisionStep_WhenACallHasSeveralShapes_ShouldRestartOnlyThatCallersTimeAndChargeItsOvertime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, conns := threeHumans(t, chiAndPonWall(t))
		alice, bob, carol := conns[0], conns[1], conns[2]
		h.act(alice, defaultAnswer(t, lastDraw(t, alice)))
		bobsWaitID := intOf(t, callPrompt(t, bob), wire.KeyWaitID)

		sleep(12 * time.Second)
		h.decisionStep(bob, bobsWaitID)
		h.decisionStep(carol, intOf(t, callPrompt(t, carol), wire.KeyWaitID))
		want := []wire.Map{decisionStepReply(bobsWaitID, 18)}
		if diff := cmp.Diff(want, ofSession(bob.messages(), "decision_step")); diff != "" {
			t.Errorf("replies to bob, who has two chi, differ (-want +got):\n%s", diff)
		}

		if got := len(ofSession(carol.messages(), "decision_step")); got != 0 {
			t.Errorf("replies to carol, who has one pon = %d, want none", got)
		}

		for _, at := range []struct {
			after time.Duration
			want  int64
		}{
			{18*time.Second + timeoutAllowance, 1},
			{10*time.Second - time.Millisecond, 1},
			{time.Millisecond, 2},
		} {
			sleep(at.after)
			if got := h.m.Stats().MeldTimeouts; got != at.want {
				t.Fatalf("MeldTimeouts %v later = %d, want %d", at.after, got, at.want)
			}
		}
	})
}
