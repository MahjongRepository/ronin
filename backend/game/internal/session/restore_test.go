package session_test

import (
	"bytes"
	"io"
	"log/slog"
	"reflect"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func (h *harness) savedGame(t *testing.T) store.SavedGame {
	t.Helper()
	db, err := store.Open(t.Context(), h.dbPath, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("store.Open error = %v", err)
	}
	defer func() {
		closeErr := db.Close()
		if closeErr != nil {
			t.Errorf("close the second store: %v", closeErr)
		}
	}()

	games, err := db.LiveGames(t.Context(), testBuild)
	if err != nil || len(games) != 1 {
		t.Fatalf("LiveGames = %d games, %v, want 1", len(games), err)
	}

	return games[0]
}

func (h *harness) checkRebuildsAlike(t *testing.T, options ...option) session.GameState {
	t.Helper()
	second := newHarness(t, options...)
	err := second.m.Rebuild(h.savedGame(t))
	if err != nil {
		t.Fatalf("Rebuild error = %v", err)
	}

	want, got := h.m.StateOf(testGameID), second.m.StateOf(testGameID)
	if !reflect.DeepEqual(got.Engine, want.Engine) {
		t.Error("the rebuilt engine game differs from the original")
	}
	if !bytes.Equal(got.Replay, want.Replay) {
		t.Error("the rebuilt replay differs from the original")
	}
	if !slices.Equal(got.Awaited, want.Awaited) {
		t.Errorf("the rebuilt game awaits %v, want %v", got.Awaited, want.Awaited)
	}

	return got
}

func TestRebuild_WhenACallerPassedAndLeftAndLaterAWinDisplacedACallerInOvertime_ShouldGiveTheSameGameAndBanks(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		wall := fixedWall(t, [tile.MaxSeats][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p346s11z"),
			slices.Concat(copies(t, 3, "1357m2468p79s1z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m6661z"),
		}, copies(t, 3, "5s"))
		options := []option{withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wall), withTiming(noWaits), withSaving}
		h := newHarness(t, options...)
		conns := h.start("Alice", "Bob", "Carol", "Dave")
		alice, bob, carol, dave := conns[0], conns[1], conns[2], conns[3]
		discardDrawn(t, h, alice)
		h.act(bob, answer(lastWaitID(t, bob), play.PassAction()))
		h.m.Disconnect(bob, session.DropClientClosed)
		synctest.Wait()

		rebuilt := h.checkRebuildsAlike(t, options...)
		if len(rebuilt.Awaited) != 1 || rebuilt.Awaited[0].Index() != 2 {
			t.Fatalf("the rebuilt game awaits %v after bob passed, want carol alone", rebuilt.Awaited)
		}

		h.reconnect("ticket-Bob")
		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})
		h.act(carol, discard(lastWaitID(t, carol), copies(t, 3, "1z")[0]))
		sleep(harnessBaseTurn + 2*time.Second)
		h.act(dave, answer(lastWaitID(t, dave), play.RonAction()))

		rebuilt = h.checkRebuildsAlike(t, options...)
		uninterrupted := h.m.StateOf(testGameID).Banks
		if spent := session.DefaultTiming().InitialBank - uninterrupted[1]; spent != 2*time.Second {
			t.Fatalf("bob's overtime cost %v of his bank, want 2s", spent)
		}
		if !slices.Equal(rebuilt.Banks, uninterrupted) {
			t.Errorf("rebuilt banks = %v, want %v", rebuilt.Banks, uninterrupted)
		}
	})
}
