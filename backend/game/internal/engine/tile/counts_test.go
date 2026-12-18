package tile_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestCountsFromTiles_ShouldCountARedFiveAsItsKind(t *testing.T) {
	counts, err := tile.CountsFromTiles(mustTiles(t, "1105m1p"))
	if err != nil {
		t.Fatalf("CountsFromTiles error = %v", err)
	}

	for mpsz, want := range map[string]int{"1m": 2, "5m": 2, "0m": 2, "1p": 1, "2m": 0} {
		if got := counts.Count(mustTile(t, mpsz)); got != want {
			t.Errorf("Count(%s) = %d, want %d", mpsz, got, want)
		}
	}
}
