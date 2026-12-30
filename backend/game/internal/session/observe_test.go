package session_test

import (
	"context"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const testObserveDelay = time.Minute

func withTestObserveDelay() option {
	return func(c *session.Config) { c.ObserveDelay = testObserveDelay }
}

type spectator struct {
	found chan bool
	mu    sync.Mutex
	seen  []session.Observation
}

func (s *spectator) show(seen session.Observation) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.seen = append(s.seen, seen)
}

func (h *harness) spectate(t *testing.T, from int) *spectator {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	s := &spectator{found: make(chan bool, 1)}
	go func() { s.found <- h.m.Observe(ctx, testGameID, from, s.show) }()
	synctest.Wait()

	return s
}

func (s *spectator) take() session.Observation {
	synctest.Wait()
	s.mu.Lock()
	defer s.mu.Unlock()

	var taken session.Observation
	for _, seen := range s.seen {
		seen.Records = slices.Concat(taken.Records, seen.Records)
		seen.Stickers = slices.Concat(taken.Stickers, seen.Stickers)
		taken = seen
	}

	s.seen = nil
	return taken
}

func discardDrawn(t *testing.T, h *harness, conn *fakeConn) {
	t.Helper()
	draw := lastDraw(t, conn)
	h.act(conn, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
}

func playOut(t *testing.T, conn *fakeConn) {
	t.Helper()
	for range 3 * 60 * 60 {
		if _, closed := conn.closeCode(); closed {
			return
		}

		sleep(time.Second)
	}

	t.Fatalf("the game did not end within 3 hours")
}

func recordsOf(t *testing.T, seen session.Observation) []wire.Map {
	t.Helper()
	if len(seen.Records) == 0 {
		return nil
	}

	records, err := wire.DecodeRecords(seen.Records)
	if err != nil {
		t.Fatalf("DecodeRecords error = %v", err)
	}

	return records
}

func eventTypes(records []wire.Map) []wire.EventType {
	kinds := make([]wire.EventType, 0, len(records))
	for _, record := range records {
		typ, _ := eventType(record)
		kinds = append(kinds, typ)
	}

	return kinds
}

func TestObserve_WhenTheGameIsDelayed_ShouldShowEachRecordOnceItIsOldEnough(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits), withTestObserveDelay())
		watching := h.spectate(t, 0)
		if before := watching.take(); len(before.Records) != 0 || before.Ended || before.AvailableIn != testObserveDelay {
			t.Fatalf("shown on arrival = %+v, want no records and the whole delay left", before)
		}

		sleep(5 * time.Second)
		discardDrawn(t, h, alice)
		sleep(testObserveDelay - 5*time.Second - time.Millisecond)
		if early := watching.take(); len(early.Records) != 0 {
			t.Fatalf("records shown before the delay passed = %v, want none", eventTypes(recordsOf(t, early)))
		}

		sleep(time.Millisecond)
		started := watching.take()
		startRecords := recordsOf(t, started)
		wantStart := []wire.EventType{wire.EventGameStarted, wire.EventRoundStarted, wire.EventDraw}
		if diff := cmp.Diff(wantStart, eventTypes(startRecords)); diff != "" {
			t.Fatalf("records once the start is old enough differ (-want +got):\n%s", diff)
		}
		for _, record := range startRecords {
			for _, secret := range []wire.Key{wire.KeySeed, wire.KeyWall, wire.KeyWallSalt} {
				if _, shown := record.Get(secret); shown {
					t.Errorf("an observed record holds %v: %v", secret, record)
				}
			}
		}
		if _, hashed := startRecords[1].Get(wire.KeyWallHash); !hashed {
			t.Errorf("the observed deal %v holds no wall hash", startRecords[1])
		}

		const pastTheEnd = 1000
		ahead := h.spectate(t, pastTheEnd)
		if got := ahead.take().Next; got != started.Next {
			t.Errorf("next shown to a spectator past the end = %d, want %d, only what is old enough", got, started.Next)
		}

		sleep(5 * time.Second)
		wantTurn := []wire.EventType{wire.EventDiscard}
		for range 3 {
			wantTurn = append(wantTurn, wire.EventDraw, wire.EventDiscard)
		}
		turn := watching.take()
		turnRecords := recordsOf(t, turn)
		if diff := cmp.Diff(wantTurn, eventTypes(turnRecords)); diff != "" {
			t.Errorf("records of alice's discard up to the one she may chi differ (-want +got):\n%s", diff)
		}

		if diff := cmp.Diff(turnRecords, recordsOf(t, ahead.take())); diff != "" {
			t.Errorf("records then shown to the spectator past the end differ (-want +got):\n%s", diff)
		}

		back := h.spectate(t, started.Next).take()
		if diff := cmp.Diff(turnRecords, recordsOf(t, back)); diff != "" || back.Next != turn.Next {
			t.Errorf("a spectator back at %d was shown next %d, records differ (-want +got):\n%s", started.Next, back.Next, diff)
		}
	})
}

