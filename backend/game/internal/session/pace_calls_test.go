package session_test

import (
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestCallTimers_WhenOneOfTwoCallersPasses_ShouldKeepTheOtherCallersPromptAndDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, seats := threeHumans(t, ronAndPonWall(t))
		alice, bob, carol := seats[0], seats[1], seats[2]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		callPrompt(t, carol)
		ronPrompt := callPrompt(t, bob)

		sleep(5 * time.Second)
		h.act(bob, answer(intOf(t, ronPrompt, wire.KeyWaitID), play.PassAction()))
		if got := len(ofEvent(carol.messages(), wire.EventCallPrompt)); got != 1 {
			t.Errorf("carol got %d call prompts after bob passed, want her first only", got)
		}

		sleep(25*time.Second - time.Millisecond)
		if got := h.m.Stats().MeldTimeouts; got != 0 {
			t.Fatalf("carol timed out before her own deadline")
		}

		sleep(time.Millisecond)
		if got := h.m.Stats().MeldTimeouts; got != 1 {
			t.Errorf("MeldTimeouts at carol's deadline = %d, want 1", got)
		}
		if got := len(ofEvent(bob.messages(), wire.EventDraw)); got != 1 {
			t.Errorf("bob draws after the calls = %d, want 1", got)
		}
	})
}

func TestCallTimers_WhenAPonOutranksAChiWhileARonIsOpen_ShouldKeepTheChiPromptUntilTheRonIsAnswered(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		wall := fixedWall(t, [tile.SeatCount][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p1346s7z"),
			slices.Concat(copies(t, 3, "1357m2468p79s6z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m111z5s"),
		}, copies(t, 3, "5s"))
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wall), withTiming(noWaits))
		conns := h.start("Alice", "Bob", "Carol", "Dave")
		alice, bob, carol, dave := conns[0], conns[1], conns[2], conns[3]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		chiPrompt := callPrompt(t, bob)
		callPrompt(t, dave)

		sleep(5 * time.Second)
		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})

		if got := len(ofSession(bob.messages(), "call_closed")); got != 0 {
			t.Fatalf("call_closed bob got while dave can still ron = %d, want none: it would show dave's ron offer", got)
		}

		for _, conn := range []*fakeConn{alice, bob, dave} {
			if got := len(ofEvent(conn.messages(), wire.EventMeld)); got != 0 {
				t.Errorf("melds %s saw while dave can still ron = %d, want none", conn.id, got)
			}
		}

		h.act(bob, messaging.GameActionMessage{
			Action: messaging.GameActionChi,
			WaitID: intOf(t, chiPrompt, wire.KeyWaitID),
			Play:   play.Some(play.ChiAction([2]tile.TileID{copies(t, 1, "4s")[0], copies(t, 1, "6s")[0]})),
		})
		if got := len(ofEvent(bob.messages(), wire.EventError)); got != 0 {
			t.Errorf("errors for bob's chi on his still open prompt = %d, want none", got)
		}

		sleep(25*time.Second - time.Millisecond)
		if got := h.m.Stats().MeldTimeouts; got != 0 {
			t.Fatalf("dave timed out before his own deadline")
		}

		sleep(time.Millisecond)
		melds := ofEvent(alice.messages(), wire.EventMeld)
		if len(melds) != 1 {
			t.Fatalf("melds alice saw once dave timed out = %d, want 1", len(melds))
		}

		meld, err := wire.UnpackMeld(intOf(t, melds[0], wire.KeyPackedMeld))
		if err != nil || meld.Kind != play.MeldPon || meld.Caller.Index() != 2 {
			t.Errorf("meld alice saw = %+v (%v), want carol's pon over bob's chi", meld, err)
		}
	})
}

