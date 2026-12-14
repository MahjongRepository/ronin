package session_test

import (
	"errors"
	"io/fs"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/session"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const humanlessTiming = time.Minute

func humanlessHarness(t *testing.T) *harness {
	t.Helper()
	return newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withTiming(func(timing *session.Timing) {
		timing.HumanlessGame = humanlessTiming
	}))
}

func (h *harness) createRoomGame(unattended session.Unattended, bots ...string) {
	h.t.Helper()
	players := specs("Alice")
	for _, bot := range bots {
		players = append(players, botSpec(bot))
	}

	err := h.m.CreatePendingGame(testGameID, players, session.SeatingShuffled, unattended)
	if err != nil {
		h.t.Fatalf("CreatePendingGame error = %v", err)
	}
}

func assertAbandonedAndClosed(t *testing.T, h *harness, bots ...*fakeConn) {
	t.Helper()
	for _, bot := range bots {
		if code, closed := bot.closeCode(); !closed || code != session.CloseGameEnded || bot.closeReason() != "game_abandoned" {
			t.Errorf("%s close = %v %q, %v, want 1000 game_abandoned", bot.id, code, bot.closeReason(), closed)
		}
		if got := len(ofSession(bot.messages(), "session_error")); got != 0 {
			t.Errorf("%s got %d session errors, want none", bot.id, got)
		}
	}
	if reason, _ := h.playedGame(t); reason.String != "abandoned" {
		t.Errorf("end_reason = %q, want abandoned", reason.String)
	}

	_, err := replayfile.New(h.replayDir).Read(testGameID)
	if !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("Replays.Read error = %v, want no replay stored", err)
	}
}

func assertPlaying(t *testing.T, h *harness, bot *fakeConn) {
	t.Helper()
	if _, closed := bot.closeCode(); closed {
		t.Fatalf("%s was closed, want the game playing on", bot.id)
	}
	if got := h.m.GameCounts(); got.Playing != 1 {
		t.Fatalf("GameCounts = %+v, want the game active", got)
	}
}

func TestHumanlessGame_WhenTheLastHumanLeavesARoomGame_ShouldAbandonItAfterTheTimingAndCloseTheBots1000(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := humanlessHarness(t)
		h.createRoomGame(session.UnattendedAbandons, "Bot1", "Bot2")
		alice, bot1, bot2 := h.join("Alice"), h.join("Bot1"), h.join("Bot2")

		h.m.Disconnect(alice)
		synctest.Wait()
		sleep(humanlessTiming - time.Millisecond)
		assertPlaying(t, h, bot1)

		sleep(time.Millisecond)
		assertAbandonedAndClosed(t, h, bot1, bot2)
	})
}

func TestHumanlessGame_WhenTheHumanReconnectsBeforeTheTiming_ShouldPlayOn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := humanlessHarness(t)
		h.createRoomGame(session.UnattendedAbandons, "Bot1")
		alice, bot := h.join("Alice"), h.join("Bot1")

		h.m.Disconnect(alice)
		synctest.Wait()
		sleep(humanlessTiming / 2)
		h.reconnect("ticket-Alice")
		sleep(2 * humanlessTiming)

		assertPlaying(t, h, bot)
	})
}

func TestHumanlessGame_WhenABotLeavesWhileTheTimerRuns_ShouldEndAtTheOriginalDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := humanlessHarness(t)
		h.createRoomGame(session.UnattendedAbandons, "Bot1", "Bot2")
		alice, bot1, bot2 := h.join("Alice"), h.join("Bot1"), h.join("Bot2")

		h.m.Disconnect(alice)
		synctest.Wait()
		sleep(humanlessTiming / 2)
		h.m.Disconnect(bot2)
		synctest.Wait()
		sleep(humanlessTiming/2 - time.Millisecond)
		assertPlaying(t, h, bot1)

		sleep(time.Millisecond)
		assertAbandonedAndClosed(t, h, bot1)
	})
}

func TestHumanlessGame_WhenTheGameWasNotCreatedToAbandon_ShouldPlayOnWithoutHumans(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := humanlessHarness(t)
		h.createRoomGame(session.UnattendedPlaysOn, "Bot1")
		alice, bot := h.join("Alice"), h.join("Bot1")

		h.m.Disconnect(alice)
		synctest.Wait()
		sleep(2 * humanlessTiming)

		assertPlaying(t, h, bot)
	})
}

func TestHumanlessGame_WhenTheHumanNeverJoins_ShouldStartWithTheBotsAndAbandonAfterTheTiming(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := humanlessHarness(t)
		h.createRoomGame(session.UnattendedAbandons, "Bot1")
		bot := h.join("Bot1")

		sleep(session.DefaultTiming().PendingGame)
		if got := len(ofEvent(bot.messages(), wire.EventRoundStarted)); got != 1 {
			t.Fatalf("bot got %d round starts, want the game started at the pending timeout", got)
		}

		sleep(humanlessTiming - time.Millisecond)
		assertPlaying(t, h, bot)

		sleep(time.Millisecond)
		assertAbandonedAndClosed(t, h, bot)
	})
}
