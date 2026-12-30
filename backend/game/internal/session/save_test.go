package session_test

import (
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func withSaving(c *session.Config) {
	c.Build = "test-build"
}

func (h *harness) countLiveRows(t *testing.T) (games, steps int) {
	t.Helper()
	err := h.openDB(t).QueryRowContext(t.Context(),
		"SELECT (SELECT COUNT(*) FROM live_games), (SELECT COUNT(*) FROM live_game_steps)").Scan(&games, &steps)
	if err != nil {
		t.Fatalf("count the live rows error = %v", err)
	}

	return games, steps
}

func (h *harness) discardDrawn(t *testing.T, conn *fakeConn) {
	t.Helper()
	draw := lastDraw(t, conn)
	h.act(conn, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
}

func TestSaving_WhenAMoveCannotBeSaved_ShouldShowItDropTheSavedRowsAndPlayOn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause), withSaving)
		h.allowErrs = true
		h.discardDrawn(t, alice)
		h.discardDrawn(t, bob)
		sleep(2 * time.Second)
		if games, steps := h.countLiveRows(t); games != 1 || steps < 5 {
			t.Fatalf("saved %d games and %d steps after a round of turns, want 1 game and a step for each move", games, steps)
		}

		_, err := h.openDB(t).ExecContext(t.Context(),
			"CREATE TRIGGER block_steps BEFORE INSERT ON live_game_steps BEGIN SELECT RAISE(ABORT, 'step blocked'); END")
		if err != nil {
			t.Fatal(err)
		}

		shown := len(ofEvent(bob.messages(), wire.EventDiscard))
		h.discardDrawn(t, alice)
		if got := len(ofEvent(bob.messages(), wire.EventDiscard)); got != shown+1 {
			t.Errorf("bob saw %d discards after the unsaved move, want %d", got, shown+1)
		}
		if games, steps := h.countLiveRows(t); games != 0 || steps != 0 {
			t.Errorf("%d games and %d steps are left of an unsaved game, want none", games, steps)
		}

		h.discardDrawn(t, bob)
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != shown+2 {
			t.Errorf("alice saw %d discards after the next move, want %d", got, shown+2)
		}
		if got := strings.Count(h.logs.String(), "level=ERROR"); got != 1 {
			t.Errorf("logged %d errors, want 1", got)
		}
	})
}
