package session_test

import (
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func noStartPause(timing *session.Timing) {
	timing.GameStartConfirm = 0
}

func (h *harness) reconnect(ticket string) *fakeConn {
	conn := h.connect()
	h.m.Reconnect(conn, ticket, noClaim)
	synctest.Wait()
	return conn
}

func (h *harness) reconnectAliceClaiming(id string, version int) *fakeConn {
	conn := h.connect()
	h.m.Reconnect(conn, "ticket-Alice", play.Some(messaging.Claim{ID: id, SeatVersion: version}))
	synctest.Wait()
	return conn
}

func reconnected(t *testing.T, conn *fakeConn) wire.Map {
	t.Helper()
	snapshots := ofSession(conn.messages(), "game_reconnected")
	if len(snapshots) != 1 {
		t.Fatalf("%s got %d game_reconnected, want 1", conn.id, len(snapshots))
	}

	return snapshots[0]
}

func wallHashOf(t *testing.T, m wire.Map) wire.Value {
	t.Helper()
	hash, ok := m.Get(wire.KeyWallHash)
	if !ok {
		t.Fatalf("message holds no wall hash: %v", m)
	}

	return hash
}

func sleepUntilDealt(t *testing.T, conn *fakeConn, deals int) {
	t.Helper()
	for range 60 * 60 {
		if len(ofEvent(conn.messages(), wire.EventRoundStarted)) >= deals {
			return
		}

		sleep(time.Second)
	}

	t.Fatalf("%s got no deal %d within an hour", conn.id, deals)
}

func sessionErrorCode(t *testing.T, conn *fakeConn) wire.Value {
	t.Helper()
	errs := ofSession(conn.messages(), "session_error")
	if len(errs) != 1 {
		t.Fatalf("%s got %d session errors, want 1", conn.id, len(errs))
	}

	code, _ := errs[0].Get(wire.KeySessionErrorCode)
	return code
}

func TestReconnect_WhenTheSeatLeftDuringItsTurn_ShouldTakeItBackOnItsOriginalDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))
		leftWaitID := intOf(t, lastDraw(t, alice), wire.KeyWaitID)

		sleep(15 * time.Second)
		h.m.Disconnect(alice, session.DropClientClosed)
		synctest.Wait()
		sleep(500 * time.Millisecond)
		back := h.reconnect("ticket-Alice")

		control := ofSession(bob.messages(), "seat_control")
		if len(control) != 2 {
			t.Fatalf("bob got %d seat_control, want the leave and the return", len(control))
		}
		if _, standIn := control[1].Get(wire.KeySeatControlReason); standIn {
			t.Errorf("bob's second seat_control = %v, want the seat back with its participant", control[1])
		}
		if got := intOf(t, reconnected(t, back), wire.KeyWaitID); got != leftWaitID+1 {
			t.Errorf("game_reconnected wait id = %d, want a new decision %d", got, leftWaitID+1)
		}

		opening := lastOpening(t, back)
		if got := intOf(t, opening, wire.KeyWaitID); got != leftWaitID+1 {
			t.Errorf("re-sent draw wait id = %d, want %d", got, leftWaitID+1)
		}
		if got, _ := opening.Get(wire.KeyBankSeconds); got != wire.Int(20) {
			t.Errorf("re-sent draw bank = %v, want the 20 not yet charged", got)
		}
		if got, _ := opening.Get(wire.KeyWaitElapsed); got != wire.Float(15.5) {
			t.Errorf("re-sent draw elapsed = %v, want 15.5 s counted from the turn's start", got)
		}

		sleep(time.Second)
		if got := len(ofEvent(bob.messages(), wire.EventDiscard)); got != 0 {
			t.Fatalf("the AI player discarded %d times after the seat was taken back", got)
		}

		sleep(13500*time.Millisecond + timeoutAllowance - time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 0 {
			t.Fatalf("the turn timed out before its original deadline")
		}

		sleep(time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 1 {
			t.Errorf("TurnTimeouts = %d, want the turn timed out at its original 30 s", got)
		}
		if got := h.m.Stats().Reconnects; got != 1 {
			t.Errorf("Reconnects = %d, want 1", got)
		}
		h.assertConnectionLogged(t, "player reconnected", back)
		h.assertConnectionLogged(t, "player left game", alice)
	})
}

