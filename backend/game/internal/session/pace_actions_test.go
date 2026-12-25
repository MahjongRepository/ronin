package session_test

import (
	"errors"
	"io/fs"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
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

func TestDisconnect_WhenTheLastConnectedParticipantLeaves_ShouldAbandonTheGameAndDiscardItsReplay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t)

		h.m.Disconnect(alice, session.DropClientClosed)
		synctest.Wait()
		if got := len(ofSession(bob.messages(), "seat_control")); got != 1 {
			t.Errorf("bob got %d seat_control, want 1", got)
		}

		h.m.Disconnect(bob, session.DropClientClosed)
		synctest.Wait()
		if got := h.m.GameCounts(); got != (session.GameCounts{}) {
			t.Errorf("GameCounts = %+v, want none", got)
		}
		if reason, _ := h.playedGame(t); reason.String != "abandoned" {
			t.Errorf("end_reason = %q, want abandoned", reason.String)
		}

		_, err := replayfile.New(h.replayDir).Read(testGameID)
		if !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Replays.Read error = %v, want no replay stored", err)
		}
	})
}
