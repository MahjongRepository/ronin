package tile_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestNewTileID_WhenNumberIsNot0To135_ShouldRefuse(t *testing.T) {
	for _, n := range []int{-1, 136, 255, 256 + 5} {
		if _, ok := tile.NewTileID(n); ok {
			t.Errorf("NewTileID(%d) accepted", n)
		}
	}

	if id, ok := tile.NewTileID(135); !ok || id.Index() != 135 {
		t.Errorf("NewTileID(135) = %d, %v; want id 135", id.Index(), ok)
	}
}

func TestKindCounts_When256CopiesOfOneID_ShouldRefuseWithoutOverflow(t *testing.T) {
	_, err := tile.KindCounts(slices.Repeat([]tile.TileID{mustID(t, 135)}, 256))
	if !errors.Is(err, tile.TooManyCopiesError{Kind: 33}) {
		t.Errorf("KindCounts error = %v, want kind 33 too many", err)
	}
}