func TestReconnect_WhenTheAIPlayedTheTurnTheSeatLeft_ShouldShowTheBankChargedOnlyUntilTheSeatLeft(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))

		sleep(15 * time.Second)
		h.m.Disconnect(alice, session.DropClientClosed)
		synctest.Wait()
		sleep(time.Second)
		if got := len(ofEvent(bob.messages(), wire.EventDiscard)); got != 1 {
			t.Fatalf("bob saw %d discards, want the AI player's one for the absent seat", got)
		}

		back := h.reconnect("ticket-Alice")

		snapshot := reconnected(t, back)
		assertHintsOn(t, snapshot)

		settings, _ := snapshot.Get(wire.KeyTimerSettings)
		timer, ok := settings.(wire.Map)
		if !ok {
			t.Fatalf("game_reconnected timer settings = %v, want a map", settings)
		}
		if got, _ := timer.Get(wire.KeyBankSeconds); got != wire.Float(15) {
			t.Errorf("bank = %v, want the 15 left after the 5 s of overtime before the seat left", got)
		}
		if line := logLineWith(h.logs.String(), "away_ms=1000"); !strings.Contains(line, "player reconnected") ||
			!strings.Contains(line, "moves_made=1 calls_passed=0") {
			t.Errorf("return line = %q, want the second away and the move made", line)
		}
	})
}

func TestReconnect_WhenAnOlderOrNoClaimRetriesAfterANewerOneTookTheSeat_ShouldFenceItOffAndKeepTheNewerOne(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, _, _ := twoHumans(t, withTiming(noStartPause))
		laptop := h.reconnectAliceClaiming("laptop", 0)
		phone := h.reconnectAliceClaiming("phone", 1)
		staleLaptop := h.reconnectAliceClaiming("laptop", 0)
		unclaimed := h.reconnect("ticket-Alice")
		_, phoneClosedByStale := phone.closeCode()
		phoneRetry := h.reconnectAliceClaiming("phone", 1)

		if code, closed := laptop.closeCode(); !closed || code != session.CloseReplaced {
			t.Errorf("laptop close = %v, %v, want 4002 once the phone claimed the seat", code, closed)
		}
		if code, closed := staleLaptop.closeCode(); !closed || code != session.CloseReplaced {
			t.Errorf("stale laptop retry close = %v, %v, want 4002", code, closed)
		}
		if got := len(ofSession(staleLaptop.messages(), "game_reconnected")); got != 0 {
			t.Errorf("stale laptop retry got %d game_reconnected, want none", got)
		}
		if code, closed := unclaimed.closeCode(); !closed || code != session.CloseReplaced {
			t.Errorf("unclaimed retry close = %v, %v, want 4002 once a claim owns the seat", code, closed)
		}
		if phoneClosedByStale {
			t.Error("a stale or unclaimed retry closed the phone, want the phone kept")
		}
		reconnected(t, phoneRetry)
		if want := []string{"other_client", "other_client", "same_client"}; !slices.Equal(h.takeoversLogged("claimant"), want) {
			t.Errorf("takeovers logged by %v, want one line each by %v", h.takeoversLogged("claimant"), want)
		}
		if playing, _ := h.m.PlayingGame("user-Alice"); playing.SeatVersion != 2 {
			t.Errorf("seat version = %d, want 2 after two claims took the seat", playing.SeatVersion)
		}
	})
}

func TestReconnect_WhenASocketItsClientGaveUpClaimsLate_ShouldFenceItOffEvenOnceTheNewerSocketLeft(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, _, _ := twoHumans(t, withTiming(noStartPause))
		h.reconnectAliceClaiming("phone", 0)
		givenUp, givenUpToo, lobbyEntry := h.connect(), h.connect(), h.connect()
		current := h.reconnectAliceClaiming("phone", 0)
		claimOn := func(conn *fakeConn, id string, version int) {
			h.m.Reconnect(conn, "ticket-Alice", play.Some(messaging.Claim{ID: id, SeatVersion: version}))
			synctest.Wait()
		}

		claimOn(givenUp, "phone", 0)
		if _, closed := current.closeCode(); closed {
			t.Error("the late claim closed the newer socket, want it kept")
		}

		h.m.Disconnect(current, session.DropNetworkError)
		synctest.Wait()
		claimOn(givenUpToo, "phone", 0)
		for _, late := range []*fakeConn{givenUp, givenUpToo} {
			if code, closed := late.closeCode(); !closed || code != session.CloseReplaced {
				t.Errorf("%s, given up, close = %v, %v, want 4002, the newer socket gone or not", late.id, code, closed)
			}
		}

		claimOn(lobbyEntry, "laptop", 1)
		reconnected(t, lobbyEntry)
	})
}

