package session_test

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

func (h *harness) sticker(conn *fakeConn, sticker int) {
	h.m.Sticker(conn, sticker)
	synctest.Wait()
}

func stickerShown(seat, sticker int) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str("sticker")},
		{Key: wire.KeySeat, Value: wire.Int(seat)},
		{Key: wire.KeyCharacter, Value: wire.Int(wire.CharacterYuki)},
		{Key: wire.KeySticker, Value: wire.Int(sticker)},
	}
}

func TestSticker_WhenSentAgainBeforeTheCooldown_ShouldReachEverySeatOnceThenAgainAtNineSeconds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob := twoHumans(t, withTiming(noStartPause))

		h.sticker(alice, 3)
		h.sticker(bob, 5)
		want := []wire.Map{stickerShown(0, 3), stickerShown(1, 5)}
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
		want = append(want, stickerShown(0, 4))
		if diff := cmp.Diff(want, ofSession(bob.messages(), "sticker")); diff != "" {
			t.Errorf("bob's stickers at 9 s differ (-want +got):\n%s", diff)
		}
	})
}
