package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestGameAction_WhenItEchoesAnOldWaitID_ShouldAnswerStaleActionAndChangeNothing(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))
		draw := lastDraw(t, alice)
		waitID := intOf(t, draw, wire.KeyWaitID)

		h.act(alice, discard(waitID-1, drawnTile(t, draw)))

		errs := ofEvent(alice.messages(), wire.EventError)
		if len(errs) != 1 || intOf(t, errs[0], wire.KeyWaitID) != waitID-1 {
			t.Fatalf("errors = %v, want one stale action echoing wait %d", errs, waitID-1)
		}
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != 0 {
			t.Error("a stale action reached the engine")
		}
		h.assertSeatLogged(t, "stale game action")
		h.act(alice, discard(waitID, drawnTile(t, draw)))
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got == 0 {
			t.Error("the turn stopped answering its own wait id")
		}
	})
}

func TestGameAction_WhenTheTileIsNotHeld_ShouldClose1008AndSeatAnAIPlayer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(func(timing *session.Timing) { timing.GameStartConfirm = 0 }))
		draw := lastDraw(t, alice)
		hand := ofEvent(bob.messages(), wire.EventRoundStarted)[0]
		bobsTile, _ := hand.Get(wire.KeyMyTiles)
		notHeld, _ := tile.NewTileID(int(bobsTile.(wire.Array)[0].(wire.Int)))

		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), notHeld))
		if code, closed := alice.closeCode(); !closed || code != session.CloseInvalidAction {
			t.Errorf("alice close = %v, %v, want 1008", code, closed)
		}

		control := ofSession(bob.messages(), "seat_control")
		if len(control) != 1 || intOf(t, control[0], wire.KeySeat) != 0 {
			t.Fatalf("bob seat_control = %v, want seat 0 handed to an AI player", control)
		}

		sleep(time.Second)
		if got := len(ofEvent(bob.messages(), wire.EventDiscard)); got != 1 {
			t.Errorf("discards bob saw = %d, want the AI player's for seat 0", got)
		}
	})
}

func TestReconnect_WhenEveryoneLeftAtARoundsEnd_ShouldReturnToTheNextRound(t *testing.T) {
	for _, tc := range []struct {
		name    string
		options []option
	}{
		{name: "during the open pause"},
		{name: "while the round's end is held", options: []option{withDiscardHold(2 * time.Second)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				seed := seedSeating(t, 0, 1, 2)
				h := newHarness(t, append([]option{
					withSeed(seed), withWalls(doubleRonWall(t), shuffledWall(seed, 1)), withTiming(noStartPause),
				}, tc.options...)...)
				conns := h.start("Alice", "Bob", "Carol")
				discardDrawn(t, h, conns[0])
				for _, caller := range conns[1:] {
					h.act(caller, answer(intOf(t, callPrompt(t, caller), wire.KeyWaitID), play.RonAction()))
				}

				for _, conn := range conns {
					h.m.Disconnect(conn, session.DropClientClosed)
				}
				sleep(time.Second)
				back := h.reconnect("ticket-Alice")

				snapshot := reconnected(t, back)
				if got := intOf(t, snapshot, wire.KeyRoundNumber); got != 1 {
					t.Errorf("round number alice returned to = %d, want the next round 1", got)
				}

				sleep(10 * time.Second)
				discardDrawn(t, h, back)
				if errs := ofEvent(back.messages(), wire.EventError); len(errs) != 0 {
					t.Errorf("alice's first turn back was refused: %v", errs)
				}
			})
		})
	}
}
