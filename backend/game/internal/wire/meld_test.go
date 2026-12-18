package wire

import (
	"errors"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func tileIDs(t *testing.T, ids ...int) []tile.TileID {
	t.Helper()
	tiles := make([]tile.TileID, 0, len(ids))
	for _, n := range ids {
		tiles = append(tiles, tileIDOf(t, n))
	}

	return tiles
}

type call struct {
	caller, from, tile int
}

func calledMeld(t *testing.T, kind play.MeldKind, c call, ids ...int) Meld {
	t.Helper()
	return Meld{
		Caller: seatOf(t, c.caller),
		Kind:   kind,
		Tiles:  tileIDs(t, ids...),
		Called: play.Some(tileIDOf(t, c.tile)),
		From:   play.Some(seatOf(t, c.from)),
	}
}

func TestPackMeld_ShouldPackEachKindToTheIntegerTheWireCarries(t *testing.T) {
	addedKan := calledMeld(t, play.MeldAddedKan, call{caller: 0, from: 3, tile: 133}, 135, 133, 132, 134)
	addedKan.Added = play.Some(tileIDOf(t, 134))
	tests := []struct {
		name string
		meld Meld
		want int
	}{
		{"chi", calledMeld(t, play.MeldChi, call{caller: 2, from: 1, tile: 10}, 10, 0, 5), 82},
		{"pon", calledMeld(t, play.MeldPon, call{caller: 0, from: 2, tile: 111}, 108, 109, 111), 20116},
		{"open kan", calledMeld(t, play.MeldOpenKan, call{caller: 3, from: 1, tile: 125}, 124, 125, 126, 127), 27427},
		{"closed kan", Meld{Caller: seatOf(t, 1), Kind: play.MeldClosedKan, Tiles: tileIDs(t, 52, 53, 54, 55)}, 27605},
		{"added kan", addedKan, 25868},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			packed, err := PackMeld(tc.meld)
			if packed != tc.want || err != nil {
				t.Errorf("PackMeld(%s) = %d, %v; want %d", tc.name, packed, err, tc.want)
			}
		})
	}
}

func TestUnpackMeld_WhenThePackedValueIsOutOfRange_ShouldRefuseWithAnInvalidMeldError(t *testing.T) {
	for _, packed := range []int{-1, meldIndexCount * tile.SeatCount} {
		_, err := UnpackMeld(packed)
		if _, isType := errors.AsType[InvalidMeldError](err); !isType {
			t.Errorf("UnpackMeld(%d) = %v, want an InvalidMeldError", packed, err)
		}
	}
}
