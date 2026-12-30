package session_test

import (
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestOutage_WhenItTakesEveryPlayer_ShouldFreezeTheTableUntilAllAreBackEvenOverARestart(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		names := []string{"Alice", "Bob", "Carol", "Dave"}
		h, conns := fourSeatsWithoutCalls(t, names...)
		for _, conn := range conns {
			sleep(10 * time.Second)
			h.m.Disconnect(conn, session.DropPingTimeout)
		}
		synctest.Wait()

		_, frozen := h.countLiveRows(t)
		sleep(session.DefaultReturnWait - time.Minute)
		if _, steps := h.countLiveRows(t); steps != frozen {
			t.Errorf("%d steps after 9 minutes without players, want the %d at the freeze", steps, frozen)
		}

		for _, table := range []*harness{h.crash(), h} {
			back := make([]*fakeConn, 0, len(names))
			for i, name := range names {
				back = append(back, table.reconnect("ticket-"+name))
				if waits := returnWaitOf(t, back[0]) != nil; waits != (i < len(names)-1) {
					t.Errorf("the table waits = %t with %d of 4 players back, want it to until the last", waits, i+1)
				}
			}

			awaited := back[len(back)-1]
			if got := bankOf(t, lastOpening(t, awaited)); got != wire.Int(session.DefaultTiming().InitialBank/time.Second) {
				t.Errorf("dave's bank after the outage = %v, want it whole", got)
			}

			table.act(awaited, defaultAnswer(t, lastOpening(t, awaited)))
			for i, conn := range back {
				if got := len(ofEvent(conn.messages(), wire.EventDiscard)); got != 1 {
					t.Errorf("%s saw %d discards after dave's move, want 1", names[i], got)
				}
			}
		}

		sleep(4 * time.Hour)
		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}
		if got := len(ofEvent(h.replay(t), wire.EventGameEnd)); got != 1 {
			t.Errorf("the replay holds %d game ends, want 1", got)
		}
	})
}

func bankOf(t *testing.T, opening wire.Map) wire.Value {
	t.Helper()
	bank, ok := opening.Get(wire.KeyBankSeconds)
	if !ok {
		t.Fatalf("%v names no bank", opening)
	}

	return bank
}

func TestOutage_ShouldWaitOnlyWhenTheNetworkTookTheLastPlayerAndAnotherWithinAMinuteAndNeverPastTheReturnWait(t *testing.T) {
	const alicesGap = 30 * time.Second
	for name, tc := range map[string]struct {
		alice, bob session.DropReason
		gap        time.Duration
		waits      bool
	}{
		"both lost":                    {alice: session.DropNetworkError, bob: session.DropPingTimeout, gap: alicesGap, waits: true},
		"both lost, but far apart":     {alice: session.DropPingTimeout, bob: session.DropPingTimeout, gap: 2 * time.Minute},
		"lost, then the last one left": {alice: session.DropPingTimeout, bob: session.DropClientClosed, gap: alicesGap},
		"left, then the last one lost": {alice: session.DropClientClosed, bob: session.DropPingTimeout, gap: alicesGap},
		"both left":                    {alice: session.DropClientClosed, bob: session.DropClientClosed, gap: alicesGap},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h, conns := fourSeatsWithoutCalls(t, "Alice", "Bob")
				h.m.Disconnect(conns[0], tc.alice)
				sleep(tc.gap)
				if reason, _ := h.playedGame(t); reason.Valid {
					t.Fatalf("the game ended as %q with bob at the table", reason.String)
				}

				h.m.Disconnect(conns[1], tc.bob)
				synctest.Wait()
				if reason, _ := h.playedGame(t); reason.Valid == tc.waits {
					t.Fatalf("end_reason once both are away = %q, want the table to wait = %t", reason.String, tc.waits)
				}

				sleep(session.DefaultReturnWait)
				if reason, _ := h.playedGame(t); reason.String != "abandoned" {
					t.Errorf("end_reason after the return wait = %q, want abandoned", reason.String)
				}
			})
		})
	}
}