func TestReconnect_WhenTheTurnTimedOutOnADeadSocket_ShouldLogTheMoveMadeSinceThePlayerLastActedOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, _ := twoHumans(t, withTiming(noStartPause))
		alice.silence = 12 * time.Second
		sleep(31 * time.Second)

		h.reconnect("ticket-Alice")
		h.reconnect("ticket-Alice")

		if got, want := h.takeoversLogged("moves_made"), []string{"1", "0"}; !slices.Equal(got, want) {
			t.Errorf("moves made as logged on each return = %v, want %v", got, want)
		}
		if got, want := h.takeoversLogged("silent_ms"), []string{"12000", "0"}; !slices.Equal(got, want) {
			t.Errorf("silence of each replaced connection = %v, want %v", got, want)
		}
	})
}

func TestReconnect_WhenTheParticipantIsStillConnected_ShouldReplaceItsConnectionAndKeepTheWaitRunning(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))
		waitID := intOf(t, lastDraw(t, alice), wire.KeyWaitID)

		sleep(3 * time.Second)
		second := h.reconnect("ticket-Alice")

		if code, closed := alice.closeCode(); !closed || code != session.CloseReplaced {
			t.Errorf("first connection close = %v, %v, want 4002", code, closed)
		}
		if got := len(ofSession(bob.messages(), "seat_control")); got != 0 {
			t.Errorf("bob got %d seat_control for a seat that never changed hands", got)
		}

		opening := lastOpening(t, second)
		if got := intOf(t, opening, wire.KeyWaitID); got != waitID {
			t.Errorf("re-sent draw wait id = %d, want the open decision %d", got, waitID)
		}
		if got, _ := opening.Get(wire.KeyWaitElapsed); got != wire.Float(3) {
			t.Errorf("re-sent draw elapsed = %v, want 3 s", got)
		}

		sleep(27*time.Second + timeoutAllowance - time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 0 {
			t.Fatalf("the turn timed out before its first deadline")
		}

		sleep(time.Millisecond)
		stats := h.m.Stats()
		if stats.TurnTimeouts != 1 || stats.Takeovers != 1 || stats.Reconnects != 0 {
			t.Errorf("stats = %+v, want one turn timeout and one takeover, no reconnect", stats)
		}
		h.assertConnectionLogged(t, "connection taken over", second)
	})
}

func TestReconnect_WhenTheStartPauseHoldsTheDealersDraw_ShouldShowTheDealtHandTheOwedConfirmationAndEachRoundsWallHash(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1)
		h, alice, bob := twoHumans(t, withWalls(shuffledWall(seed, 0), shuffledWall(seed, 1)))
		dealt := ofEvent(alice.messages(), wire.EventRoundStarted)[0]

		sleep(4 * time.Second)
		second := h.reconnect("ticket-Alice")

		messages := second.messages()
		if len(messages) != 1 {
			t.Fatalf("second connection got %d messages, want the snapshot alone", len(messages))
		}

		snapshot := reconnected(t, second)
		wantHand, _ := dealt.Get(wire.KeyMyTiles)
		gotHand, _ := snapshot.Get(wire.KeyMyTiles)
		if diff := cmp.Diff(wantHand, gotHand); diff != "" {
			t.Errorf("snapshot hand differs from the deal (-want +got):\n%s", diff)
		}

		for _, tc := range []struct {
			key  wire.Key
			want wire.Value
		}{
			{key: wire.KeyTilesRemaining, want: wire.Int(70)},
			{key: wire.KeyConfirmationOwed, want: wire.Bool(true)},
			{key: wire.KeyWaitElapsed, want: wire.Float(4)},
			{key: wire.KeyRoundAdvanceSeconds, want: wire.Int(10)},
		} {
			if got, _ := snapshot.Get(tc.key); got != tc.want {
				t.Errorf("snapshot %v = %v, want %v", tc.key, got, tc.want)
			}
		}

		h.act(second, confirmRound(intOf(t, snapshot, wire.KeyWaitID)))
		h.confirm(bob)
		if got := len(ofEvent(second.messages(), wire.EventDraw)); got != 1 {
			t.Errorf("the dealer got %d draws after both confirmed, want 1", got)
		}

		sleepUntilDealt(t, bob, 2)
		secondDeal := ofEvent(bob.messages(), wire.EventRoundStarted)[1]
		firstHash, secondHash := wallHashOf(t, dealt), wallHashOf(t, secondDeal)
		inSecondRound := reconnected(t, h.reconnect("ticket-Alice"))
		if got := wallHashOf(t, inSecondRound); got != secondHash || got == firstHash {
			t.Errorf("second round's snapshot wall hash = %v, want its own deal's %v, not the first deal's %v", got, secondHash, firstHash)
		}
	})
}

