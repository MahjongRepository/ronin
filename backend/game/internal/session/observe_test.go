package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const testObserveDelay = time.Minute

func withObserveDelay(d time.Duration) option {
	return func(c *session.Config) { c.ObserveDelay = d }
}

func (h *harness) observe(t *testing.T, from int) session.Observation {
	t.Helper()
	got, found := h.m.Observe(testGameID, from)
	if !found {
		t.Fatalf("Observe(%d) found no game", from)
	}

	return got
}

func eventTypes(records []wire.Map) []wire.EventType {
	kinds := make([]wire.EventType, 0, len(records))
	for _, record := range records {
		typ, _ := eventType(record)
		kinds = append(kinds, typ)
	}

	return kinds
}

func TestObserve_WhenTheDelayPasses_ShouldServeOnlyRecordsOlderThanIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits), withObserveDelay(testObserveDelay))
		before := h.observe(t, 0)
		if len(before.Records) != 0 || before.Next != 0 || before.Ended || before.AvailableIn != testObserveDelay {
			t.Fatalf("Observe at the start = %d records, next %d, ended %v, available in %v, want none for the delay",
				len(before.Records), before.Next, before.Ended, before.AvailableIn)
		}

		sleep(5 * time.Second)
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		sleep(testObserveDelay - 5*time.Second)

		started := h.observe(t, 0)
		wantStart := []wire.EventType{wire.EventGameStarted, wire.EventRoundStarted, wire.EventDraw}
		if diff := cmp.Diff(wantStart, eventTypes(started.Records)); diff != "" {
			t.Fatalf("records once the start is old enough differ (-want +got):\n%s", diff)
		}
		if started.Next != len(wantStart) || started.Ended || started.AvailableIn != 0 {
			t.Errorf("Observe after the delay = next %d, ended %v, available in %v, want next 3, not ended, now",
				started.Next, started.Ended, started.AvailableIn)
		}

		if _, seeded := started.Records[0].Get(wire.KeySeed); seeded {
			t.Errorf("the observed game start holds the seed")
		}

		sleep(5 * time.Second)
		turn := h.observe(t, started.Next)
		wantTurn := []wire.EventType{wire.EventDiscard}
		for range 3 {
			wantTurn = append(wantTurn, wire.EventDraw, wire.EventDiscard)
		}
		if diff := cmp.Diff(wantTurn, eventTypes(turn.Records)); diff != "" {
			t.Errorf("records of alice's discard up to the one she may chi, her chi timeout left out, "+
				"differ (-want +got):\n%s", diff)
		}

		if turn.Next != started.Next+len(wantTurn) || turn.Ended {
			t.Errorf("Observe of alice's turn = next %d, ended %v, want next %d, not ended",
				turn.Next, turn.Ended, started.Next+len(wantTurn))
		}

		const pastEveryRecord = 1_000_000
		beyond := h.observe(t, pastEveryRecord)
		if len(beyond.Records) != 0 || beyond.Next != pastEveryRecord || beyond.Ended {
			t.Errorf("Observe past every record = %d records, next %d, ended %v, want none, next %d, not ended",
				len(beyond.Records), beyond.Next, beyond.Ended, pastEveryRecord)
		}
	})
}

func TestObserve_WhenTheGameEnds_ShouldServeItToTheEndOnceTheEndIsOldEnoughThenExpire(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t, withObserveDelay(testObserveDelay))
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		for range 3 * 60 * 60 {
			if _, closed := alice.closeCode(); closed {
				break
			}

			sleep(time.Second)
		}
		if _, closed := alice.closeCode(); !closed {
			t.Fatalf("the game did not end within 3 hours")
		}

		ending := h.observe(t, 0)
		if ending.Ended || len(ending.Records) == 0 {
			t.Errorf("Observe right after the end = %d records, ended %v, want the older records, not ended",
				len(ending.Records), ending.Ended)
		}

		sleep(testObserveDelay)
		ended := h.observe(t, 0)
		saved := len(h.replay(t)) - 1
		if !ended.Ended || len(ended.Records) != saved || ended.Next != saved {
			t.Errorf("Observe once the end is old enough = %d records, next %d, ended %v, want all %d and ended",
				len(ended.Records), ended.Next, ended.Ended, saved)
		}

		sleep(time.Minute)
		if _, found := h.m.Observe(testGameID, 0); found {
			t.Errorf("Observe past the retention found the game")
		}
	})
}

