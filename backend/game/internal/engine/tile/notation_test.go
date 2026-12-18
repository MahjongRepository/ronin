package tile_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestParseTiles_ShouldReadEveryKind(t *testing.T) {
	var kinds []tile.Kind
	for kind := range tile.Kind(tile.KindCount) {
		kinds = append(kinds, kind)
	}

	got := mustTiles(t, "123456789m123456789p123456789s1234567z")
	if want := plainTiles(t, kinds...); !slices.Equal(got, want) {
		t.Errorf("ParseTiles = %v, want %v", got, want)
	}
}

func TestParseTiles_WhenRankIsZeroOrR_ShouldReadTheRedFive(t *testing.T) {
	redFives := []tile.Tile{redFive(t, 4), redFive(t, 13), redFive(t, 22)}
	for _, mpsz := range []string{"0m0p0s", "rmrprs"} {
		if got := mustTiles(t, mpsz); !slices.Equal(got, redFives) {
			t.Errorf("ParseTiles(%q) = %v, want %v", mpsz, got, redFives)
		}
	}

	five := plainTiles(t, 4)[0]
	want := []tile.Tile{five, redFive(t, 4), redFive(t, 4), five}
	if got := mustTiles(t, "50r5m"); !slices.Equal(got, want) {
		t.Errorf("ParseTiles(50r5m) = %v, want %v", got, want)
	}
}

func TestParseTiles_WhenInputIsMalformed_ShouldNameTheError(t *testing.T) {
	for _, c := range []struct {
		mpsz string
		want error
	}{
		{"0z", tile.InvalidCharacterError{Character: '0'}},
		{"r7z", tile.InvalidCharacterError{Character: 'r'}},
		{"0h", tile.InvalidCharacterError{Character: '0'}},
		{"1x2m", tile.InvalidCharacterError{Character: 'x'}},
		{"1 2m", tile.InvalidCharacterError{Character: ' '}},
		{"x", tile.InvalidCharacterError{Character: 'x'}},
		{"123mx", tile.InvalidCharacterError{Character: 'x'}},
		{"12x", tile.InvalidCharacterError{Character: 'x'}},
		{"1é2m", tile.InvalidCharacterError{Character: 'é'}},
		{"8z", tile.TileOutOfRangeError{Character: '8'}},
		{"19z", tile.TileOutOfRangeError{Character: '9'}},
		{"8h", tile.TileOutOfRangeError{Character: '8'}},
		{"12", tile.MissingSuitError{}},
		{"123m4", tile.MissingSuitError{}},
		{"1m0", tile.MissingSuitError{}},
	} {
		t.Run(c.mpsz, func(t *testing.T) {
			if _, err := tile.ParseTiles(c.mpsz); !errors.Is(err, c.want) {
				t.Errorf("ParseTiles(%q) error = %v, want %v", c.mpsz, err, c.want)
			}
		})
	}
}
