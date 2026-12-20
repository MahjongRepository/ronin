package rng_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestSanmaSeedFunctions_ShouldMatchThePinnedVector(t *testing.T) {
	seed := repeatedSeed(t, "cd")

	wall, dice := rng.SanmaRoundWall(seed, 1)
	want := []int{72, 90, 132, 109, 58, 38, 49, 105, 108, 46, 36, 97, 75, 42, 82, 1}
	if got := idNumbers(wall[:16]); !slices.Equal(got, want) {
		t.Errorf("first ids = %v, want %v", got, want)
	}
	if dice != (tile.Dice{First: 2, Second: 6}) {
		t.Errorf("dice = %v, want (2, 6)", dice)
	}

	sorted := wall
	slices.SortFunc(sorted[:], tile.TileID.Compare)
	if got, want := idNumbers(sorted[:]), append([]int{0, 1, 2, 3}, idRange(32, 136)...); !slices.Equal(got, want) {
		t.Errorf("wall holds %v, want every id but those of 2m to 8m once", got)
	}

	dealer, first, second := rng.FirstDealer(seed, tile.ThreePlayer)
	if dealer.Index() != 1 || first != (tile.Dice{First: 4, Second: 2}) || second != (tile.Dice{First: 2, Second: 1}) {
		t.Errorf("FirstDealer = %d, %v, %v; want 1, (4, 2), (2, 1)", dealer.Index(), first, second)
	}

	wantSeats := seats(t, 2, 0, 1)
	if got := rng.SeatPermutation(seed, tile.ThreePlayer); !slices.Equal(got, wantSeats[:3]) {
		t.Errorf("SeatPermutation = %v, want %v", got, wantSeats[:3])
	}
}

func idRange(from, to int) []int {
	ids := make([]int, 0, to-from)
	for id := from; id < to; id++ {
		ids = append(ids, id)
	}

	return ids
}
