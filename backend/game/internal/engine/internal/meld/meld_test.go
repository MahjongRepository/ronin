package meld_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func tiles(t *testing.T, mpsz string) []tile.Tile {
	t.Helper()
	parsed, err := tile.ParseTiles(mpsz)
	if err != nil {
		t.Fatalf("ParseTiles(%q) error = %v", mpsz, err)
	}

	return parsed
}

func three(t *testing.T, mpsz string) [3]tile.Tile {
	t.Helper()
	parsed := tiles(t, mpsz)
	if len(parsed) != 3 {
		t.Fatalf("%q holds %d tiles, want 3", mpsz, len(parsed))
	}

	return [3]tile.Tile(parsed)
}

func four(t *testing.T, mpsz string) [4]tile.Tile {
	t.Helper()
	parsed := tiles(t, mpsz)
	if len(parsed) != 4 {
		t.Fatalf("%q holds %d tiles, want 4", mpsz, len(parsed))
	}

	return [4]tile.Tile(parsed)
}

func fitted(t *testing.T, m meld.Meld, err error) meld.Meld {
	t.Helper()
	if err != nil {
		t.Fatalf("meld error = %v", err)
	}

	return m
}

func chi(t *testing.T, mpsz string) meld.Meld {
	t.Helper()
	m, err := meld.NewChi(three(t, mpsz))
	return fitted(t, m, err)
}

func pon(t *testing.T, mpsz string) meld.Meld {
	t.Helper()
	m, err := meld.NewPon(three(t, mpsz))
	return fitted(t, m, err)
}

func openKan(t *testing.T, mpsz string) meld.Meld {
	t.Helper()
	m, err := meld.NewOpenKan(four(t, mpsz))
	return fitted(t, m, err)
}

func closedKan(t *testing.T, mpsz string) meld.Meld {
	t.Helper()
	m, err := meld.NewClosedKan(four(t, mpsz))
	return fitted(t, m, err)
}

func TestNewChi_ShouldSortItsTiles(t *testing.T) {
	for _, mpsz := range []string{"123m", "321m", "213m", "132m", "312m", "231m"} {
		t.Run(mpsz, func(t *testing.T) {
			sorted := chi(t, mpsz)
			if got := sorted.Tiles(); !slices.Equal(got, tiles(t, "123m")) || sorted.FirstKind() != 0 {
				t.Errorf("chi of %s = %v from kind %d, want 123m from kind 0", mpsz, got, sorted.FirstKind())
			}
		})
	}
}

func TestNewChi_WhenTilesAreNotASequenceOfOneSuit_ShouldRefuse(t *testing.T) {
	for _, mpsz := range []string{"89m1p", "9m12p", "9s12z", "123z", "567z", "891m", "112m", "135m", "111m", "12m3p"} {
		t.Run(mpsz, func(t *testing.T) {
			if _, err := meld.NewChi(three(t, mpsz)); !errors.Is(err, meld.NotASequenceError{}) {
				t.Errorf("NewChi(%s) error = %v, want not a sequence", mpsz, err)
			}
		})
	}
}

func TestMelds_WhenTilesHoldRedFives_ShouldFitTheirKind(t *testing.T) {
	if got := chi(t, "640m").Tiles(); !slices.Equal(got, tiles(t, "406m")) || !got[1].IsRed() {
		t.Errorf("chi of 640m = %v, want 406m with the red five in the middle", got)
	}

	for _, c := range []struct {
		meld meld.Meld
		want string
	}{
		{pon(t, "055p"), "055p"},
		{openKan(t, "0555s"), "0555s"},
		{closedKan(t, "5550s"), "5550s"},
	} {
		t.Run(c.want, func(t *testing.T) {
			if got := c.meld.Tiles(); !slices.Equal(got, tiles(t, c.want)) {
				t.Errorf("%v tiles = %v, want %s", c.meld, got, c.want)
			}
		})
	}
}

func TestMeldTiles_WhenTheCallerWritesToThem_ShouldLeaveTheMeldUnchanged(t *testing.T) {
	kan := closedKan(t, "1111z")
	kan.Tiles()[0] = tiles(t, "9m")[0]
	if got := kan.Tiles(); !slices.Equal(got, tiles(t, "1111z")) {
		t.Errorf("meld tiles after writing them = %v, want 1111z", got)
	}
}
