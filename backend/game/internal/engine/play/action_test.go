package play_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

func TestAction_WhenBuiltAlike_ShouldBeEqual(t *testing.T) {
	first, second := play.DiscardAction(id(t, 7)), play.DiscardAction(id(t, 7))
	if first != second {
		t.Error("two discards of one tile differ")
	}

	if play.DiscardAction(id(t, 7)) == play.RiichiAction(id(t, 7)) {
		t.Error("a discard equals a riichi of the same tile")
	}

	if play.KanAction(play.KanClosed, id(t, 0)) == play.KanAction(play.KanAdded, id(t, 0)) {
		t.Error("a closed kan equals an added kan of the same tile")
	}

	if (play.Action{}) == play.DiscardAction(id(t, 0)) {
		t.Error("the zero Action is a discard of tile 0")
	}
}
