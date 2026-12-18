package messaging_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
)

func TestRefusalError_WhenTheEngineRefusesAnAction_ShouldAnswerItsWireCodeAndEchoTheWaitID(t *testing.T) {
	notAwaited := play.Refusal{Kind: play.RefusalNotAwaited, Code: play.CodeSeatNotAwaited}
	for _, c := range []struct {
		name    string
		action  play.Action
		refusal play.Refusal
		code    messaging.GameErrorCode
	}{
		{"closed kan out of turn", play.KanAction(play.KanClosed, id(t, 8)), notAwaited, "not_your_turn"},
		{"open kan without a prompt", play.KanAction(play.KanOpen, id(t, 8)), notAwaited, "invalid_kan"},
		{
			"kuikae discard", play.DiscardAction(id(t, 10)),
			play.Refusal{Kind: play.RefusalRule, Code: play.CodeKuikae},
			"invalid_discard",
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, ok := messaging.RefusalError(c.action, c.refusal, 6)
			if !ok || got.Code != c.code || got.WaitID != 6 {
				t.Errorf("%s: RefusalError = %+v, %v; want code %s for wait 6", c.name, got, ok, c.code)
			}
		})
	}
}