func TestObserve_WhenTheGameIsLive_ShouldShowEachMoveTheMomentThePlayersSeeIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const hold = 500 * time.Millisecond
		seed := seedSeating(t, 0, 1)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withTiming(noWaits), withDiscardHold(hold))
		err := h.m.CreatePendingGame(testGameID, specs("Alice", "Bob"), easyBots(2), session.SeatingShuffled,
			play.RulesetRonin4P, session.GameSettings{ObserveDelay: play.Some(time.Duration(0))})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}

		alice, bob := h.join("Alice"), h.join("Bob")
		watching := h.spectate(t, 0)
		watching.take()

		discardDrawn(t, h, alice)
		if diff := cmp.Diff([]wire.EventType{wire.EventDiscard}, eventTypes(recordsOf(t, watching.take()))); diff != "" {
			t.Errorf("records shown with alice's discard differ (-want +got):\n%s", diff)
		}

		sleep(hold / 2)
		h.m.Disconnect(bob, session.DropClientClosed)
		sleep(hold/2 - time.Millisecond)
		if early := watching.take(); len(early.Records) != 0 {
			t.Errorf("records shown while the players wait for the next draw = %v, want none", eventTypes(recordsOf(t, early)))
		}

		sleep(time.Millisecond)
		if diff := cmp.Diff(wire.EventDraw, eventTypes(recordsOf(t, watching.take()))[0]); diff != "" {
			t.Errorf("first record shown with the next draw differs (-want +got):\n%s", diff)
		}
	})
}

func TestObserve_WhenNothingHappens_ShouldStillShowTheStreamIsAlive(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, _ := soloDealer(t, withTiming(noWaits), withTestObserveDelay())
		watching := h.spectate(t, 0)
		watching.take()

		sleep(testObserveDelay / 2)
		if got := watching.take(); got.Game.GameID != testGameID {
			t.Errorf("nothing was shown for half a minute, want a sign of life")
		}
	})
}

func TestObserve_WhenTheGameEnds_ShouldShowItToTheEndThenExpire(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t, withTestObserveDelay())
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		sleep(session.DefaultTiming().PendingGame)
		watching := h.spectate(t, 0)
		playOut(t, alice)
		if ending := watching.take(); ending.Ended || len(ending.Records) == 0 {
			t.Errorf("shown right after the end = %d records, ended %v, want the older records, not ended",
				len(recordsOf(t, ending)), ending.Ended)
		}

		late := h.spectate(t, 0)
		sleep(testObserveDelay)
		ended := late.take()
		endedRecords := recordsOf(t, ended)
		if saved := h.replay(t)[1:]; !ended.Ended || len(endedRecords) != len(saved) {
			t.Errorf("shown once the end is old enough = %d records, ended %v, want all %d and ended",
				len(endedRecords), ended.Ended, len(saved))
		}
		if found := <-watching.found; !found {
			t.Errorf("Observe returned false for a game shown to its end")
		}

		sleep(time.Minute)
		if found := <-h.spectate(t, 0).found; found {
			t.Errorf("Observe past the retention found the game")
		}
	})
}

func TestObserve_WhenACallerWritesIntoTheNamesItReturns_ShouldStillNameThePlayers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, _ := soloDealer(t, withTiming(noWaits), withTestObserveDelay())
		sleep(testObserveDelay)
		want := slices.Clone(h.spectate(t, 0).take().Game.NamesFromEast)

		clear(h.spectate(t, 0).take().Game.NamesFromEast)
		clear(h.m.PlayingGames().Started[0].NamesFromEast)

		if got := h.spectate(t, 0).take().Game.NamesFromEast; !slices.Equal(got, want) {
			t.Errorf("observed names = %q, want %q", got, want)
		}
		if got := h.m.PlayingGames().Started[0].NamesFromEast; !slices.Equal(got, want) {
			t.Errorf("listed names = %q, want %q", got, want)
		}
	})
}

