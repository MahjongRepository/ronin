package session_test

import (
	"testing"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type stoppedClock struct{}

func (stoppedClock) Now() time.Time {
	return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
}

func (stoppedClock) AfterFunc(time.Duration, func()) func() bool {
	return func() bool { return true }
}

func withStoppedClock() option {
	return func(c *session.Config) { c.Clock = stoppedClock{} }
}

func TestSettle_WhenTheLastJoinStartsTheGame_ShouldReturnOnceTheDealWasSent(t *testing.T) {
	h := newHarness(t, withStoppedClock())
	h.create("Alice")
	conn := h.connect()

	h.m.Join(conn, "ticket-Alice", noClaim)
	h.m.Settle()
	if got := ofEvent(conn.messages(), wire.EventRoundStarted); len(got) != 1 {
		t.Errorf("round starts sent before Settle returned = %d, want 1", len(got))
	}
}

func TestSettle_WhenTheLastParticipantLeaves_ShouldReturnOnceTheFinalizerRecordedTheEnd(t *testing.T) {
	h := newHarness(t, withStoppedClock())
	h.create("Alice")
	conn := h.connect()
	h.m.Join(conn, "ticket-Alice", noClaim)
	h.m.Settle()
	if !h.hasPlayedGame(t) {
		t.Fatal("the started solo game wrote no start row")
	}

	h.m.Disconnect(conn, session.DropClientClosed)
	h.m.Settle()
	if h.hasPlayedGame(t) {
		t.Error("the solo game's row was still there when Settle returned, want it discarded")
	}
}
