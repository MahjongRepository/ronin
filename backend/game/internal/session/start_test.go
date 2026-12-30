package session_test

import (
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func twoHumans(t *testing.T, options ...option) (h *harness, alice, bob *fakeConn) {
	t.Helper()
	seed := seedSeating(t, 0, 1)
	h = newHarness(t, append([]option{withSeed(seed), withWalls(shuffledWall(seed, 0))}, options...)...)
	conns := h.start("Alice", "Bob")
	return h, conns[0], conns[1]
}

func TestSeatPlayers_WhenSeatingFixed_ShouldSeatThePlayersInWindOrderFromTheFirstDealer(t *testing.T) {
	seed, err := engine.ParseSeed(strings.Repeat("ee", engine.SeedBytes))
	if err != nil {
		t.Fatalf("ParseSeed error = %v", err)
	}
	if dealer, _, _ := engine.FirstDealer(seed, play.RulesetRonin4P); dealer.Index() != 3 {
		t.Fatalf("seed's first dealer = %d, want 3", dealer.Index())
	}

	roster, seats, _ := session.SeatPlayers("game-fixed", []string{"Alice", "Bob", "Charlie", "Dave"}, nil, seed, session.Seating{IsFixed: true}, play.RulesetRonin4P)

	seat := slices.Collect(tile.FourPlayer.Seats())
	if want := []tile.Seat{seat[3], seat[0], seat[1], seat[2]}; !slices.Equal(seats, want) {
		t.Errorf("SeatPlayers seats = %v, want %v", seats, want)
	}
	if want := [tile.MaxSeats]string{"Bob", "Charlie", "Dave", "Alice"}; roster.Names != want || roster.AI != [tile.MaxSeats]bool{} {
		t.Errorf("SeatPlayers roster = %v %v, want %v and no AI seat", roster.Names, roster.AI, want)
	}
}

func assertHintsOn(t *testing.T, message wire.Map) {
	t.Helper()

	raw, _ := message.Get(wire.KeyGameOptions)
	options, ok := raw.(wire.Map)
	if !ok {
		t.Fatalf("game options = %v, want a map", raw)
	}
	if hints, _ := options.Get(wire.KeyHints); hints != wire.Bool(true) {
		t.Errorf("hints = %v, want true", hints)
	}
}

func TestGameStartConfirm_WhenEveryPlayerConfirms_ShouldSendTheDealersDrawAtOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t)

		h.confirm(alice)
		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 0 {
			t.Fatalf("the dealer drew with %d draws before every seat confirmed", got)
		}

		h.confirm(bob)

		draws := ofEvent(alice.messages(), wire.EventDraw)
		if len(draws) != 1 {
			t.Fatalf("the dealer got %d draws, want 1", len(draws))
		}
		if got := intOf(t, draws[0], wire.KeyWaitID); got != 2 {
			t.Errorf("draw wait id = %d, want 2", got)
		}
		if got, _ := draws[0].Get(wire.KeyBankSeconds); got != wire.Int(20) {
			t.Errorf("draw bank = %v, want whole 20", got)
		}
		if got := len(ofEvent(bob.messages(), wire.EventDrawNotice)); got != 1 {
			t.Errorf("bob got %d draw notices, want 1", got)
		}
	})
}

func TestGameStartConfirm_WhenItsTimeoutFires_ShouldConfirmForTheSeatsLeftAndDraw(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, _ := twoHumans(t)
		h.confirm(alice)

		sleep(10*time.Second - time.Millisecond)
		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 0 {
			t.Fatalf("the dealer drew before the confirmation timed out")
		}

		sleep(time.Millisecond)
		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 1 {
			t.Errorf("the dealer got %d draws after the timeout, want 1", got)
		}
		if got := h.m.Stats().RoundAdvanceTimeouts; got != 1 {
			t.Errorf("RoundAdvanceTimeouts = %d, want 1", got)
		}
	})
}

func TestGameStartConfirm_WhenItsTimeoutIsZero_ShouldDrawRightAfterTheDeal(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, alice, _ := twoHumans(t, withTiming(func(timing *session.Timing) { timing.GameStartConfirm = 0 }))

		messages := alice.messages()
		dealt := ofEvent(messages, wire.EventRoundStarted)
		if _, stamped := dealt[0].Get(wire.KeyWaitID); stamped {
			t.Error("the deal opens a confirmation with no start pause")
		}

		draws := ofEvent(messages, wire.EventDraw)
		if len(draws) != 1 || intOf(t, draws[0], wire.KeyWaitID) != 1 {
			t.Errorf("draws = %v, want one opening wait 1", draws)
		}
	})
}

func TestConfirmRound_WhenTheSeatConfirmedOrEchoesAnOldID_ShouldAnswerStaleAction(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t)

		h.confirm(alice)
		h.confirm(alice)
		h.act(bob, confirmRound(0))

		for _, tc := range []struct {
			conn   *fakeConn
			waitID int
		}{
			{conn: alice, waitID: 1},
			{conn: bob, waitID: 0},
		} {
			errs := ofEvent(tc.conn.messages(), wire.EventError)
			if len(errs) != 1 {
				t.Fatalf("%s got %d errors, want 1", tc.conn.id, len(errs))
			}
			if got, _ := errs[0].Get(wire.KeyGameErrorCode); got != wire.Str("stale_action") {
				t.Errorf("%s error code = %v, want stale_action", tc.conn.id, got)
			}
			if got := intOf(t, errs[0], wire.KeyWaitID); got != tc.waitID {
				t.Errorf("%s error wait id = %d, want %d", tc.conn.id, got, tc.waitID)
			}
		}
		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 0 {
			t.Error("a stale confirmation ended the start pause")
		}
	})
}

