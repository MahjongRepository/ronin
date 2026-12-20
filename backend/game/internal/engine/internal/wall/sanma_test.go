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

func TestSanmaFromTiles_WhenATileIsA5m_ShouldRefuseNamingIt(t *testing.T) {
	tiles := tile.SanmaTileIDs()
	tiles[5] = id(t, 17)
	if _, err := wall.SanmaFromTiles(tiles); !errors.Is(err, wall.ForeignTileError{Tile: id(t, 17)}) {
		t.Errorf("SanmaFromTiles error = %v, want tile 17 outside the tile set", err)
	}
}