func TestOutage_WhenItComesInAHeldDiscardOrARoundEndsPause_ShouldGoOnFromThere(t *testing.T) {
	names := []string{"Alice", "Bob", "Carol", "Dave"}
	comeBackAfter := func(h *harness, conns []*fakeConn) []*fakeConn {
		for _, conn := range conns {
			h.m.Disconnect(conn, session.DropNetworkError)
		}
		sleep(time.Minute)

		back := make([]*fakeConn, 0, len(names))
		for _, name := range names {
			back = append(back, h.reconnect("ticket-"+name))
		}

		return back
	}

	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1, 2, 3)
		held := newHarness(t, withSeed(seed), withWalls(wallWithoutCalls(t)), withTiming(noWaits), withDiscardHold(time.Second), withSaving)
		conns := held.start(names...)
		discardDrawn(t, held, conns[0])
		if got := len(ofEvent(conns[1].messages(), wire.EventDraw)); got != 0 {
			t.Fatalf("bob got %d draws, want the discard held", got)
		}

		back := comeBackAfter(held, conns)
		held.act(back[1], defaultAnswer(t, lastOpening(t, back[1])))
		if got := len(ofEvent(back[0].messages(), wire.EventDiscard)); got != 1 {
			t.Errorf("alice saw %d discards once back, want bob's", got)
		}

		paused := newHarness(t, withSeed(seed), withWalls(doubleRonWall(t), shuffledWall(seed, 1)), withTiming(noWaits), withSaving)
		conns = paused.start(names...)
		discardDrawn(t, paused, conns[0])
		for _, winner := range conns[1:3] {
			paused.act(winner, answer(intOf(t, callPrompt(t, winner), wire.KeyWaitID), play.RonAction()))
		}

		bob := comeBackAfter(paused, conns)[1]
		if deals, draws := len(ofEvent(bob.messages(), wire.EventRoundStarted)), len(ofEvent(bob.messages(), wire.EventDraw)); deals != 1 || draws != 1 {
			t.Errorf("bob, the next dealer, got %d deals and %d draws, want one of each", deals, draws)
		}
	})
}

func TestOutage_ShouldEndTheOpenLiveViewsAndShowNothingUntilTheTableGoesOn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, conns := fourSeatsWithoutCalls(t, "Alice", "Bob")
		h.act(conns[0], defaultAnswer(t, lastOpening(t, conns[0])))
		before := h.spectate(t, 0)
		for _, conn := range conns {
			h.m.Disconnect(conn, session.DropNetworkError)
		}
		sleep(20 * time.Second)

		select {
		case found := <-before.found:
			if found {
				t.Error("Observe from before the outage = true, want false")
			}
		default:
			t.Error("Observe from before the outage goes on, want it ended")
		}

		watching := h.spectate(t, 0)
		sleep(session.DefaultReturnWait - time.Minute)
		h.reconnect("ticket-Alice")
		h.reconnect("ticket-Bob")
		sleep(session.DefaultObserveDelay - time.Millisecond)
		if got := slices.Concat(before.take().Records, watching.take().Records); len(got) != 0 {
			t.Errorf("%d bytes of records shown before the delay passed, want none", len(got))
		}

		sleep(time.Millisecond)
		if got := eventTypes(recordsOf(t, watching.take())); !slices.Contains(got, wire.EventDiscard) {
			t.Errorf("shown once the delay passed = %v, want alice's discard too", got)
		}
	})
}

func TestOutage_WhenTheGameIsNotSaved_ShouldEndIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		for _, conn := range h.start("Alice", "Bob", "Carol", "Dave") {
			h.m.Disconnect(conn, session.DropNetworkError)
		}
		synctest.Wait()

		if reason, _ := h.playedGame(t); reason.String != "abandoned" {
			t.Errorf("end_reason = %q, want abandoned", reason.String)
		}
	})
}

func TestOutage_WhenItComesAsTheServerStops_ShouldKeepTheGameForTheNextStart(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, conns := fourSeatsWithoutCalls(t, "Alice", "Bob")
		h.m.Disconnect(conns[0], session.DropNetworkError)
		h.m.Disconnect(conns[1], session.DropNetworkError)
		h.m.KeepSavedGames()
		err := h.m.Shutdown(t.Context())
		if err != nil {
			t.Fatalf("Shutdown error = %v", err)
		}

		if reason, _ := h.playedGame(t); reason.Valid {
			t.Errorf("end_reason after the stop = %q, want the game open", reason.String)
		}
		h.crash()
	})
}

func TestOutage_WhenAPageOpensWhileTheTableIsReloaded_ShouldBeSentToReconnect(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, conns := fourSeatsWithoutCalls(t, "Alice", "Bob")
		h.m.Disconnect(conns[0], session.DropNetworkError)
		opened := h.connect()
		h.m.Disconnect(conns[1], session.DropNetworkError)
		h.m.Join(opened, "ticket-Alice", noClaim)
		synctest.Wait()

		if got := sessionErrorCode(t, opened); got != wire.Str(messaging.SessionJoinGameAlreadyStarted) {
			t.Errorf("session error of a page opened during the reload = %v, want %s", got, messaging.SessionJoinGameAlreadyStarted)
		}
	})
}