func TestCallTimers_WhenBothCallersTimeOutWhileTheOutcomeIsHeld_ShouldCloseEachPromptAtOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(ronAndPonWall(t)), withTiming(noWaits),
			withDiscardHold(40*time.Second))
		conns := h.start("Alice", "Bob", "Carol")
		alice, bob, carol := conns[0], conns[1], conns[2]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		ponWait := intOf(t, callPrompt(t, carol), wire.KeyWaitID)
		callPrompt(t, bob)

		sleep(30 * time.Second)
		for _, conn := range []*fakeConn{bob, carol} {
			if got := len(ofSession(conn.messages(), "call_closed")); got != 1 {
				t.Errorf("call_closed %s got at its timeout = %d, want 1", conn.id, got)
			}
		}
		if got := len(ofEvent(bob.messages(), wire.EventDraw)); got != 0 {
			t.Fatalf("bob draws before the hold ran out = %d, want none", got)
		}

		h.act(carol, answer(ponWait, play.PassAction()))
		if got := len(ofEvent(carol.messages(), wire.EventError)); got != 0 {
			t.Errorf("errors for carol's pass in flight as her call timed out = %d, want none", got)
		}

		sleep(10 * time.Second)
		if got := len(ofEvent(bob.messages(), wire.EventDraw)); got != 1 {
			t.Errorf("bob draws once the hold ran out = %d, want 1", got)
		}
	})
}

func TestCallTimers_WhenBothCallersTimeOutWithNothingHeld_ShouldDropTheirLatePasses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, seats := threeHumans(t, ronAndPonWall(t))
		alice, bob, carol := seats[0], seats[1], seats[2]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		ponWait := intOf(t, callPrompt(t, carol), wire.KeyWaitID)
		ronWait := intOf(t, callPrompt(t, bob), wire.KeyWaitID)

		sleep(30 * time.Second)
		if got := len(ofEvent(bob.messages(), wire.EventDraw)); got != 1 {
			t.Fatalf("bob draws once both calls timed out = %d, want 1", got)
		}

		h.act(carol, answer(ponWait, play.PassAction()))
		h.act(bob, answer(ronWait, play.PassAction()))

		for _, conn := range []*fakeConn{bob, carol} {
			if got := len(ofEvent(conn.messages(), wire.EventError)); got != 0 {
				t.Errorf("errors for %s's pass in flight as its call timed out = %d, want none", conn.id, got)
			}
		}
		if strings.Contains(h.logs.String(), "stale game action") {
			t.Error("a late pass to a timed-out call was logged as a stale game action")
		}
	})
}

func TestCallTimers_WhenTwoClaimsInARowCloseASeatsPrompts_ShouldDropItsInFlightAnswersToBoth(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		wall := fixedWall(t, [tile.SeatCount][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p346s11z"),
			slices.Concat(copies(t, 3, "1357m2468p79s1z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m6661z"),
		}, copies(t, 3, "5s"))
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wall), withTiming(noWaits),
			withDiscardHold(time.Second))
		conns := h.start("Alice", "Bob", "Carol", "Dave")
		alice, bob, carol, dave := conns[0], conns[1], conns[2], conns[3]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		chiWait := intOf(t, callPrompt(t, bob), wire.KeyWaitID)
		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})
		sleep(150 * time.Millisecond)
		h.act(carol, discard(lastWaitID(t, carol), copies(t, 3, "1z")[0]))
		ponWait := lastWaitID(t, bob)
		h.act(dave, answer(lastWaitID(t, dave), play.RonAction()))
		if got := len(ofSession(bob.messages(), "call_closed")); got != 2 {
			t.Fatalf("call_closed bob got = %d, want one per claim that closed his prompt", got)
		}

		h.act(bob, answer(chiWait, play.PassAction()))
		h.act(bob, answer(ponWait, play.PassAction()))
		if got := len(ofEvent(bob.messages(), wire.EventError)); got != 0 {
			t.Errorf("errors for bob's answers in flight to both closed prompts = %d, want none", got)
		}
		if strings.Contains(h.logs.String(), "stale game action") {
			t.Error("bob's superseded answers were logged as stale game actions")
		}
	})
}