func TestObserve_WhenAStickerFallsBetweenTwoMoves_ShouldServeItAloneOnItsTurnAndKeepItOutOfTheReplay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := oneWallHarness(t, withTiming(noWaits), withObserveDelay(testObserveDelay))
		h.create("Alice", "Bob")
		alice := h.join("Alice")
		sleep(session.DefaultTiming().PendingGame)

		sleep(2 * time.Second)
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		sleep(2 * time.Second)
		h.sticker(alice, 3)
		sleep(2 * time.Second)
		draw = lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		sleep(testObserveDelay - 4*time.Second)
		first := h.observe(t, 0)
		if len(first.Records) == 0 || len(first.Stickers) != 0 || first.Next != len(first.Records) {
			t.Fatalf("Observe of the first move = %d records, %d stickers, next %d, want the moves alone",
				len(first.Records), len(first.Stickers), first.Next)
		}

		sleep(2*time.Second - time.Millisecond)
		early := h.observe(t, first.Next)
		if len(early.Records) != 0 || len(early.Stickers) != 0 || early.Next != first.Next {
			t.Errorf("Observe before the sticker is old enough = %d records, %d stickers, next %d, want none, next %d",
				len(early.Records), len(early.Stickers), early.Next, first.Next)
		}

		sleep(time.Millisecond)
		stuck := h.observe(t, first.Next)
		want := session.ObservedSticker{Stamp: 4 * time.Second, Seat: tile.Seats()[0], Character: character.Yuki, Sticker: 3}
		if len(stuck.Records) != 0 || len(stuck.Stickers) != 1 || stuck.Stickers[0] != want || stuck.Next != first.Next+1 {
			t.Errorf("Observe of the sticker = %d records, stickers %v, next %d, want none, only %v, next %d",
				len(stuck.Records), stuck.Stickers, stuck.Next, want, first.Next+1)
		}

		sleep(2 * time.Second)
		second := h.observe(t, stuck.Next)
		if len(second.Records) == 0 || len(second.Stickers) != 0 || second.Next != stuck.Next+len(second.Records) {
			t.Fatalf("Observe of the second move = %d records, %d stickers, next %d, want the moves alone, next %d",
				len(second.Records), len(second.Stickers), second.Next, stuck.Next+len(second.Records))
		}

		for range 3 * 60 * 60 {
			if _, closed := alice.closeCode(); closed {
				break
			}

			sleep(time.Second)
		}
		sleep(testObserveDelay)
		saved := h.replay(t)
		ended := h.observe(t, 0)
		if !ended.Ended || len(ended.Records) != len(saved)-1 || len(ended.Stickers) != 1 || ended.Next != len(saved) {
			t.Errorf("Observe once ended = %d records, %d stickers, next %d, ended %v, want the %d saved records, one sticker",
				len(ended.Records), len(ended.Stickers), ended.Next, ended.Ended, len(saved)-1)
		}

		secondAt := 1 + len(first.Records)
		if diff := cmp.Diff(saved[secondAt:secondAt+len(second.Records)], second.Records); diff != "" {
			t.Errorf("the observed second move differs from the saved replay (-saved +observed):\n%s", diff)
		}

		for _, record := range saved {
			if _, ok := record.Get(wire.KeySticker); ok || sessionType(record) != "" {
				t.Errorf("the saved replay holds a sticker or session record %v", record)
			}
		}
	})
}
