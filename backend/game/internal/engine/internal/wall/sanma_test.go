package wall_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/wall"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestSanmaWall_WhenEightOfItsDrawsAreReplacements_ShouldHandOutFiftyFiveTilesEachOnce(t *testing.T) {
	listed := tile.SanmaTileIDs()
	w, err := wall.SanmaFromTiles(listed)
	if err != nil {
		t.Fatalf("SanmaFromTiles error = %v", err)
	}

	hands := w.Deal(seat(t, 1), tile.ThreePlayer)
	held := slices.Concat(hands[0][:], hands[1][:], hands[2][:])
	var replacements []tile.TileID
	draws := 0
	for ; w.LiveCount() > 0; draws++ {
		if draws%6 == 5 && len(replacements) < 8 {
			replacements = append(replacements, mustDrawRinshan(t, &w))
			held = append(held, replacements[len(replacements)-1])
		} else {
			drawn, _ := w.Draw()
			held = append(held, drawn)
		}

		if err := wall.CheckOwnership(w, slices.Values(held), tile.ThreePlayer.Kinds()); err != nil {
			t.Fatalf("after draw %d: CheckOwnership error = %v", draws+1, err)
		}
		if got := len(w.Tiles()) - w.LiveCount(); got != 14 {
			t.Fatalf("after draw %d: dead wall holds %d tiles, want 14", draws+1, got)
		}
	}

	if draws != 55 {
		t.Errorf("%d draws, want 55", draws)
	}

	want := []tile.TileID{listed[94], listed[101], listed[95], listed[102], listed[93], listed[92], listed[91], listed[90]}
	if !slices.Equal(replacements, want) {
		t.Errorf("replacements = %v, want %v", numbers(replacements), numbers(want))
	}
}

func TestFromSeed_WhenTheTableIsSanma_ShouldMatchThePinnedLayout(t *testing.T) {
	w := wall.FromSeed(seedOf(t, "cd"), 1, seat(t, 1), tile.ThreePlayer)

	wantLive := []int{
		133, 106, 70, 53, 62, 44, 102, 88, 113, 101, 34, 54, 65, 56, 51, 3,
		32, 85, 117, 116, 74, 111, 2, 130, 86, 61, 129, 91, 77, 69, 76, 124,
		67, 99, 131, 122, 103, 120, 80, 79, 55, 112, 110, 134, 93, 50, 95, 94,
		114, 78, 63, 60, 98, 84, 35, 41, 37, 135, 127, 83, 123, 71, 52, 96,
		33, 115, 92, 118, 57, 40, 66, 104, 87, 45, 119, 121, 82, 1, 75, 42,
		36, 97, 108, 46, 49, 105, 58, 38, 132, 109, 72, 90, 125, 107,
	}
	if got := numbers(w.Live()); !slices.Equal(got, wantLive) {
		t.Errorf("live = %v, want %v", got, wantLive)
	}
	if got := numbers(w.Rinshan()); !slices.Equal(got, []int{128, 100, 43, 68}) {
		t.Errorf("rinshan = %v", got)
	}

	wantIndicators := [5]wall.Stack{
		stack(t, 64, 0), stack(t, 47, 126), stack(t, 89, 59), stack(t, 39, 73), stack(t, 48, 81),
	}
	if got := w.Indicators(); got != wantIndicators {
		t.Errorf("indicators = %v, want %v", got, wantIndicators)
	}
}

func TestSanmaFromTiles_WhenATileIsA5m_ShouldRefuseNamingIt(t *testing.T) {
	tiles := tile.SanmaTileIDs()
	tiles[5] = id(t, 17)
	if _, err := wall.SanmaFromTiles(tiles); !errors.Is(err, wall.ForeignTileError{Tile: id(t, 17)}) {
		t.Errorf("SanmaFromTiles error = %v, want tile 17 outside the tile set", err)
	}
}