func TestObserve_WhenAStickerFallsBetweenTwoMoves_ShouldShowItOnItsTurnAndKeepItOutOfTheReplay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t, withTiming(noWaits), withTestObserveDelay())
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		sleep(session.DefaultTiming().PendingGame)
		watching := h.spectate(t, 0)

		sleep(2 * time.Second)
		discardDrawn(t, h, alice)
		sleep(2 * time.Second)
		h.sticker(alice, 3)

		sleep(testObserveDelay - time.Millisecond)
		moves := watching.take()
		if len(moves.Records) == 0 || len(moves.Stickers) != 0 {
			t.Fatalf("shown before the sticker is old enough = %d records, %d stickers, want the moves alone",
				len(recordsOf(t, moves)), len(moves.Stickers))
		}

		sleep(time.Millisecond)
		stuck := watching.take()
		want := session.ObservedSticker{Seat: tile.Seat{}, Character: character.Yuki, Sticker: 3}
		if len(stuck.Records) != 0 || len(stuck.Stickers) != 1 || stuck.Stickers[0] != want || stuck.Next != moves.Next+1 {
			t.Errorf("shown with the sticker = %d records, stickers %v, next %d, want only %v, next %d",
				len(recordsOf(t, stuck)), stuck.Stickers, stuck.Next, want, moves.Next+1)
		}

		sleep(time.Second)
		late := h.spectate(t, moves.Next).take()
		if len(late.Stickers) != 1 || late.Stickers[0].Age != time.Second {
			t.Errorf("stickers shown a second late = %v, want the one, a second old", late.Stickers)
		}

		playOut(t, alice)
		for _, record := range h.replay(t) {
			if _, ok := record.Get(wire.KeySticker); ok || sessionType(record) != "" {
				t.Errorf("the saved replay holds a sticker or session record %v", record)
			}
		}
	})
}

func TestObserve_WhenTheGameIsRanked_ShouldShowAHandOnlyOnceItEndedAndIsOldEnough(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1)
		h := newHarness(t, withSeed(seed), withWalls(secondSeatTsumoWall(t), shuffledWall(seed, 1)),
			withTiming(noWaits), withTestObserveDelay())
		h.createHumanPlayers(t)
		err := h.m.CreatePendingGame(testGameID, specs("Alice", "Bob"), easyBots(2), session.SeatingShuffled,
			play.RulesetRonin4P, session.GameSettings{Ranked: true, BaseTurn: play.Some(time.Hour)})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}

		alice, bob := h.join("Alice"), h.join("Bob")
		watching := h.spectate(t, 0)
		h.m.Disconnect(bob, session.DropClientClosed)
		h.sticker(alice, 3)

		sleep(3 * testObserveDelay)
		if open := watching.take(); len(open.Records) != 0 || len(open.Stickers) != 0 || open.Next != 0 {
			t.Fatalf("shown of the open hand = %v, stickers %v, next %d, want nothing",
				eventTypes(recordsOf(t, open)), open.Stickers, open.Next)
		}

		discardDrawn(t, h, alice)
		old := watching.take()
		wantOld := []wire.EventType{wire.EventGameStarted, wire.EventRoundStarted, wire.EventDraw, wire.EventSeatControl}
		if diff := cmp.Diff(wantOld, eventTypes(recordsOf(t, old))); diff != "" || len(old.Stickers) != 1 {
			t.Errorf("shown as the hand ends: %d stickers, want 1, records differ (-want +got):\n%s", len(old.Stickers), diff)
		}

		h.confirm(alice)
		if got := len(ofEvent(alice.messages(), wire.EventRoundStarted)); got != 2 {
			t.Fatalf("alice was dealt %d hands, want 2", got)
		}

		sleep(testObserveDelay - time.Millisecond)
		if early := watching.take(); len(early.Records) != 0 {
			t.Errorf("records of the hand's end shown before the delay = %v, want none", eventTypes(recordsOf(t, early)))
		}

		sleep(time.Millisecond)
		wantEnd := []wire.EventType{wire.EventDiscard, wire.EventDraw, wire.EventRoundEnd}
		if diff := cmp.Diff(wantEnd, eventTypes(recordsOf(t, watching.take()))); diff != "" {
			t.Errorf("records of the hand's end differ (-want +got):\n%s", diff)
		}

		sleep(3 * testObserveDelay)
		if next := watching.take(); len(next.Records) != 0 {
			t.Errorf("records of the next hand while it is open = %v, want none", eventTypes(recordsOf(t, next)))
		}
	})
}
