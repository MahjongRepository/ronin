package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

func (h *harness) sticker(conn *fakeConn, sticker int) {
	h.m.Sticker(conn, sticker)
	synctest.Wait()
}

func stickerShown(seat int, characterID character.ID, sticker int) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str("sticker")},
		{Key: wire.KeySeat, Value: wire.Int(seat)},
		{Key: wire.KeyCharacter, Value: wire.Int(characterID)},
		{Key: wire.KeySticker, Value: wire.Int(sticker)},
	}
}

func TestSticker_WhenSeatsSendKnownUnknownAndEarlyIDs_ShouldBroadcastEachSendersCharacterRefuseTheUnknownAndHoldNineSeconds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withTiming(noStartPause))
		players := specs("Alice", "Bob")
		players[1].Character = play.Some(character.Hiroshi)
		err := h.m.CreatePendingGame(testGameID, players, easyBots(2), session.SeatingShuffled, play.RulesetRonin4P, session.GameSettings{})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}
		alice, bob := h.join("Alice"), h.join("Bob")

		h.sticker(alice, 3)
		h.sticker(bob, 7)
		if got := ofSession(alice.messages(), "sticker"); len(got) != 1 {
			t.Errorf("alice got %d stickers after bob's unknown id, want only her own", len(got))
		}
		if got := sessionErrorCode(t, bob); got != wire.Str("invalid_message") {
			t.Errorf("bob's unknown id got session error %v, want invalid_message", got)
		}

		h.sticker(bob, 5)
		want := []wire.Map{stickerShown(0, character.Yuki, 3), stickerShown(1, character.Hiroshi, 5)}
		for _, conn := range []*fakeConn{alice, bob} {
			if diff := cmp.Diff(want, ofSession(conn.messages(), "sticker")); diff != "" {
				t.Errorf("%s stickers differ (-want +got):\n%s", conn.id, diff)
			}
		}

		sleep(9*time.Second - time.Millisecond)
		h.sticker(alice, 4)
		if got := ofSession(bob.messages(), "sticker"); len(got) != 2 {
			t.Errorf("bob got %d stickers after alice's early send, want 2", len(got))
		}
		if got := ofSession(alice.messages(), "session_error"); len(got) != 0 {
			t.Errorf("alice's early send got session errors %v, want none", got)
		}

		sleep(time.Millisecond)
		h.sticker(alice, 4)
		want = append(want, stickerShown(0, character.Yuki, 4))
		if diff := cmp.Diff(want, ofSession(bob.messages(), "sticker")); diff != "" {
			t.Errorf("bob's stickers at 9 s differ (-want +got):\n%s", diff)
		}
	})
}
