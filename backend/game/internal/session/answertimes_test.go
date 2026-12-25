package session_test

import (
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestAnswerTimes_WhenAGameEnds_ShouldLogTheParticipantsAnswerTimesFromTheirOpeningsAndNoAIPlayers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))
		sleep(3 * time.Second)
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		sleep(time.Second)

		h.m.Disconnect(alice, session.DropClientClosed)
		synctest.Wait()

		var lines []string
		for line := range strings.Lines(h.logs.String()) {
			if strings.Contains(line, `msg="answer times"`) {
				lines = append(lines, line)
			}
		}
		if len(lines) != 1 {
			t.Fatalf("answer time lines = %q, want only alice's", lines)
		}
		for _, want := range []string{"seat=0", "player=Alice", "turns=1", "turn_mean_ms=3000"} {
			if !strings.Contains(lines[0], " "+want+" ") {
				t.Errorf("alice's answer time line %q lacks %s", lines[0], want)
			}
		}
	})
}