func confirmRound(waitID int) messaging.GameActionMessage {
	return messaging.GameActionMessage{Action: messaging.GameActionConfirmRound, WaitID: waitID}
}

func TestJoin_WhenAnActionFollowsOnTheSameConnection_ShouldReturnOnlyOnceTheBindRan(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.create("Alice", "Bob")
		alice := h.connectHeld()

		joined := make(chan struct{})
		go func() {
			h.m.Join(alice, "ticket-Alice", noClaim)
			close(joined)
		}()
		synctest.Wait()
		select {
		case <-joined:
			t.Error("Join returned while its step was still sending game_joined")
		default:
		}

		close(alice.release)
		<-joined
		h.m.Act(alice, messaging.GameActionMessage{Action: messaging.GameActionConfirmRound})
		synctest.Wait()

		errs := ofSession(alice.messages(), "session_error")
		if len(errs) != 1 {
			t.Fatalf("Alice got %d session errors, want 1", len(errs))
		}
		if got, _ := errs[0].Get(wire.KeySessionErrorCode); got != wire.Str(messaging.SessionGameNotStarted) {
			t.Errorf("Alice's pipelined action was answered %v, want %s", got, messaging.SessionGameNotStarted)
		}
	})
}

func TestGameStart_WhenTheGameIsRanked_ShouldTellEveryoneTheRanksAndEachAccountOnlyItsOwnStake(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.createHumanPlayers(t, "user-Alice", "user-Bob")
		_, err := h.openDB(t).ExecContext(t.Context(), "INSERT INTO player_ranks (user_id, seats, rank, total, lasts_in_a_row, "+
			"solo_games, solo_places, people_games, people_places) VALUES ('user-Alice', 4, '1d', 550, 0, 0, 0, 0, 0)")
		if err != nil {
			t.Fatal(err)
		}

		err = h.m.CreatePendingGame(testGameID, specs("Alice", "Bob", "Guest"), easyBots(1), session.SeatingShuffled,
			play.RulesetRonin4P, session.GameSettings{Ranked: true})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}

		outcome := func(rank string, total int, change ...string) wire.Value {
			m := wire.Map{{Key: wire.KeyRank, Value: wire.Str(rank)}, {Key: wire.KeyRankTotal, Value: wire.Int(total)}}
			for _, c := range change {
				m = append(m, wire.Field{Key: wire.KeyRankChange, Value: wire.Str(c)})
			}

			return m
		}

		wantOwn := map[string]wire.Map{
			"Alice": {
				{Key: wire.KeyRankTotal, Value: wire.Int(550)},
				{Key: wire.KeyRankOutcomes, Value: wire.Array{
					outcome("2d", 750, "up"), outcome("1d", 650), outcome("1d", 550), outcome("1d", 450),
				}},
			},
			"Bob": {
				{Key: wire.KeyRankTotal, Value: wire.Int(0)},
				{Key: wire.KeyRankOutcomes, Value: wire.Array{
					outcome("1k", 200, "up"), outcome("1k", 100, "up"), outcome("2k", 50), outcome("2k", 0),
				}},
			},
			"Guest": {{Key: wire.KeyRankedAsGuest, Value: wire.Bool(true)}},
		}

		conns := map[string]*fakeConn{}
		for _, name := range []string{"Alice", "Bob", "Guest"} {
			conns[name] = h.join(name)
		}

		bot := wire.Map{{Key: wire.KeyBotLevel, Value: wire.Str("easy")}}
		wantSeats := wire.Array{bot, bot, bot, bot}
		for name, rank := range map[string]string{"Alice": "1d", "Bob": "2k", "Guest": "2k"} {
			started := ofEvent(conns[name].messages(), wire.EventGameStarted)[0]
			wantSeats[intOf(t, started, wire.KeySeat)] = wire.Map{{Key: wire.KeyRank, Value: wire.Str(rank)}}
		}

		for name, own := range wantOwn {
			want := wire.Map{
				{Key: wire.KeyHints, Value: wire.Bool(true)},
				{Key: wire.KeyRanked, Value: append(wire.Map{{Key: wire.KeyRankedSeats, Value: wantSeats}}, own...)},
			}
			started, _ := ofEvent(conns[name].messages(), wire.EventGameStarted)[0].Get(wire.KeyGameOptions)
			if diff := cmp.Diff(wire.Value(want), started); diff != "" {
				t.Errorf("%s's options at the start differ (-want +got):\n%s", name, diff)
			}

			returned, _ := reconnected(t, h.reconnect("ticket-"+name)).Get(wire.KeyGameOptions)
			if diff := cmp.Diff(wire.Value(want), returned); diff != "" {
				t.Errorf("%s's options on a reconnect differ (-want +got):\n%s", name, diff)
			}
		}
	})
}