func TestReconnect_WhenItCannotTakeASeat_ShouldAnswerWhy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSaving)
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		early := h.reconnect("ticket-Bob")
		bob := h.join("Bob")

		stranger := h.reconnect("ticket-Nobody")
		lost := &fakeConn{id: "conn-lost", gameID: "game-0404"}
		h.m.Connect(lost)
		h.m.Reconnect(lost, "ticket-Bob", noClaim)
		h.m.Reconnect(alice, "ticket-Bob", noClaim)
		synctest.Wait()
		h.m.KeepSavedGames()
		duringStop := h.reconnect("ticket-Bob")
		openedDuringStop := h.join("Bob")

		for _, tc := range []struct {
			conn *fakeConn
			want messaging.SessionErrorCode
		}{
			{conn: early, want: messaging.SessionReconnectRetryLater},
			{conn: duringStop, want: messaging.SessionReconnectRetryLater},
			{conn: openedDuringStop, want: messaging.SessionJoinGameAlreadyStarted},
			{conn: stranger, want: messaging.SessionReconnectNoSession},
			{conn: lost, want: messaging.SessionReconnectGameMismatch},
			{conn: alice, want: messaging.SessionReconnectAlreadyActive},
		} {
			if got := sessionErrorCode(t, tc.conn); got != wire.Str(tc.want) {
				t.Errorf("%s session error = %v, want %s", tc.conn.id, got, tc.want)
			}
		}
		if _, closed := bob.closeCode(); closed {
			t.Error("a refused reconnect closed the seat's connection")
		}
		noSession := logLineWith(h.logs.String(), "error_code=reconnect_no_session")
		for _, want := range []string{"level=WARN", "game_id=" + testGameID, "connection_id=" + stranger.id} {
			if !strings.Contains(noSession, " "+want+" ") {
				t.Errorf("reconnect_no_session line %q lacks %s", noSession, want)
			}
		}
		if retry := logLineWith(h.logs.String(), "error_code=reconnect_retry_later"); !strings.Contains(retry, " level=INFO ") {
			t.Errorf("reconnect_retry_later line %q is not at INFO", retry)
		}
	})
}

func TestResync_WhenTheTurnSeatAsks_ShouldResendItsStateAndTellNobodyElse(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))
		waitID := intOf(t, lastDraw(t, alice), wire.KeyWaitID)
		bobBefore := len(bob.messages())

		sleep(4 * time.Second)
		h.m.Resync(alice)
		synctest.Wait()
		if got := intOf(t, reconnected(t, alice), wire.KeyWaitID); got != waitID {
			t.Errorf("game_reconnected wait id = %d, want the open decision %d", got, waitID)
		}

		opening := lastOpening(t, alice)
		if got, _ := opening.Get(wire.KeyWaitElapsed); got != wire.Float(4) || intOf(t, opening, wire.KeyWaitID) != waitID {
			t.Errorf("re-sent draw = %v, want wait %d after 4 s", opening, waitID)
		}
		if got := len(bob.messages()); got != bobBefore {
			t.Errorf("bob got %d messages from alice's resync, want none", got-bobBefore)
		}
		if _, closed := alice.closeCode(); closed || h.m.Stats().Resyncs != 1 {
			t.Errorf("resync closed = %v, Resyncs = %d, want an open connection and one resync",
				closed, h.m.Stats().Resyncs)
		}
	})
}

func TestResync_WhenTheGameIsPendingOrTheConnectionJoinedNone_ShouldAnswerWhy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		stranger := h.connect()

		h.m.Resync(alice)
		h.m.Resync(stranger)
		synctest.Wait()

		for _, tc := range []struct {
			conn *fakeConn
			want messaging.SessionErrorCode
		}{
			{conn: alice, want: messaging.SessionGameNotStarted},
			{conn: stranger, want: messaging.SessionNotInGame},
		} {
			if got := sessionErrorCode(t, tc.conn); got != wire.Str(tc.want) {
				t.Errorf("%s session error = %v, want %s", tc.conn.id, got, tc.want)
			}
		}
	})
}
